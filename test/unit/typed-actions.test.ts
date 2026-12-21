import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { handlersFor } from "../../src/handlers/index.ts"
import { createProvider } from "../../src/provider/client.ts"
import { TYPED_ACTIONS } from "../../src/typed-actions.ts"
import { createFakeGitHub } from "../support/github-fake.ts"
import { callFor, runtimeFor, type Sent } from "../support/runtime.ts"

/** A runtime over one fake GitHub, so a test can read the requests the action sent. */
function setup() {
  const fake = createFakeGitHub()
  return { fake, runtime: runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } }) }
}

/** One typed action's plan handler and commit handler. */
function handlers(runtime: ReturnType<typeof runtimeFor>, id: string) {
  const suffix = id.slice("github.".length).replaceAll("-", "_")
  const table = handlersFor(runtime)
  const plan = table[`plan_${suffix}`]
  const commit = table[`commit_${suffix}`]
  if (plan === undefined || commit === undefined) throw new Error(`no plan or commit handler for ${id}`)
  return { plan, commit }
}

const COMMENT = { owner: "example", repo: "work", number: 7, body: "The runbook is linked from the issue." }
const ISSUE_CREATE = { owner: "example", repo: "work", title: "A test issue", body: "Opened by a test.", labels: ["ops"] }
const ISSUE_UPDATE = { owner: "example", repo: "work", number: 7, state: "closed" }
const REVIEW = { owner: "example", repo: "work", number: 8, event: "APPROVE", body: "Reads well." }
const MERGE = { owner: "example", repo: "work", number: 8, method: "squash" }
const PULL_CREATE = { owner: "example", repo: "work", title: "Retry the webhook delivery", head: "queue-retry", base: "main" }
const LABELS = { owner: "example", repo: "work", number: 7, labels: ["ops"] }
const NOTIFICATION = { threadId: "101" }

const CASES = [
  { id: "github.comment", input: COMMENT, method: "POST", path: "/repos/example/work/issues/7/comments", status: 201 },
  { id: "github.issue-create", input: ISSUE_CREATE, method: "POST", path: "/repos/example/work/issues", status: 201 },
  { id: "github.issue-update", input: ISSUE_UPDATE, method: "PATCH", path: "/repos/example/work/issues/7", status: 200 },
  { id: "github.pr-review", input: REVIEW, method: "POST", path: "/repos/example/work/pulls/8/reviews", status: 200 },
  { id: "github.pr-merge", input: MERGE, method: "PUT", path: "/repos/example/work/pulls/8/merge", status: 200 },
  { id: "github.pr-create", input: PULL_CREATE, method: "POST", path: "/repos/example/work/pulls", status: 201 },
  { id: "github.label-add", input: LABELS, method: "POST", path: "/repos/example/work/issues/7/labels", status: 200 },
  { id: "github.notification-read", input: NOTIFICATION, method: "PATCH", path: "/notifications/threads/101", status: 205 },
] as const

test("every typed action's preview writes nothing, and names its one call in words a person reads", async () => {
  const { runtime, fake } = setup()
  for (const held of CASES) {
    const { plan } = handlers(runtime, held.id)
    const sent: Sent[] = []
    const answer = (await plan.run(held.input, callFor("work", sent))) as Record<string, unknown>
    assert.equal(answer["method"], `commit_${held.id.slice("github.".length).replaceAll("-", "_")}`, held.id)
    assert.equal(answer["trust"], "untrusted", held.id)
    assert.ok(Array.isArray(answer["changes"]) && (answer["changes"] as unknown[]).length > 0, held.id)
    assert.ok(Array.isArray(answer["reaches"]) && (answer["reaches"] as unknown[]).length > 0, held.id)
    assert.deepEqual(sent, [], held.id)
    const output = answer["output"] as { action: string; account: string; call: { method: string; path: string } }
    assert.equal(output.action, held.id)
    assert.equal(output.account, "work")
    assert.equal(output.call.method, held.method)
    assert.equal(output.call.path, held.path)
    // The preview wrote nothing to GitHub.
    assert.deepEqual(fake.calls, [], held.id)
  }
})

test("every typed action's commit sends its one call, once, and nudges the sources it names", async () => {
  const { runtime, fake } = setup()
  for (const held of CASES) {
    const before = fake.calls.length
    const { plan, commit } = handlers(runtime, held.id)
    const planValue = (await plan.run(held.input, callFor("work"))) as Record<string, unknown>
    const sent: Sent[] = []
    const answer = (await commit.run({}, { ...callFor("work", sent), plan: planValue })) as { trust: string; output: { ok: boolean; status: number } }
    assert.equal(answer.trust, "untrusted", held.id)
    assert.equal(answer.output.ok, true, held.id)
    assert.equal(answer.output.status, held.status, held.id)
    assert.deepEqual(fake.calls.slice(before), [`${held.method} ${held.path}`], held.id)
    const action = runtime.manifest.actions.find((entry) => entry.id === held.id)
    assert.ok(action !== undefined)
    assert.deepEqual(
      sent.map((item) => item.data),
      (action.appliesTo?.sources ?? []).map((capability) => ({ capability, account: "work", reason: "write" })),
      held.id,
    )
  }
})

test("a typed action's commit without its plan is PLAN_INVALID", async () => {
  const { runtime } = setup()
  for (const held of CASES) {
    const { commit } = handlers(runtime, held.id)
    await assert.rejects(
      () => commit.run({}, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID",
      held.id,
    )
  }
})

test("a typed action's commit refuses another account's plan with ACCOUNT_MISMATCH", async () => {
  const { runtime } = setup()
  const { plan, commit } = handlers(runtime, "github.comment")
  // A plan made for work, committed as personal, is another account's.
  const planValue = (await plan.run(COMMENT, callFor("work"))) as Record<string, unknown>
  await assert.rejects(
    () => commit.run({}, { ...callFor("personal"), plan: planValue }),
    (error: unknown) => error instanceof SourceError && error.code === "ACCOUNT_MISMATCH",
  )
})

test("a typed action's commit refuses a plan for another action with PLAN_INVALID", async () => {
  const { runtime } = setup()
  const { plan } = handlers(runtime, "github.comment")
  const { commit } = handlers(runtime, "github.issue-create")
  const planValue = (await plan.run(COMMENT, callFor("work"))) as Record<string, unknown>
  await assert.rejects(
    () => commit.run({}, { ...callFor("work"), plan: planValue }),
    (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID",
  )
})

test("every path segment is checked, so a traversal or a nested path is refused before any request", async () => {
  const { runtime, fake } = setup()
  const injections = [
    { id: "github.comment", input: { ...COMMENT, owner: ".." } },
    { id: "github.comment", input: { ...COMMENT, owner: "example/other" } },
    { id: "github.comment", input: { ...COMMENT, owner: "example%2fother" } },
    { id: "github.comment", input: { ...COMMENT, repo: "../.." } },
    { id: "github.comment", input: { ...COMMENT, repo: "work/issues/8/comments" } },
    { id: "github.comment", input: { ...COMMENT, number: 0 } },
    { id: "github.comment", input: { ...COMMENT, number: -1 } },
    { id: "github.comment", input: { ...COMMENT, number: 1.5 } },
    { id: "github.issue-create", input: { ...ISSUE_CREATE, repo: ".." } },
    { id: "github.issue-update", input: { ...ISSUE_UPDATE, number: "7" } },
    { id: "github.pr-review", input: { ...REVIEW, event: "MERGE" } },
    { id: "github.pr-review", input: { ...REVIEW, number: 0 } },
    { id: "github.pr-merge", input: { ...MERGE, sha: "not-a-commit" } },
    { id: "github.pr-merge", input: { ...MERGE, method: "octopus" } },
    { id: "github.pr-create", input: { ...PULL_CREATE, head: "../main" } },
    { id: "github.pr-create", input: { ...PULL_CREATE, base: "main\nmalicious" } },
    { id: "github.label-add", input: { ...LABELS, labels: [] } },
    { id: "github.label-add", input: { ...LABELS, labels: ["ops", ""] } },
    { id: "github.notification-read", input: { threadId: "../101" } },
    { id: "github.notification-read", input: { threadId: "101/comments" } },
  ]
  for (const held of injections) {
    const { plan } = handlers(runtime, held.id)
    await assert.rejects(
      () => plan.run(held.input, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      `${held.id}: ${JSON.stringify(held.input)}`,
    )
  }
  assert.deepEqual(fake.calls, [], "no refusal reached GitHub")
})

test("an issue update with nothing to change is refused, and a review that asks for changes needs a body", async () => {
  const { runtime } = setup()
  const { plan } = handlers(runtime, "github.issue-update")
  await assert.rejects(
    () => plan.run({ owner: "example", repo: "work", number: 7 }, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
  )
  // An approval may leave the review's text out; a comment or a request for changes may not.
  const approval = (await handlers(runtime, "github.pr-review").plan.run({ owner: "example", repo: "work", number: 8, event: "APPROVE" }, callFor("work"))) as unknown
  assert.ok(approval !== undefined)
  for (const event of ["COMMENT", "REQUEST_CHANGES"]) {
    await assert.rejects(
      () => handlers(runtime, "github.pr-review").plan.run({ owner: "example", repo: "work", number: 8, event }, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      event,
    )
  }
})

test("each typed action answers a named title and an input schema whose properties all carry titles", () => {
  assert.deepEqual(TYPED_ACTIONS.map((action) => action.id), [
    "github.comment",
    "github.issue-create",
    "github.issue-update",
    "github.pr-review",
    "github.pr-merge",
    "github.pr-create",
    "github.label-add",
    "github.notification-read",
  ])
  for (const action of TYPED_ACTIONS) {
    assert.ok(action.title.length > 0, action.id)
    assert.equal(action.input["type"], "object", action.id)
    const properties = action.input["properties"] as Record<string, { title?: string }>
    for (const [key, value] of Object.entries(properties)) assert.equal(typeof value.title, "string", `${action.id}.${key}`)
  }
})

test("a commit GitHub answers 401 marks the alias, and a working commit clears it", async () => {
  const fake = createFakeGitHub()
  const marked: string[] = []
  const cleared: string[] = []
  const base = runtimeFor().accounts
  const runtime = runtimeFor({
    overrides: {
      provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }),
      accounts: {
        ...base,
        async mark(alias: string) {
          marked.push(alias)
        },
        async clear(alias: string) {
          cleared.push(alias)
        },
      },
    },
  })
  const { plan, commit } = handlers(runtime, "github.comment")
  const planValue = (await plan.run(COMMENT, callFor("work"))) as Record<string, unknown>
  fake.revoke("ana-work")
  const answer = (await commit.run({}, { ...callFor("work"), plan: planValue })) as { output: { ok: boolean; status: number } }
  // A 4xx is a result, not an exception, and the alias is marked.
  assert.equal(answer.output.ok, false)
  assert.equal(answer.output.status, 401)
  assert.deepEqual(marked, ["work"])
  const good = (await plan.run(COMMENT, callFor("personal"))) as Record<string, unknown>
  await commit.run({}, { ...callFor("personal"), plan: good })
  assert.deepEqual(cleared, ["personal"])
})

test("the typed actions send the body GitHub's API describes, with named fields only", async () => {
  const { runtime, fake } = setup()
  const merge = (await handlers(runtime, "github.pr-merge").plan.run({ ...MERGE, title: "Squash the queue retry", sha: "1a2b3c4d5e6f" }, callFor("work"))) as {
    output: { call: { body: Record<string, unknown> } }
  }
  // `sha` is a whole commit id, so the merge body carries it as written; `method` becomes merge_method.
  assert.deepEqual(merge.output.call.body, { merge_method: "squash", commit_title: "Squash the queue retry", sha: "1a2b3c4d5e6f" })
  const issue = (await handlers(runtime, "github.issue-create").plan.run(ISSUE_CREATE, callFor("work"))) as { output: { call: { body: Record<string, unknown> } } }
  assert.deepEqual(issue.output.call.body, { title: "A test issue", body: "Opened by a test.", labels: ["ops"] })
  assert.deepEqual(fake.calls, [])
})
