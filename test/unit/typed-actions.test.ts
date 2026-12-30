import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { manifest } from "../../src/manifest.ts"
import { PLAN_MAX_BYTES, register } from "@we-the-rebel-alliance/plugin-contract/register"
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
const ASSIGN_ADD = { owner: "example", repo: "work", number: 7, assignees: ["ana-work"], operation: "add" }
const ASSIGN_REMOVE = { owner: "example", repo: "work", number: 7, assignees: ["ana-work"], operation: "remove" }
const AUTOMERGE = { owner: "example", repo: "work", number: 8, method: "squash" }
const BRANCH_CREATE = { owner: "example", repo: "work", name: "release/v1", sha: "1a2b3c4d5e6f" }
const WORKFLOW_DISPATCH = { owner: "example", repo: "work", workflow: "ci.yml", ref: "main", inputs: { release: "v1" } }
const RELEASE_CREATE = { owner: "example", repo: "work", tag: "v1.2.0", name: "Retry release", body: "Notes.", draft: false }
const PR_UPDATE = { owner: "example", repo: "work", number: 8, title: "Retry the webhook delivery again" }
const ISSUE_CLOSE = { owner: "example", repo: "work", number: 7, reason: "completed" }
const REVIEWER_REQUEST = { owner: "example", repo: "work", number: 8, reviewers: ["ana-work"] }

const CASES = [
  { id: "github.comment", input: COMMENT, method: "POST", path: "/repos/example/work/issues/7/comments", status: 201 },
  { id: "github.issue-create", input: ISSUE_CREATE, method: "POST", path: "/repos/example/work/issues", status: 201 },
  { id: "github.issue-update", input: ISSUE_UPDATE, method: "PATCH", path: "/repos/example/work/issues/7", status: 200 },
  { id: "github.pr-review", input: REVIEW, method: "POST", path: "/repos/example/work/pulls/8/reviews", status: 200 },
  { id: "github.pr-merge", input: MERGE, method: "PUT", path: "/repos/example/work/pulls/8/merge", status: 200 },
  { id: "github.pr-create", input: PULL_CREATE, method: "POST", path: "/repos/example/work/pulls", status: 201 },
  { id: "github.label-add", input: LABELS, method: "POST", path: "/repos/example/work/issues/7/labels", status: 200 },
  { id: "github.notification-read", input: NOTIFICATION, method: "PATCH", path: "/notifications/threads/101", status: 205 },
  { id: "github.assign", input: ASSIGN_ADD, method: "POST", path: "/repos/example/work/issues/7/assignees", status: 201 },
  { id: "github.branch-create", input: BRANCH_CREATE, method: "POST", path: "/repos/example/work/git/refs", status: 201 },
  { id: "github.workflow-dispatch", input: WORKFLOW_DISPATCH, method: "POST", path: "/repos/example/work/actions/workflows/ci.yml/dispatches", status: 204 },
  { id: "github.release-create", input: RELEASE_CREATE, method: "POST", path: "/repos/example/work/releases", status: 201 },
  { id: "github.pr-update", input: PR_UPDATE, method: "PATCH", path: "/repos/example/work/pulls/8", status: 200 },
  { id: "github.issue-close", input: ISSUE_CLOSE, method: "PATCH", path: "/repos/example/work/issues/7", status: 200 },
  { id: "github.pr-reviewer-request", input: REVIEWER_REQUEST, method: "POST", path: "/repos/example/work/pulls/8/requested_reviewers", status: 201 },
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
    { id: "github.assign", input: { ...ASSIGN_ADD, assignees: [] } },
    { id: "github.assign", input: { ...ASSIGN_ADD, assignees: ["bad/login"] } },
    { id: "github.assign", input: { ...ASSIGN_ADD, operation: "replace" } },
    { id: "github.pr-automerge", input: { ...AUTOMERGE, method: "octopus" } },
    { id: "github.pr-automerge", input: { ...AUTOMERGE, sha: "not-a-commit" } },
    { id: "github.pr-automerge", input: { ...AUTOMERGE, owner: ".." } },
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
    "github.pr-automerge",
    "github.assign",
    "github.branch-create",
    "github.workflow-dispatch",
    "github.release-create",
    "github.pr-update",
    "github.issue-close",
    "github.pr-reviewer-request",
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
  const branch = (await handlers(runtime, "github.branch-create").plan.run(BRANCH_CREATE, callFor("work"))) as { output: { call: { body: Record<string, unknown> } } }
  assert.deepEqual(branch.output.call.body, { ref: "refs/heads/release/v1", sha: "1a2b3c4d5e6f" })
  const dispatch = (await handlers(runtime, "github.workflow-dispatch").plan.run(WORKFLOW_DISPATCH, callFor("work"))) as { output: { call: { body: Record<string, unknown> } } }
  assert.deepEqual(dispatch.output.call.body, { ref: "main", inputs: { release: "v1" } })
  const release = (await handlers(runtime, "github.release-create").plan.run(RELEASE_CREATE, callFor("work"))) as { output: { call: { body: Record<string, unknown> } } }
  assert.deepEqual(release.output.call.body, { tag_name: "v1.2.0", name: "Retry release", body: "Notes.", draft: false })
  const prUpdate = (await handlers(runtime, "github.pr-update").plan.run(PR_UPDATE, callFor("work"))) as { output: { call: { body: Record<string, unknown> } } }
  assert.deepEqual(prUpdate.output.call.body, { title: "Retry the webhook delivery again" })
  const issueClose = (await handlers(runtime, "github.issue-close").plan.run(ISSUE_CLOSE, callFor("work"))) as { output: { call: { body: Record<string, unknown> } } }
  assert.deepEqual(issueClose.output.call.body, { state: "closed", state_reason: "completed" })
  const reviewers = (await handlers(runtime, "github.pr-reviewer-request").plan.run(REVIEWER_REQUEST, callFor("work"))) as { output: { call: { body: Record<string, unknown> } } }
  assert.deepEqual(reviewers.output.call.body, { reviewers: ["ana-work"] })
  assert.deepEqual(fake.calls, [])
})

/**
 * The smallest host `register` needs, with the RPC handlers captured, so a test can call the plan and commit doors the
 * way the host does. The plan door is a read, so no permission hook is needed.
 */
async function registered(runtime = runtimeFor()) {
  const handlers: Record<string, (input: unknown, call: unknown) => Promise<unknown>> = {}
  const context = {
    options: { access: "all", accounts: { work: {}, personal: {} } },
    agent: {
      async list() {
        return { data: [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }] }
      },
      async get() {
        return { data: { permissions: [{ action: "*", resource: "*", effect: "allow" }] } }
      },
      async transform(callback: (editor: { list(): unknown[]; update(id: string, update: (agent: unknown) => void): void }) => void) {
        const agents = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }]
        callback({ list: () => agents, update() {} })
        return { async dispose() {} }
      },
    },
    tool: {
      async transform(
        callback: (editor: {
          namespace(value: { readonly name: string }): void
          add(tool: unknown): void
          list(): readonly { readonly id: string; readonly options?: { readonly permission?: unknown } }[]
          update(id: string, update: (tool: Record<string, unknown>) => void): void
        }) => void,
      ) {
        callback({ namespace() {}, add() {}, list: () => [], update() {} })
        return { async dispose() {} }
      },
    },
    session: {
      async get() {
        return { agent: "build", permissions: [] }
      },
    },
    permission: {
      async hook() {
        return { async dispose() {} }
      },
      async assert() {},
    },
    rpc: {
      async register(_definition: unknown, registered: Record<string, (input: unknown, call: unknown) => Promise<unknown>>) {
        Object.assign(handlers, registered)
        return {
          events: {
            async emit() {},
          },
          async dispose() {},
        }
      },
    },
  }
  const registration = await register(context as unknown as Parameters<typeof register>[0], manifest, handlersFor(runtime))
  const call = async (method: string, input: Readonly<Record<string, unknown>>, account = "work"): Promise<Record<string, unknown>> => {
    const handler = handlers[method]
    if (handler === undefined) throw new Error(`no RPC handler for ${method}`)
    const answer = await handler({ sessionID: "ses_test", input: account === "" ? input : { ...input, account } }, {
      signal: new AbortController().signal,
      error: (type: string, message: string, data?: unknown) => Object.assign(new Error(message), { type, data }),
    })
    if (answer instanceof Error) throw answer
    return answer as Record<string, unknown>
  }
  return { call, async close() { await registration.dispose() } }
}

test("a label-add preview of 15 long labels passes the register's plan check, each change under 500 characters", async () => {
  const world = await registered()
  try {
    const labels = Array.from({ length: 15 }, (_, index) => `${String(index).padStart(2, "0")}-${"o".repeat(37)}`)
    assert.ok(labels.every((label) => label.length === 40))
    const plan = await world.call("plan_label_add", { owner: "example", repo: "work", number: 7, labels })
    assert.equal(plan["method"], "commit_label_add")
    const changes = plan["changes"] as string[]
    assert.ok(changes.length > 0)
    for (const sentence of changes) assert.ok(sentence.length <= 500, `${sentence.length}: ${sentence}`)
    assert.ok(typeof plan["planId"] === "string" && (plan["planId"] as string).length > 0)
    // The checked input carries every label whole; only the sentence is cut.
    const output = plan["output"] as { input: { labels: string[] }; call: { body: { labels: string[] } } }
    assert.deepEqual(output.input.labels, labels)
    assert.deepEqual(output.call.body.labels, labels)
  } finally {
    await world.close()
  }
})

test("a pr-create preview of maximum-length branches and a maximum body stays inside the register's plan limit", async () => {
  const world = await registered()
  try {
    const head = `${"o".repeat(39)}:${"b".repeat(200)}`
    const base = "m".repeat(200)
    const body = "A long description".repeat(1_100).slice(0, 18_000)
    const plan = await world.call("plan_pr_create", { owner: "example", repo: "work", title: "Maximum lengths", head, base, body })
    assert.equal(plan["method"], "commit_pr_create")
    for (const sentence of plan["changes"] as string[]) assert.ok(sentence.length <= 500, `${sentence.length}: ${sentence}`)
    // The plan the register stores is JSON under its 65,536-byte limit, and the checked input carries both fields whole.
    assert.ok(Buffer.byteLength(JSON.stringify(plan)) < PLAN_MAX_BYTES, String(Buffer.byteLength(JSON.stringify(plan))))
    const output = plan["output"] as { input: { head: string; base: string; body: string } }
    assert.equal(output.input.head, head)
    assert.equal(output.input.base, base)
    assert.equal(output.input.body, body)
  } finally {
    await world.close()
  }
})

test("a comment of the longest body passes the register's plan check under 65,536 bytes", async () => {
  const world = await registered()
  try {
    const body = "A long comment".repeat(1_400).slice(0, 18_000)
    const plan = await world.call("plan_comment", { owner: "example", repo: "work", number: 7, body })
    const bytes = Buffer.byteLength(JSON.stringify(plan))
    assert.ok(bytes < PLAN_MAX_BYTES, String(bytes))
    assert.equal(((plan["output"] as { input: { body: string } }).input).body, body)
  } finally {
    await world.close()
  }
})

test("the longest body of escapes plus multi-byte title and labels stays inside the plan limit, for every action", async () => {
  const world = await registered()
  try {
    // A quote and a backslash are the most a JSON string can cost per character, and 3-byte CJK maximizes title/labels.
    const body = "\"\\".repeat(4_749)
    assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 19_000)
    const owner = "o".repeat(39)
    const repo = "r".repeat(100)
    const title = "中".repeat(256)
    const labels = Array.from({ length: 50 }, (_, index) => `${"中".repeat(47)}${String(index).padStart(3, "0")}`)
    const head = `${"h".repeat(39)}:${"b".repeat(200)}`
    const base = "b".repeat(200)
    const inputs: [string, Readonly<Record<string, unknown>>][] = [
      ["plan_comment", { owner, repo, number: 2_147_483_647, body }],
      ["plan_issue_create", { owner, repo, title, body, labels }],
      ["plan_issue_update", { owner, repo, number: 2_147_483_647, title, body, state: "closed", labels }],
      ["plan_pr_review", { owner, repo, number: 2_147_483_647, event: "COMMENT", body }],
      ["plan_pr_merge", { owner, repo, number: 2_147_483_647, method: "squash", title, message: body }],
      ["plan_pr_automerge", { owner, repo, number: 2_147_483_647, method: "squash", title, message: body }],
      ["plan_pr_create", { owner, repo, title, head, base, body }],
    ]
    for (const [method, input] of inputs) {
      const plan = await world.call(method, input)
      const bytes = Buffer.byteLength(JSON.stringify(plan))
      assert.ok(bytes < PLAN_MAX_BYTES, `${method}: ${bytes}`)
    }
  } finally {
    await world.close()
  }
})

test("a pr-create head may name another fork's owner, and a base may never name one", async () => {
  const { runtime } = setup()
  const { plan } = handlers(runtime, "github.pr-create")
  const forked = (await plan.run({ ...PULL_CREATE, head: "sam-work:queue-retry" }, callFor("work"))) as { output: { call: { body: { head: string } } } }
  assert.equal(forked.output.call.body.head, "sam-work:queue-retry")
  for (const input of [
    { ...PULL_CREATE, base: "sam-work:main" },
    { ...PULL_CREATE, head: "a:b:c" },
    { ...PULL_CREATE, head: ":queue-retry" },
    { ...PULL_CREATE, head: "-queue-retry" },
    { ...PULL_CREATE, head: "sam-work:-branch" },
    { ...PULL_CREATE, head: "sam-work:/branch" },
    { ...PULL_CREATE, head: "sam-work:." },
    { ...PULL_CREATE, base: "-main" },
  ]) {
    await assert.rejects(
      () => plan.run(input, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      JSON.stringify(input),
    )
  }
})

test("a label with a newline or another control character is refused before any request", async () => {
  const { runtime, fake } = setup()
  const { plan } = handlers(runtime, "github.label-add")
  for (const label of ["ops\nadmin", "ops\r\nadmin", "ops\u0000admin", "ops\u001b[31m"]) {
    await assert.rejects(
      () => plan.run({ ...LABELS, labels: [label] }, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      JSON.stringify(label),
    )
  }
  assert.deepEqual(fake.calls, [])
})

test("github.assign supports removing assignees and defaults operation to add", async () => {
  const { runtime, fake } = setup()
  const { plan, commit } = handlers(runtime, "github.assign")
  const defaultPlan = (await plan.run({ owner: "example", repo: "work", number: 7, assignees: ["ana-work"] }, callFor("work"))) as {
    output: { input: { operation: string }; call: { method: string; path: string; body: { assignees: string[] } } }
  }
  assert.equal(defaultPlan.output.input.operation, "add")
  assert.equal(defaultPlan.output.call.method, "POST")
  assert.equal(defaultPlan.output.call.path, "/repos/example/work/issues/7/assignees")
  assert.deepEqual(defaultPlan.output.call.body, { assignees: ["ana-work"] })

  const removePlan = (await plan.run(ASSIGN_REMOVE, callFor("work"))) as Record<string, unknown>
  assert.deepEqual(fake.calls, [], "preview performs no I/O")
  const removeOut = removePlan["output"] as { call: { method: string; path: string; body: { assignees: string[] } } }
  assert.equal(removeOut.call.method, "DELETE")
  assert.equal(removeOut.call.path, "/repos/example/work/issues/7/assignees")
  assert.deepEqual(removeOut.call.body, { assignees: ["ana-work"] })

  const sent: Sent[] = []
  const committed = (await commit.run({}, { ...callFor("work", sent), plan: removePlan })) as { trust: string; output: { ok: boolean; status: number; url?: string } }
  assert.equal(committed.trust, "untrusted")
  assert.equal(committed.output.ok, true)
  assert.equal(committed.output.status, 200)
  assert.equal(committed.output.url, "https://github.com/example/work/issues/7")
  assert.deepEqual(fake.calls, ["DELETE /repos/example/work/issues/7/assignees"])
  assert.deepEqual(
    sent.map((item) => item.data),
    ["github.activity", "github.issues", "github.pulls"].map((capability) => ({ capability, account: "work", reason: "write" })),
  )
})

test("github.pr-automerge previews without I/O, resolves node_id, runs GraphQL, and reports disabled auto-merge cleanly", async () => {
  const { runtime, fake } = setup()
  const { plan, commit } = handlers(runtime, "github.pr-automerge")
  const fullSha = "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b"
  const preview = (await plan.run({ ...AUTOMERGE, title: "Auto squash", message: "Merge when green.", sha: fullSha }, callFor("work"))) as Record<string, unknown>
  assert.equal(preview["method"], "commit_pr_automerge")
  assert.equal(preview["trust"], "untrusted")
  assert.deepEqual(fake.calls, [], "preview performs no I/O")
  const previewCall = (preview["output"] as { call: { graphql: { query: string; variables: Record<string, unknown> } } }).call
  assert.match(previewCall.graphql.query, /enablePullRequestAutoMerge/)
  assert.deepEqual(previewCall.graphql.variables, {
    mergeMethod: "SQUASH",
    commitHeadline: "Auto squash",
    commitBody: "Merge when green.",
    expectedHeadOid: fullSha,
  })

  const sent: Sent[] = []
  const committed = (await commit.run({}, { ...callFor("work", sent), plan: preview })) as {
    trust: string
    output: { ok: boolean; status: number; url?: string }
  }
  assert.equal(committed.trust, "untrusted")
  assert.equal(committed.output.ok, true)
  assert.equal(committed.output.status, 200)
  assert.equal(committed.output.url, "https://github.com/example/work/pull/8")
  assert.deepEqual(fake.calls, ["GET /repos/example/work/pulls/8", "POST /graphql"])
  assert.equal(fake.graphqlRequests[0]?.["pullRequestId"], "PR_fixture_8")
  assert.equal(fake.graphqlRequests[0]?.["mergeMethod"], "SQUASH")
  assert.deepEqual(
    sent.map((item) => item.data),
    ["github.activity", "github.issues", "github.pulls"].map((capability) => ({ capability, account: "work", reason: "write" })),
  )

  // When a repository disallows auto-merge, commit returns ok: false with a clear nextStep and emits no changed event.
  const disabledPreview = (await plan.run({ owner: "example", repo: "work", number: 999 }, callFor("work"))) as Record<string, unknown>
  const disabledSent: Sent[] = []
  const disabled = (await commit.run({}, { ...callFor("work", disabledSent), plan: disabledPreview })) as {
    output: { ok: boolean; status: number; nextStep?: string }
  }
  assert.equal(disabled.output.ok, false)
  assert.equal(disabled.output.status, 200)
  assert.match(disabled.output.nextStep ?? "", /Allow auto-merge/i)
  assert.deepEqual(disabledSent, [])

  // A commit without its plan is refused with PLAN_INVALID.
  await assert.rejects(
    () => commit.run({}, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID",
  )
})

test("github.pr-automerge respects the configured repositories ceiling", async () => {
  const fake = createFakeGitHub()
  const runtime = runtimeFor({
    overrides: {
      provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }),
      repositories: () => ["example/work"],
    },
  })
  const { plan, commit } = handlers(runtime, "github.pr-automerge")
  const allowed = (await plan.run(AUTOMERGE, callFor("work"))) as Record<string, unknown>
  const result = (await commit.run({}, { ...callFor("work"), plan: allowed })) as { output: { ok: boolean } }
  assert.equal(result.output.ok, true)

  await assert.rejects(
    () => plan.run({ ...AUTOMERGE, repo: "other" }, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
})

test("github.pr-review supports APPROVE, REQUEST_CHANGES and COMMENT from a pull request card", async () => {
  const { runtime, fake } = setup()
  const { plan, commit } = handlers(runtime, "github.pr-review")
  for (const input of [
    { owner: "example", repo: "work", number: 8, event: "APPROVE" },
    { owner: "example", repo: "work", number: 8, event: "APPROVE", body: "Looks good." },
    { owner: "example", repo: "work", number: 8, event: "REQUEST_CHANGES", body: "Please add a test." },
    { owner: "example", repo: "work", number: 8, event: "COMMENT", body: "One small question." },
  ]) {
    const preview = (await plan.run(input, callFor("work"))) as Record<string, unknown>
    const result = (await commit.run({}, { ...callFor("work"), plan: preview })) as { output: { ok: boolean; status: number } }
    assert.equal(result.output.ok, true, JSON.stringify(input))
    assert.equal(result.output.status, 200, JSON.stringify(input))
  }
  assert.equal(fake.calls.filter((call) => call === "POST /repos/example/work/pulls/8/reviews").length, 4)
})

test("github.pr-automerge requires a full 40-char SHA and omits commit text on rebase", async () => {
  const { runtime, fake } = setup()
  const automerge = handlers(runtime, "github.pr-automerge")
  const merge = handlers(runtime, "github.pr-merge")

  await assert.rejects(
    () => automerge.plan.run({ ...AUTOMERGE, sha: "1a2b3c4d5e6f" }, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
  )
  // REST github.pr-merge still accepts abbreviated SHAs.
  const mergePreview = (await merge.plan.run({ ...MERGE, sha: "1a2b3c4d5e6f" }, callFor("work"))) as Record<string, unknown>
  assert.equal(mergePreview["method"], "commit_pr_merge")

  const rebasePreview = (await automerge.plan.run(
    { ...AUTOMERGE, method: "rebase", title: "Ignored headline", message: "Ignored body." },
    callFor("work"),
  )) as { output: { call: { graphql: { variables: Record<string, unknown> } } } }
  assert.deepEqual(rebasePreview.output.call.graphql.variables, { mergeMethod: "REBASE" })
  assert.deepEqual(fake.calls, [])
})

test("github.pr-automerge refuses redirects and mismatched PR number or repository without calling GraphQL", async () => {
  const cases: readonly { name: string; respond: () => Response }[] = [
    {
      name: "301 redirect",
      respond: () => new Response(null, { status: 301, headers: { location: "https://api.github.com/repos/other/repo/pulls/8" } }),
    },
    {
      name: "mismatched number",
      respond: () =>
        new Response(JSON.stringify({ number: 9, node_id: "PR_wrong_num", base: { repo: { full_name: "example/work" } } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    },
    {
      name: "mismatched base.repo.full_name",
      respond: () =>
        new Response(JSON.stringify({ number: 8, node_id: "PR_wrong_repo", base: { repo: { full_name: "example/other" } } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    },
    {
      name: "missing base.repo.full_name",
      respond: () =>
        new Response(JSON.stringify({ number: 8, node_id: "PR_no_repo" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    },
  ]

  for (const item of cases) {
    const calls: string[] = []
    const customFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      calls.push(`${init?.method ?? "GET"} ${url.pathname}`)
      if (url.pathname === "/repos/example/work/pulls/8") return item.respond()
      throw new Error(`unexpected request for ${item.name}: ${init?.method ?? "GET"} ${url.pathname}`)
    }
    const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: customFetch }) } })
    const { plan, commit } = handlers(runtime, "github.pr-automerge")
    const preview = (await plan.run(AUTOMERGE, callFor("work"))) as Record<string, unknown>
    await assert.rejects(
      () => commit.run({}, { ...callFor("work"), plan: preview }),
      (error: unknown) => error instanceof SourceError && (item.name === "301 redirect" ? error.code === "INPUT_INVALID" : error.code === "PLAN_INVALID"),
      item.name,
    )
    assert.deepEqual(calls, ["GET /repos/example/work/pulls/8"], item.name)
  }
})

test("graphqlFailureStep runs only on GraphQL actions, narrows branch-protection matching, and maps GraphQL error types", async () => {
  const rest422Fetch: typeof fetch = async () =>
    new Response(JSON.stringify({ message: "Validation Failed", errors: [{ message: "Title is required" }] }), {
      status: 422,
      headers: { "content-type": "application/json" },
    })
  const restRuntime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: rest422Fetch }) } })
  const comment = handlers(restRuntime, "github.comment")
  const commentPlan = (await comment.plan.run(COMMENT, callFor("work"))) as Record<string, unknown>
  const commentResult = (await comment.commit.run({}, { ...callFor("work"), plan: commentPlan })) as {
    output: { ok: boolean; status: number; nextStep?: string }
  }
  assert.equal(commentResult.output.ok, false)
  assert.equal(commentResult.output.status, 422)
  assert.equal(commentResult.output.nextStep, undefined)

  const gqlCases: readonly { name: string; errors: readonly Record<string, unknown>[]; expect: RegExp | undefined }[] = [
    { name: "bare required word", errors: [{ message: "expectedHeadOid is required" }], expect: undefined },
    { name: "protected branch message", errors: [{ message: "Protected branch rules must be configured" }], expect: /branch protection/i },
    { name: "RATE_LIMITED type", errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }], expect: /rate-limited/i },
    { name: "FORBIDDEN type", errors: [{ type: "FORBIDDEN", message: "Resource not accessible" }], expect: /refused this call/i },
    { name: "NOT_FOUND type", errors: [{ type: "NOT_FOUND", message: "Could not resolve" }], expect: /did not find/i },
  ]
  for (const item of gqlCases) {
    const customFetch: typeof fetch = async (input) => {
      const url = new URL(String(input))
      if (url.pathname === "/repos/example/work/pulls/8") {
        return new Response(JSON.stringify({ number: 8, node_id: "PR_fixture_8", base: { repo: { full_name: "example/work" } } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      if (url.pathname === "/graphql") {
        return new Response(
          JSON.stringify({
            data: { enablePullRequestAutoMerge: { pullRequest: { url: "https://github.com/example/work/pull/8" } } },
            errors: item.errors,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      throw new Error(`unexpected ${url.pathname}`)
    }
    const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: customFetch }) } })
    const automerge = handlers(runtime, "github.pr-automerge")
    const preview = (await automerge.plan.run(AUTOMERGE, callFor("work"))) as Record<string, unknown>
    const result = (await automerge.commit.run({}, { ...callFor("work"), plan: preview })) as {
      output: { ok: boolean; status: number; nextStep?: string; url?: string }
    }
    assert.equal(result.output.ok, false, item.name)
    assert.equal(result.output.status, 200, item.name)
    assert.equal(result.output.url, undefined, `${item.name}: url omitted when ok is false`)
    if (item.expect === undefined) {
      assert.equal(result.output.nextStep, undefined, item.name)
    } else {
      assert.match(result.output.nextStep ?? "", item.expect, item.name)
    }
  }
})
