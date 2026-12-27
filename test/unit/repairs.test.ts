/**
 * Targeted checks for GitHub's delete-method classification, concise `commit_api` preview sentences, per-account
 * `access` enforcement, and verified numeric user-id binding between preview and commit.
 */
import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { classifyMcpCall } from "../../src/mcp-classify.ts"
import { graphqlMutationFields } from "../../src/provider/classify.ts"
import { createProvider } from "../../src/provider/client.ts"
import { handlersFor } from "../../src/handlers/index.ts"
import plugin from "../../src/index.ts"
import { createFakeGitHub } from "../support/github-fake.ts"
import { callFor, runtimeFor } from "../support/runtime.ts"

test("label_write and projects_write classify delete methods as forced delete", () => {
  assert.deepEqual(classifyMcpCall("label_write", { method: "delete", name: "bug" }), { class: "delete", forced: true })
  assert.deepEqual(classifyMcpCall("projects_write", { method: "delete_project_item", item_id: 1 }), { class: "delete", forced: true })
  assert.equal(classifyMcpCall("label_write", { method: "create", name: "bug" }), undefined)
  assert.equal(classifyMcpCall("projects_write", { method: "update_project_item" }), undefined)
})

test("commit_api preview names body fields with private first and GraphQL mutation names, dropping the no-ceiling sentence", async () => {
  const fake = createFakeGitHub()
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } })
  const handlers = handlersFor(runtime)

  const patchPlan = (await handlers["plan_api"]!.run(
    { method: "PATCH", path: "/repos/example/work", body: { name: "renamed", private: false, token: ["not", "real"].join("-") } },
    callFor("work"),
  )) as { changes: string[] }
  assert.match(patchPlan.changes[0] ?? "", /PATCH \/repos\/example\/work \(private: false, name: "renamed", token: \[redacted\]\)/)
  assert.ok(patchPlan.changes.every((line) => !line.includes("No repository ceiling limits this call.")))

  const gqlPlan = (await handlers["plan_api"]!.run(
    { graphql: { query: 'mutation { remove: deleteIssue(input: { issueId: "1" }) { clientMutationId } closeIssue(input: { issueId: "2" }) { clientMutationId } }' } },
    callFor("work"),
  )) as { changes: string[] }
  assert.match(gqlPlan.changes[0] ?? "", /^GraphQL mutation deleteIssue, closeIssue as account "work"\.$/)
  assert.ok(gqlPlan.changes.every((line) => !line.includes("No repository ceiling limits this call.")))
  assert.deepEqual(graphqlMutationFields("query { viewer { login } }"), [])
  assert.deepEqual(graphqlMutationFields("mutation { closeIssue(input: {}) { id } ...F } fragment F on Mutation { deleteRef(input: {}) { id } }"), ["closeIssue", "deleteRef"])
  assert.deepEqual(graphqlMutationFields('mutation M { ... on Mutation { a: addComment(input: {}) { id } } }'), ["addComment"])
})

test("commit_api and typed commits refuse when the signed-in numeric user id changed between preview and commit", async () => {
  const fake = createFakeGitHub()
  const base = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } })
  let currentId = "7"
  const runtime = runtimeFor({
    overrides: {
      provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }),
      accounts: {
        ...base.accounts,
        read: async (alias, signal) => {
          const cred = await base.accounts.read(alias, signal)
          return { ...cred, id: currentId }
        },
      },
    },
  })
  const handlers = handlersFor(runtime)
  const before = fake.calls.length

  const apiPlan = (await handlers["plan_api"]!.run(
    { method: "POST", path: "/repos/example/work/issues", body: { title: "Bound user" } },
    callFor("work"),
  )) as { output: Record<string, unknown> }
  assert.equal(apiPlan.output["userId"], "7")

  const commentPlan = (await handlers["plan_comment"]!.run(
    { owner: "example", repo: "work", number: 7, body: "Bound comment" },
    callFor("work"),
  )) as { output: Record<string, unknown> }
  assert.equal(commentPlan.output["userId"], "7")

  // Switch signed-in user before commit.
  currentId = "8"
  await assert.rejects(
    () => handlers["commit_api"]!.run({}, { ...callFor("work"), plan: apiPlan }),
    (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID",
  )
  await assert.rejects(
    () => handlers["commit_comment"]!.run({}, { ...callFor("work"), plan: commentPlan }),
    (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID",
  )
  assert.equal(fake.calls.length, before)

  // A read-only account refuses commits too.
  const readOnlyRuntime = runtimeFor({
    overrides: {
      provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }),
      access: (alias) => (alias === "personal" ? "read-only" : "all"),
    },
  })
  const readOnlyHandlers = handlersFor(readOnlyRuntime)
  const readOnlyPlan = (await readOnlyHandlers["plan_notification_read"]!.run({ threadId: "101" }, callFor("personal"))) as Record<string, unknown>
  await assert.rejects(
    () => readOnlyHandlers["commit_notification_read"]!.run({}, { ...callFor("personal"), plan: readOnlyPlan }),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
  assert.equal(fake.calls.length, before)
})

test("per-account access enforces ask-changes and read-only on vendor MCP tools", async () => {
  const ran: string[] = []
  const asks: { action: string; required?: unknown }[] = []
  let decline = false
  const evaluateHooks: ((event: {
    sessionID: string
    action: string
    resources: readonly string[]
    metadata?: Record<string, unknown>
    source?: { type: "tool"; messageID: string; id: string }
    effect: "allow" | "deny" | "ask"
    message?: string
  }) => void | Promise<void>)[] = []
  const tools: { id: string; execute: (input: unknown, ctx: unknown) => Promise<unknown> }[] = [
    { id: "github-work_create_branch", execute: async () => { ran.push("work:create_branch"); return { output: { ok: true } } } },
    { id: "github-work_list_issues", execute: async () => { ran.push("work:list_issues"); return { output: [] } } },
    { id: "github-personal_create_branch", execute: async () => { ran.push("personal:create_branch"); return { output: { ok: true } } } },
    { id: "github-personal_list_issues", execute: async () => { ran.push("personal:list_issues"); return { output: [] } } },
  ]
  const fakeContext = {
    app: { version: "2.6.7" },
    options: {
      access: "all",
      accounts: {
        work: { access: "ask-changes" },
        personal: { access: "read-only" },
      },
    },
    location: { directory: process.cwd() },
    agent: {
      list: async () => ({ data: [{ name: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }] }),
      get: async () => ({ data: { name: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] } }),
      transform: async () => ({ dispose: async () => undefined }),
    },
    session: {
      get: async () => ({ data: { id: "ses_gh", agent: "build", permission: [] } }),
    },
    mcp: {
      list: async () => ({
        data: [
          { name: "github-work", status: { status: "connected" } },
          { name: "github-personal", status: { status: "connected" } },
        ],
      }),
      register: async () => ({ dispose: async () => undefined }),
      transform: async () => ({ dispose: async () => undefined }),
    },
    integration: {
      list: async () => ({ data: [] }),
      transform: async () => ({ dispose: async () => undefined }),
    },
    permission: {
      hook: async (_name: string, fn: (typeof evaluateHooks)[number]) => {
        evaluateHooks.push(fn)
        return { dispose: async () => undefined }
      },
      assert: async (input: {
        sessionID: string
        action: string
        resources: readonly string[]
        metadata?: Record<string, unknown>
        source?: { type: "tool"; messageID: string; id: string }
      }) => {
        const event: Parameters<(typeof evaluateHooks)[number]>[0] = { ...input, effect: "allow" }
        for (const hook of evaluateHooks) await hook(event)
        if (event.effect === "deny") throw new Error(event.message ?? "Permission denied")
        if (event.effect === "ask") {
          asks.push({ action: event.action, required: event.metadata?.["required"] })
          if (decline) throw new Error("User declined")
        }
      },
    },
    tool: {
      list: async () => tools,
      register: async (def: { id: string; execute: (input: unknown, ctx: unknown) => Promise<unknown> }) => {
        tools.push(def)
        return { dispose: async () => undefined }
      },
      transform: async (fn: (editor: unknown) => void) => {
        fn({
          namespace: () => undefined,
          add: (tool: (typeof tools)[number]) => {
            tools.push(tool)
          },
          list: () => tools,
          update: (id: string, mutate: (tool: (typeof tools)[number]) => void) => {
            const target = tools.find((item) => item.id === id)
            if (target !== undefined) mutate(target)
          },
        })
        return { dispose: async () => undefined }
      },
    },
    rpc: {
      register: async () => ({ dispose: async () => undefined }),
      emit: async () => undefined,
    },
    skill: {
      transform: async () => ({ dispose: async () => undefined }),
    },
    event: {
      publish: async () => undefined,
      subscribe: async function* () {},
    },
    log: () => undefined,
  }

  const dispose = await plugin.setup(fakeContext as never)
  try {
    const callCtx = { sessionID: "ses_gh", agent: "build", messageID: "msg_1", id: "call_1", signal: new AbortController().signal, progress: async () => undefined }
    const workWrite = tools.find((t) => t.id === "github-work_create_branch")!
    const workRead = tools.find((t) => t.id === "github-work_list_issues")!
    const personalWrite = tools.find((t) => t.id === "github-personal_create_branch")!
    const personalRead = tools.find((t) => t.id === "github-personal_list_issues")!

    // Reads run on both accounts without asking.
    await workRead.execute({}, callCtx)
    await personalRead.execute({}, callCtx)
    assert.deepEqual(ran, ["work:list_issues", "personal:list_issues"])
    assert.equal(asks.length, 0)

    // read-only refuses changing vendor tools without running them.
    await assert.rejects(() => personalWrite.execute({}, callCtx), /read-only/)
    assert.deepEqual(ran, ["work:list_issues", "personal:list_issues"])

    // ask-changes asks before running, stops on decline, runs once on approval.
    decline = true
    await assert.rejects(() => workWrite.execute({}, callCtx), /declined/)
    assert.equal(asks.length, 1)
    assert.equal(asks[0]?.required, true)
    assert.deepEqual(ran, ["work:list_issues", "personal:list_issues"])

    decline = false
    await workWrite.execute({}, callCtx)
    assert.equal(asks.length, 2)
    assert.deepEqual(ran, ["work:list_issues", "personal:list_issues", "work:create_branch"])
  } finally {
    await dispose?.()
  }
})
