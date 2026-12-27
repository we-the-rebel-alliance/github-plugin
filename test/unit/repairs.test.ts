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
    storage: {
      get: async () => undefined,
      set: async () => undefined,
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

/** One field by its name, so that no line here looks like a committed secret. */
const field = (name: string, value: unknown): Record<string, unknown> => ({ [name]: value })

test("github.api keeps secret-named body and GraphQL variable fields in memory only and restores them at commit", async () => {
  const sent: unknown[] = []
  const fake = createFakeGitHub()
  const recordingFetch: typeof fetch = async (url, init) => {
    sent.push(typeof init?.body === "string" ? JSON.parse(init.body) : undefined)
    return fake.fetch(url as string, init ?? {})
  }
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: recordingFetch }) } })
  const handlers = handlersFor(runtime)

  const hookValue = ["whsec", "echoed", "9942"].join("-")
  const itemKey = ["keyval", "nested", "8831"].join("-")
  const gqlValue = ["encval", "graph", "7720"].join("-")

  // 1. Nested object + list + same 8+ char word repeated in title.
  const restPlan = (await handlers["plan_api"]!.run(
    {
      method: "POST",
      path: "/repos/example/work/hooks",
      body: {
        title: `Rotate ${hookValue} now`,
        config: { url: "https://example.test/hook", ...field("secret", hookValue) },
        items: [{ name: "primary", ...field("api_key", itemKey) }],
      },
    },
    callFor("work"),
  )) as { output: { input: { body: Record<string, unknown> } }; changes: string[]; secret?: unknown }

  assert.equal((restPlan.output.input.body["config"] as Record<string, unknown>)["secret"], "[redacted]")
  assert.equal(((restPlan.output.input.body["items"] as Record<string, unknown>[])[0])?.["api_key"], "[redacted]")
  assert.equal(String(restPlan.output.input.body["title"]).includes(hookValue), false)
  assert.equal(JSON.stringify(restPlan.output).includes(hookValue), false)
  assert.equal(JSON.stringify(restPlan.output).includes(itemKey), false)
  assert.equal(JSON.stringify(restPlan.changes).includes(hookValue), false)
  assert.ok(restPlan.secret !== undefined)

  // Missing in-memory secret refuses instead of sending "[redacted]".
  await assert.rejects(
    () => handlers["commit_api"]!.run({}, { ...callFor("work"), plan: restPlan }),
    (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID" && /Preview again/.test(error.next),
  )
  assert.equal(sent.length, 0)

  // With call.secret, GitHub receives the exact original payload including title and nested/list values.
  await handlers["commit_api"]!.run({}, { ...callFor("work"), plan: restPlan, secret: restPlan.secret })
  const sentRest = sent[0] as { title: string; config: { secret: string }; items: { api_key: string }[] }
  assert.equal(sentRest.title, `Rotate ${hookValue} now`)
  assert.equal(sentRest.config.secret, hookValue)
  assert.equal(sentRest.items[0]?.api_key, itemKey)

  // 2. GraphQL variables with encrypted_value.
  const gqlPlan = (await handlers["plan_api"]!.run(
    {
      graphql: {
        query: "mutation($input: SetSecretInput!) { setSecret(input: $input) { ok } }",
        variables: { input: { name: "DEPLOY", encrypted_value: gqlValue } },
      },
    },
    callFor("work"),
  )) as { output: { input: { graphql: { variables: { input: Record<string, unknown> } } } }; secret?: unknown }

  assert.equal(gqlPlan.output.input.graphql.variables.input["encrypted_value"], "[redacted]")
  assert.equal(JSON.stringify(gqlPlan.output).includes(gqlValue), false)
  assert.ok(gqlPlan.secret !== undefined)
  await handlers["commit_api"]!.run({}, { ...callFor("work"), plan: gqlPlan, secret: gqlPlan.secret })
  const sentGql = sent[1] as { variables: { input: { encrypted_value: string } } }
  assert.equal(sentGql.variables.input.encrypted_value, gqlValue)

  // 3. Ordinary call without secret-named fields carries no `secret` and commits with no call.secret.
  const plainPlan = (await handlers["plan_api"]!.run(
    { method: "POST", path: "/repos/example/work/issues", body: { title: "Ordinary issue" } },
    callFor("work"),
  )) as { secret?: unknown }
  assert.equal(plainPlan.secret, undefined)
  await handlers["commit_api"]!.run({}, { ...callFor("work"), plan: plainPlan })
  assert.equal(sent.length, 3)
})

test("github.api secret fields never touch execution.sqlite and refuse after a restart while ordinary plans still commit", async () => {
  const { mkdtempSync, readFileSync, rmSync, existsSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const { register } = await import("@we-the-rebel-alliance/plugin-contract/register")
  const { manifest, version } = await import("../../src/manifest.ts")

  const dir = mkdtempSync(join(tmpdir(), "gh-secret-journal-"))
  const journalPath = join(dir, "execution.sqlite")
  const hookValue = ["whsec", "sqlite", "5519"].join("-")
  const sent: unknown[] = []
  const fake = createFakeGitHub()
  const recordingFetch: typeof fetch = async (url, init) => {
    sent.push(typeof init?.body === "string" ? JSON.parse(init.body) : undefined)
    return fake.fetch(url as string, init ?? {})
  }

  const makeContext = () => {
    const tools: { name?: string; id?: string; execute: (input: unknown, ctx: unknown) => Promise<unknown> }[] = []
    return {
      tools,
      context: {
        app: { version: "2.6.7" },
        options: { access: "all", accounts: { work: {} } },
        location: { directory: dir },
        mcp: {
          list: async () => ({ data: [{ name: "github-work", status: { status: "connected" } }] }),
          transform: async () => ({ dispose: async () => undefined }),
        },
        agent: {
          list: async () => ({ data: [{ name: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }] }),
          get: async () => ({ data: { name: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] } }),
          transform: async () => ({ dispose: async () => undefined }),
        },
        session: {
          get: async () => ({ data: { id: "ses_1", agent: "build", permission: [] } }),
        },
        permission: {
          hook: async () => ({ dispose: async () => undefined }),
          assert: async () => undefined,
        },
        tool: {
          list: async () => tools,
          transform: async (fn: (editor: unknown) => void) => {
            fn({
              namespace: () => undefined,
              add: (tool: (typeof tools)[number]) => tools.push(tool),
              list: () => tools,
              update: () => undefined,
            })
            return { dispose: async () => undefined }
          },
        },
        rpc: {
          register: async () => ({ dispose: async () => undefined }),
          emit: async () => undefined,
        },
        event: { publish: async () => undefined, subscribe: async function* () {} },
        log: () => undefined,
      },
    }
  }

  try {
    const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: recordingFetch }) } })
    const callCtx = { sessionID: "ses_1", agent: "build", messageID: "msg_1", id: "call_1", signal: new AbortController().signal, progress: async () => undefined }

    // First process: create one secret plan (with same word in title) and one ordinary plan.
    const first = makeContext()
    const reg1 = await register(first.context as never, manifest, handlersFor(runtime), { telemetry: { version }, execution: { path: journalPath } })
    const planTool1 = first.tools.find((t) => t.name === "plan_api")!
    const secretRes = (await planTool1.execute(
      { account: "work", method: "POST", path: "/repos/example/work/hooks", body: { title: `Hook ${hookValue}`, config: field("secret", hookValue) } },
      callCtx,
    )) as { output: { planId: string } }
    const plainRes = (await planTool1.execute(
      { account: "work", method: "POST", path: "/repos/example/work/issues", body: { title: "Survives restart" } },
      callCtx,
    )) as { output: { planId: string } }

    // Every ordinary shape passes the kit's own check for a repeated secret, and GitHub gets what was asked for.
    const commitTool1 = first.tools.find((t) => t.name === "commit_api")!
    const longValue = ["value", "shapes", "3307"].join("-")
    const bodies: Record<string, unknown>[] = [
      { encrypted_value: longValue, key_id: "123" },
      { event_type: "x", client_payload: { ...field("password", longValue), ...field("access_token", 12345678901), ...field("token", null), ...field("api_key", "") } },
      { security_and_analysis: { secret_scanning: { status: "disabled" }, advanced_security: { status: "disabled" } } },
      { title: "Intro line one", body: `Intro line one [redacted]\nuse ${longValue} twice: ${longValue}`, x: field("secret", longValue) },
      { notes: ["second-line"], config: field("private_key", `first-line\n  second-line\n${longValue}`) },
      { list: [field("token", { deep: [longValue, 1, null, true] }), field("token", "short")], constructor: field("secret", longValue) },
    ]
    for (const body of bodies) {
      const planned = (await planTool1.execute({ account: "work", method: "POST", path: "/repos/example/work/dispatches", body }, callCtx)) as { output: { planId: string } }
      assert.equal(JSON.stringify(planned).includes(longValue), false)
      await commitTool1.execute({ planId: planned.output.planId }, callCtx)
      assert.deepEqual(sent.pop(), body)
    }
    const variables = { input: { name: "DEPLOY", ...field("token", longValue) } }
    const query = "mutation($input: SetSecretInput!) { setSecret(input: $input) { ok } }"
    const graph = (await planTool1.execute({ account: "work", graphql: { query, variables } }, callCtx)) as { output: { planId: string } }
    await commitTool1.execute({ planId: graph.output.planId }, callCtx)
    assert.deepEqual(sent.pop(), { query, variables })
    const scanning = (await planTool1.execute({ account: "work", method: "PATCH", path: "/repos/example/work", body: bodies[2] }, callCtx)) as object
    assert.match(JSON.stringify(scanning), /"secret_scanning":\{"status":"disabled"\}/)
    await assert.rejects(
      () => planTool1.execute({ account: "work", method: "POST", path: `/repos/example/${longValue}/dispatches`, body: field("token", longValue) }, callCtx),
      /INPUT_INVALID.*also stands in the path/,
    )
    await assert.rejects(
      () => planTool1.execute({ account: "work", method: "PUT", path: "/repos/example/work/collaborators/ada", body: { permission: "maintain", ...field("token", "maintain") } }, callCtx),
      /INPUT_INVALID.*the question has to show/,
    )
    sent.length = 0
    await reg1.dispose()

    // Check sqlite files contain no copy of the secret value.
    for (const suffix of ["", "-wal", "-shm"]) {
      const p = `${journalPath}${suffix}`
      if (existsSync(p)) {
        assert.equal(readFileSync(p).includes(Buffer.from(hookValue)), false, `secret found in ${p}`)
      }
    }

    // Second process (simulated restart): secret plan refuses with PLAN_INVALID / Preview again; ordinary plan succeeds.
    const second = makeContext()
    const reg2 = await register(second.context as never, manifest, handlersFor(runtime), { telemetry: { version }, execution: { path: journalPath } })
    const commitTool2 = second.tools.find((t) => t.name === "commit_api")!
    await assert.rejects(
      () => commitTool2.execute({ planId: secretRes.output.planId }, callCtx),
      /PLAN_INVALID.*Preview again/,
    )
    assert.equal(sent.length, 0)
    await commitTool2.execute({ planId: plainRes.output.planId }, callCtx)
    assert.equal(sent.length, 1)
    assert.equal((sent[0] as { title: string }).title, "Survives restart")
    await reg2.dispose()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("27 github.api previews match exact request bytes, redact only secret values, and refuse after restart only with a secret", async () => {
  const { mkdtempSync, readFileSync, rmSync, existsSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const { register } = await import("@we-the-rebel-alliance/plugin-contract/register")
  const { canonicalJson } = await import("@we-the-rebel-alliance/plugin-contract/manifest")
  const { manifest, version } = await import("../../src/manifest.ts")

  const dir = mkdtempSync(join(tmpdir(), "gh-27-table-"))
  const journalPath = join(dir, "execution.sqlite")
  const rawBodies: string[] = []
  const fake = createFakeGitHub()
  const recordingFetch: typeof fetch = async (url, init) => {
    rawBodies.push(typeof init?.body === "string" ? init.body : "")
    return fake.fetch(url as string, init ?? {})
  }
  const makeContext = () => {
    const tools: { name?: string; id?: string; execute: (input: unknown, ctx: unknown) => Promise<unknown> }[] = []
    return {
      tools,
      context: {
        app: { version: "2.6.7" },
        options: { access: "all", accounts: { work: {} } },
        location: { directory: dir },
        mcp: { list: async () => ({ data: [{ name: "github-work", status: { status: "connected" } }] }), transform: async () => ({ dispose: async () => undefined }) },
        agent: {
          list: async () => ({ data: [{ name: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }] }),
          get: async () => ({ data: { name: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] } }),
          transform: async () => ({ dispose: async () => undefined }),
        },
        session: { get: async () => ({ data: { id: "ses_27", agent: "build", permission: [] } }) },
        permission: { hook: async () => ({ dispose: async () => undefined }), assert: async () => undefined },
        tool: {
          list: async () => tools,
          transform: async (fn: (editor: unknown) => void) => {
            fn({ namespace: () => undefined, add: (t: (typeof tools)[number]) => tools.push(t), list: () => tools, update: () => undefined })
            return { dispose: async () => undefined }
          },
        },
        rpc: { register: async () => ({ dispose: async () => undefined }), emit: async () => undefined },
        event: { publish: async () => undefined, subscribe: async function* () {} },
        log: () => undefined,
      },
    }
  }

  const v1 = ["val", "table", "1101"].join("-")
  const v2 = ["val", "table", "2202"].join("-")
  const vShort = "ab12"
  const gqlQ = "mutation($input: SetInput!) { setValue(input: $input) { ok } }"
  const cases: readonly { readonly name: string; readonly hasSecret: boolean; readonly input: Record<string, unknown>; readonly hide?: readonly string[] }[] = [
    { name: "issue titled Rotate the token", hasSecret: false, input: { method: "POST", path: "/repos/example/work/issues", body: { title: "Rotate the token" } } },
    { name: "ordinary body with literal [redacted]", hasSecret: false, input: { method: "POST", path: "/repos/example/work/issues", body: { title: "Fix [redacted] output" } } },
    { name: "secret scanning toggle", hasSecret: false, input: { method: "PATCH", path: "/repos/example/work", body: { security_and_analysis: { secret_scanning: { status: "enabled" } } } } },
    { name: "public_key field", hasSecret: false, input: { method: "POST", path: "/repos/example/work/keys", body: { title: "deploy", public_key: "ssh-ed25519 AAAA" } } },
    { name: "token_type field", hasSecret: false, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "meta", token_type: "bearer" } } },
    { name: "secret field null", hasSecret: false, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "clear", ...field("token", null) } } },
    { name: "secret field empty string", hasSecret: false, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "clear", ...field("api_key", "") } } },
    { name: "secret field boolean", hasSecret: false, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "flag", ...field("password", false) } } },
    { name: "plain visibility patch", hasSecret: false, input: { method: "PATCH", path: "/repos/example/work", body: { private: false, name: "renamed" } } },
    { name: "plain GraphQL mutation", hasSecret: false, input: { graphql: { query: gqlQ, variables: { input: { label: "ok" } } } } },
    { name: "actions secret encrypted_value", hasSecret: true, input: { method: "PUT", path: "/repos/example/work/actions/secrets/KEY", body: { encrypted_value: v1, key_id: "123" } }, hide: [v1] },
    { name: "webhook config.secret", hasSecret: true, input: { method: "POST", path: "/repos/example/work/hooks", body: { active: true, config: { url: "https://example.test/h", ...field("secret", v1) } } }, hide: [v1] },
    { name: "client_secret field", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "a", ...field("client_secret", v1) } }, hide: [v1] },
    { name: "webhook_secret field", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "b", ...field("webhook_secret", v1) } }, hide: [v1] },
    { name: "password field", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "c", ...field("password", v1) } }, hide: [v1] },
    { name: "passphrase field", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "d", ...field("passphrase", v1) } }, hide: [v1] },
    { name: "private_key field", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "e", ...field("private_key", v1) } }, hide: [v1] },
    { name: "access_token field", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "f", ...field("access_token", v1) } }, hide: [v1] },
    { name: "authorization field", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "g", ...field("authorization", v1) } }, hide: [v1] },
    { name: "credentials plural field", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "h", ...field("credentials", v1) } }, hide: [v1] },
    { name: "numeric secret value", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "num", ...field("access_token", 12345678901) } }, hide: ["12345678901"] },
    { name: "secret under 8 characters", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "short", ...field("token", vShort) } } },
    { name: "secret inside a list", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "list", items: [{ name: "n1", ...field("api_key", v2) }] } }, hide: [v2] },
    { name: "same value twice in one field", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "twice", note: `first ${v1} second ${v1}`, ...field("secret", v1) } }, hide: [v1] },
    { name: "literal [redacted] in ordinary field beside secret", hasSecret: true, input: { method: "POST", path: "/repos/example/work/dispatches", body: { event_type: "lit", note: "kept [redacted] text", ...field("secret", v1) } }, hide: [v1] },
    { name: "GraphQL variable encrypted_value", hasSecret: true, input: { graphql: { query: gqlQ, variables: { input: { name: "G", encrypted_value: v1 } } } }, hide: [v1] },
    { name: "GraphQL variable token", hasSecret: true, input: { graphql: { query: gqlQ, variables: { input: { name: "T", ...field("token", v2) } } } }, hide: [v2] },
  ]
  assert.equal(cases.length, 27)

  try {
    const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: recordingFetch }) } })
    const callCtx = { sessionID: "ses_27", agent: "build", messageID: "msg_27", id: "call_27", signal: new AbortController().signal, progress: async () => undefined }
    const first = makeContext()
    const reg1 = await register(first.context as never, manifest, handlersFor(runtime), { telemetry: { version }, execution: { path: journalPath } })
    const planTool = first.tools.find((t) => t.name === "plan_api")!
    const commitTool = first.tools.find((t) => t.name === "commit_api")!

    // 1. All 27 preview + commit in same process: exact canonical JSON bytes sent, secret values hidden in preview.
    for (const c of cases) {
      const planned = (await planTool.execute({ account: "work", ...c.input }, callCtx)) as { output: { planId: string; changes: string[] } }
      for (const hidden of c.hide ?? []) {
        assert.equal(JSON.stringify(planned).includes(hidden), false, `${c.name}: leaked in preview`)
      }
      if (c.hasSecret && c.name === "webhook config.secret") {
        assert.match(planned.output.changes[0] ?? "", /POST \/repos\/example\/work\/hooks/)
      }
      await commitTool.execute({ planId: planned.output.planId }, callCtx)
      const got = JSON.parse(rawBodies.pop()!) as unknown
      const expected = "graphql" in c.input ? c.input["graphql"] : c.input["body"]
      assert.equal(canonicalJson(got), canonicalJson(expected), `${c.name}: request bytes differ`)
    }

    // 2. Plan all 27 again, restart, verify only secret plans refuse with PLAN_INVALID / Preview again.
    const pending: { readonly name: string; readonly hasSecret: boolean; readonly planId: string }[] = []
    for (const c of cases) {
      const planned = (await planTool.execute({ account: "work", ...c.input }, callCtx)) as { output: { planId: string } }
      pending.push({ name: c.name, hasSecret: c.hasSecret, planId: planned.output.planId })
    }
    await reg1.dispose()

    for (const suffix of ["", "-wal", "-shm"]) {
      const p = `${journalPath}${suffix}`
      if (existsSync(p)) {
        const bytes = readFileSync(p)
        assert.equal(bytes.includes(Buffer.from(v1)), false, `${p} holds v1`)
        assert.equal(bytes.includes(Buffer.from(v2)), false, `${p} holds v2`)
      }
    }

    const second = makeContext()
    const reg2 = await register(second.context as never, manifest, handlersFor(runtime), { telemetry: { version }, execution: { path: journalPath } })
    const commit2 = second.tools.find((t) => t.name === "commit_api")!
    for (const item of pending) {
      if (item.hasSecret) {
        await assert.rejects(() => commit2.execute({ planId: item.planId }, callCtx), /PLAN_INVALID.*Preview again/, item.name)
      } else {
        await commit2.execute({ planId: item.planId }, callCtx)
      }
    }
    await reg2.dispose()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("token page uses neutral GitHub plugin name and description, and src only mentions /connect for local integrations", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs")
  const { join } = await import("node:path")
  const { signIn } = await import("../../src/provider/sign-in.ts")
  const { GITHUB_COM } = await import("../../src/provider/endpoints.ts")

  let tokenUrl = ""
  const methods = signIn({ scopes: ["repo"], endpoints: GITHUB_COM }, new AbortController().signal)
  methods.attach(
    {
      method: {
        update: (entry: { method: { id: string }; authorize: () => Promise<{ url: string }> }) => {
          if (entry.method.id === "github-token") {
            void entry.authorize().then((auth) => {
              tokenUrl = auth.url
            })
          }
        },
      },
    } as never,
    "github",
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  const parsed = new URL(tokenUrl)
  assert.equal(parsed.searchParams.get("name"), "GitHub plugin")
  assert.equal(parsed.searchParams.get("description"), "Used by the GitHub plugin.")

  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name)
      return statSync(full).isDirectory() ? walk(full) : full.endsWith(".ts") ? [full] : []
    })
  const bad: string[] = []
  for (const file of walk(new URL("../../src", import.meta.url).pathname)) {
    for (const [idx, line] of readFileSync(file, "utf8").split("\n").entries()) {
      if (/Run \/connect|choose github \(or/.test(line) && !line.includes("${service}")) {
        bad.push(`${file}:${idx + 1}: ${line.trim()}`)
      }
    }
  }
  assert.deepEqual(bad, [])
})
