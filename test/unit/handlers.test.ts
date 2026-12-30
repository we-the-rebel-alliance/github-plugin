import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { accountStatuses } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../../src/handlers/index.ts"
import { unguardedOf } from "../../src/handlers/shared.ts"
import { createProvider } from "../../src/provider/client.ts"
import { createFakeGitHub, EXTRA_WORK_ISSUES } from "../support/github-fake.ts"
import { callFor, fakeAccounts, run, runtimeFor, type Sent } from "../support/runtime.ts"

const since = "2026-11-01T00:00:00.000Z"

test("every tool description is one line of at most 300 characters", () => {
  for (const [name, handler] of Object.entries(handlersFor(runtimeFor()))) {
    if (handler === undefined) continue
    assert.ok(handler.description.length > 0 && handler.description.length <= 300, `${name}: ${handler.description.length}`)
    assert.ok(!/[\r\n]/.test(handler.description), name)
  }
})

test("status reports the plugin, the host, both aliases and a ready state", async () => {
  const runtime = runtimeFor()
  const sent: Sent[] = []
  const answer = (await run(runtime, "status", {}, "work", sent)) as Record<string, unknown>
  assert.equal(answer["name"], "github")
  assert.equal(answer["version"], "0.0.14")
  assert.deepEqual(answer["host"], {
    version: "2.6.7",
    range: "2.6.7",
    tested: [],
    note: "OpenCode 2.6.7 is the supported target for github, and has not been recorded as tested yet.",
  })
  assert.equal(answer["state"], "ready")
  assert.deepEqual(answer["unguardedAgents"], [])
  assert.equal(answer["nextStep"], null)
  const accounts = answer["accounts"] as { alias: string; state: string; owner?: { id: string } }[]
  assert.deepEqual(accounts.map((account) => account.alias), ["work", "personal"])
  assert.ok(accounts.every((account) => account.state === "ready"))
  assert.deepEqual(sent.map((item) => item.event), ["account", "account", "status"])
  // The second read changes nothing, so it nudges nothing.
  await run(runtime, "status", {}, "work", sent)
  assert.equal(sent.length, 3)
})

test("status names an alias that needs sign-in, and a missing agent list is unknown, never zero", async () => {
  const runtime = runtimeFor({ missing: ["personal"] })
  const answer = (await run(runtime, "status", {}, "work")) as Record<string, unknown>
  assert.equal(answer["state"], "needs_sign_in")
  assert.equal(answer["nextStep"], "Open /mcps, choose github-personal and sign in, or run: opencode mcp auth github-personal")
  const accounts = answer["accounts"] as { alias: string; state: string; reason?: string }[]
  assert.equal(accounts[1]?.state, "needs_sign_in")
  assert.ok(accounts[1]?.reason !== undefined)
})

test("an alias in error makes the whole status an error, with its redacted reason", async () => {
  const base = fakeAccounts()
  const runtime = runtimeFor({ overrides: { accounts: { ...base, state: async () => ({ state: "error", reason: "the connection failed" }) } } })
  const answer = (await run(runtime, "status", {})) as Record<string, unknown>
  assert.equal(answer["state"], "error")
  assert.match(String(answer["nextStep"]), /connection failed/)
})

test("status turns an unreadable agent list into a problem, never into zero agents", async () => {
  const runtime = runtimeFor()
  const answer = (await run(runtime, "status", {}, "work", [], { ok: false, error: "the agent list could not be read" })) as Record<string, unknown>
  assert.equal(answer["state"], "error")
  assert.match(String(answer["nextStep"]), /agent list could not be read/)
  assert.deepEqual(answer["unguardedAgents"], [])
})

test("an unreadable agent list is a failure value, never zero agents", async () => {
  const failing = { unguardedAgents: async () => ({ ok: false as const, error: "the agent list could not be read" }) } as unknown as Parameters<typeof unguardedOf>[0]
  const read = await unguardedOf(failing)
  assert.equal(read.ok, false)
  if (!read.ok) assert.match(read.error, /the agent list could not be read/)
})

test("probe reads the signed-in owner and emits the account nudge only on a change", async () => {
  const runtime = runtimeFor()
  const sent: Sent[] = []
  const answer = await run(runtime, "probe", { source: "github" }, "work", sent)
  assert.deepEqual(answer, { source: "github", account: "work", owner: { id: "github:4242001", label: "ana-work" }, trust: "untrusted" })
  assert.deepEqual(sent, [])

  const missing = runtimeFor({ missing: ["work"] })
  const nudged: Sent[] = []
  await assert.rejects(() => run(missing, "probe", {}, "work", nudged), (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN")
  assert.deepEqual(nudged, [{ event: "account", data: { account: "work", state: "needs_sign_in" } }])
})

test("events_list answers a page for the alias, and refuses an unknown source", async () => {
  const runtime = runtimeFor()
  const page = (await run(runtime, "events_list", { since }, "work")) as Record<string, unknown>
  assert.equal(page["account"], "work")
  assert.equal(page["source"], "github")
  assert.equal((page["events"] as unknown[]).length, 4)
  assert.equal(page["trust"], "untrusted")
  await assert.rejects(
    () => run(runtime, "events_list", { source: "other" }),
    (error: unknown) => error instanceof SourceError && error.code === "SOURCE_UNKNOWN",
  )
})

test("events_list refuses another alias's cursor", async () => {
  const runtime = runtimeFor()
  const page = (await run(runtime, "events_list", { since }, "work")) as { cursor: string }
  await assert.rejects(
    () => run(runtime, "events_list", { cursor: page.cursor }, "personal"),
    (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
  )
})

test("issues answers a repository's issues and pull requests as one table", async () => {
  const runtime = runtimeFor()
  const answer = (await run(runtime, "issues", { source: "github", owner: "example", repo: "work", state: "all", kind: "both" }, "work")) as Record<string, unknown>
  assert.equal(answer["account"], "work")
  assert.equal(answer["trust"], "untrusted")
  assert.equal(Object.hasOwn(answer, "output"), false)
  assert.equal(Object.hasOwn(answer, "text"), false)
  const data = answer["data"] as { columns: { key: string }[]; rows: Record<string, unknown>[] }
  assert.deepEqual(data.columns.map((column) => column.key), ["kind", "number", "title", "state", "labels", "closed_at", "updated_at", "url"])
  assert.deepEqual(data.rows.map((row) => [row["kind"], row["number"], row["state"]]), [
    ["pull_request", 8, "merged"],
    ["issue", 7, "open"],
  ])
  await assert.rejects(
    () => run(runtime, "issues", { source: "other", owner: "example", repo: "work" }),
    (error: unknown) => error instanceof SourceError && error.code === "SOURCE_UNKNOWN",
  )
})

test("issues holds the state, kind and limit it was given", async () => {
  const fake = createFakeGitHub({ extraWorkIssues: EXTRA_WORK_ISSUES })
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } })
  const answer = (await run(runtime, "issues", { owner: "example", repo: "work", state: "closed", kind: "pull_requests", limit: 1 }, "work")) as Record<string, unknown>
  const data = answer["data"] as { rows: Record<string, unknown>[] }
  assert.deepEqual(data.rows.map((row) => [row["kind"], row["number"], row["state"]]), [["pull_request", 8, "merged"]])
  const variables = fake.graphqlRequests.at(-1)
  assert.equal(variables?.["first"], 1)
  assert.deepEqual(variables?.["issueStates"], ["CLOSED"])
  assert.deepEqual(variables?.["pullRequestStates"], ["CLOSED", "MERGED"])
  assert.equal(variables?.["withIssues"], false)
  assert.equal(variables?.["withPullRequests"], true)
})

test("issues refuses an input that names no repository", async () => {
  const runtime = runtimeFor()
  for (const input of [{}, { owner: "example" }, { owner: "example", repo: "work", state: "merged" }, { owner: "example", repo: "work", limit: 0 }]) {
    await assert.rejects(
      () => run(runtime, "issues", input),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      JSON.stringify(input),
    )
  }
})

test("issues marks an alias whose sign-in GitHub rejects", async () => {
  const fake = createFakeGitHub()
  const marked: string[] = []
  const accounts = { ...fakeAccounts(), mark: async (alias: string) => { marked.push(alias) } }
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }), accounts } })
  fake.revoke("ana-work")
  await assert.rejects(
    () => run(runtime, "issues", { owner: "example", repo: "work" }, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
  assert.deepEqual(marked, ["work"])
})

test("a probe GitHub rejects marks the alias, and a working one clears it", async () => {
  const fake = createFakeGitHub()
  const marked: string[] = []
  const cleared: string[] = []
  const accounts = { ...fakeAccounts(), mark: async (alias: string) => { marked.push(alias) }, clear: async (alias: string) => { cleared.push(alias) } }
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }), accounts } })
  fake.revoke("ana-work")
  await assert.rejects(() => run(runtime, "probe", {}, "work"), (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN")
  assert.deepEqual(marked, ["work"])
  const answer = await run(runtime, "probe", {}, "personal")
  assert.equal((answer as { owner: { id: string } }).owner.id, "github:4242002")
  assert.deepEqual(cleared, ["personal"])
})

test("an api call GitHub answers 401 marks the alias, and a working call clears it", async () => {
  const fake = createFakeGitHub()
  const marked: string[] = []
  const cleared: string[] = []
  const accounts = { ...fakeAccounts(), mark: async (alias: string) => { marked.push(alias) }, clear: async (alias: string) => { cleared.push(alias) } }
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }), accounts } })
  fake.revoke("ana-work")
  const rejectedSent: Sent[] = []
  const rejected = await run(runtime, "api", { method: "GET", path: "/repos/example/work" }, "work", rejectedSent)
  assert.equal((rejected as { status: number }).status, 401)
  assert.deepEqual(rejectedSent, [])
  assert.deepEqual(marked, ["work"])
  await run(runtime, "api", { method: "GET", path: "/repos/example/work" }, "personal")
  assert.deepEqual(cleared, ["personal"])
})

test("api reads emit nothing and a direct api write is refused before any provider call", async () => {
  const fake = createFakeGitHub()
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } })
  const readSent: Sent[] = []
  const read = await run(runtime, "api", { method: "GET", path: "/repos/example/work" }, "work", readSent)
  assert.equal((read as { ok: boolean }).ok, true)
  assert.deepEqual(readSent, [])

  const writeSent: Sent[] = []
  const before = fake.calls.length
  await assert.rejects(
    () => run(runtime, "api", { method: "POST", path: "/repos/example/work/issues", body: { title: "A test issue" } }, "work", writeSent),
    (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID",
  )
  assert.equal(fake.calls.length, before)
  assert.deepEqual(writeSent, [])
})

test("api refuses a broken form before any request", async () => {
  const runtime = runtimeFor()
  for (const input of [
    {},
    { method: "GET", path: "/x", graphql: { query: "query { viewer { login } }" } },
    { method: "POST", path: "/x", download: { path: "f" } },
    { method: "GET", path: "/x", upload: { path: "f", contentType: "application/zip" } },
    { method: "POST", path: "/x", upload: { path: "f", contentType: "application/zip" }, body: {} },
    { method: "POST", path: "/x", paginate: true },
    { method: "POST", path: "/x", download: { path: "f" }, upload: { path: "f", contentType: "application/zip" } },
    { method: "FETCH", path: "/x" },
  ]) {
    await assert.rejects(
      () => run(runtime, "api", input),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      JSON.stringify(input),
    )
  }
})

test("the status answer's aliases are the accountStatuses the manifest declares", async () => {
  const runtime = runtimeFor()
  const answer = (await run(runtime, "status", {})) as { accounts: unknown }
  assert.deepEqual(answer.accounts, accountStatuses(runtime.accounts.accounts, {
    work: { state: "ready", owner: { id: "github:4242001", label: "ana-work" } },
    personal: { state: "ready", owner: { id: "github:4242002", label: "ana-personal" } },
  }))
})

test("the api action previews a write, refuses a read, and commits through the API", async () => {
  const runtime = runtimeFor()
  const handlers = handlersFor(runtime)
  const planHandler = handlers["plan_api"]
  const commitHandler = handlers["commit_api"]
  assert.ok(planHandler !== undefined && commitHandler !== undefined)
  await assert.rejects(
    () => planHandler.run({ method: "GET", path: "/repos/example/work" }, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
  )
  const sent: Sent[] = []
  const plan = (await planHandler.run({ method: "POST", path: "/repos/example/work/issues", body: { title: "A test issue" } }, callFor("work", sent))) as Record<string, unknown>
  assert.equal(plan["method"], "commit_api")
  assert.deepEqual(plan["reaches"], [{ id: "github:example/work", label: "example/work" }])
  assert.ok(Array.isArray(plan["changes"]) && plan["changes"].some((line) => String(line).includes("POST /repos/example/work/issues")))
  const preview = plan["output"] as { action: string; account: string; input: unknown; targets: string[]; permissions: string[] }
  assert.equal(preview.action, "github.api")
  assert.equal(preview.account, "work")
  assert.deepEqual(preview.targets, ["example/work"])
  assert.deepEqual(preview.permissions, ["rest.write"])
  assert.deepEqual(sent, [])
  await assert.rejects(
    () => commitHandler.run({}, { ...callFor("personal"), plan }),
    (error: unknown) => error instanceof SourceError && error.code === "ACCOUNT_MISMATCH",
  )
  const answer = (await commitHandler.run({}, { ...callFor("work", sent), plan })) as { trust: string; output: { status: number } }
  assert.equal(answer.trust, "untrusted")
  assert.equal(answer.output.status, 201)
  assert.deepEqual(sent, [{ event: "changed", data: { capability: "github.activity", account: "work", reason: "write" } }])
})

test("an action commit without its plan is PLAN_INVALID", async () => {
  const runtime = runtimeFor()
  const commit = handlersFor(runtime)["commit_api"]
  assert.ok(commit !== undefined)
  await assert.rejects(
    () => commit.run({}, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID",
  )
})

test("accounts_list and github.revoke keep aliases isolated", async () => {
  const runtime = runtimeFor({ missing: ["personal"] })
  const listed = await run(runtime, "accounts_list", {})
  assert.deepEqual(listed, {
    accounts: [{ account: "work", login: "ana-work", active: true }],
    trust: "untrusted",
  })

  const fullRuntime = runtimeFor()
  const handlers = handlersFor(fullRuntime)
  const sent: Sent[] = []
  const preview = (await handlers["plan_revoke"]!.run({}, callFor("work", sent))) as Record<string, unknown>
  assert.deepEqual(sent, [], "the revoke preview writes no event")
  const committed = await handlers["commit_revoke"]!.run({}, { ...callFor("work", sent), plan: preview })
  assert.deepEqual(committed, { trust: "untrusted", output: { account: "work", revoked: true } })
  assert.deepEqual(sent, [{ event: "account", data: { account: "work", state: "needs_sign_in" } }])
  await assert.rejects(
    () => fullRuntime.accounts.read("work"),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
  assert.equal((await fullRuntime.accounts.read("personal")).login, "ana-personal")
})

test("notifications answers the inbox snapshot for the alias, and refuses a bad input", async () => {
  const runtime = runtimeFor()
  const sent: Sent[] = []
  const answer = (await run(runtime, "notifications", { source: "github" }, "work", sent)) as Record<string, unknown>
  assert.equal(answer["account"], "work")
  assert.equal(answer["trust"], "untrusted")
  const data = answer["data"] as { items: { id: string }[]; label?: string }
  assert.equal(data.label, "GitHub notifications")
  assert.deepEqual(data.items.map((item) => item.id), ["101", "102"])
  // A read nudges nothing.
  assert.deepEqual(sent, [])
  await assert.rejects(
    () => run(runtime, "notifications", { source: "other" }),
    (error: unknown) => error instanceof SourceError && error.code === "SOURCE_UNKNOWN",
  )
})

test("commit_api revalidates method, reviewed output, checked input and write classification before dispatch", async () => {
  const fake = createFakeGitHub()
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } })
  const handlers = handlersFor(runtime)
  const plan = (await handlers["plan_api"]!.run(
    { method: "POST", path: "/repos/example/work/issues", body: { title: "Reviewed" } },
    callFor("work"),
  )) as Record<string, unknown>
  const before = fake.calls.length
  const bad = [
    { ...plan, method: "commit_comment" },
    { ...plan, output: { action: "github.comment", input: { method: "POST", path: "/repos/example/work/issues", body: { title: "Reviewed" } } } },
    { ...plan, output: { action: "github.api", input: { method: "POST", path: "/repos/example/work/issues", body: { title: "Reviewed" }, extra: true } } },
    { ...plan, output: { action: "github.api", input: { method: "GET", path: "/repos/example/work/issues" } } },
    { ...plan, output: { action: "github.api", input: { method: "POST", path: "/repos/example/work/issues/../../other", body: {} } } },
  ]
  for (const [index, tampered] of bad.entries()) {
    await assert.rejects(
      () => handlers["commit_api"]!.run({}, { ...callFor("work"), plan: tampered }),
      (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID",
      String(index),
    )
  }
  assert.equal(fake.calls.length, before)
  const committed = (await handlers["commit_api"]!.run({}, { ...callFor("work"), plan })) as { output: { status: number } }
  assert.equal(committed.output.status, 201)
  assert.equal(fake.calls.length, before + 1)
})

test("a repositories ceiling refuses raw api, GraphQL, whole-account feeds and typed actions before any request", async () => {
  const fake = createFakeGitHub()
  const runtime = runtimeFor({
    options: { accounts: { work: {}, personal: {} }, repositories: ["example/work"] },
    overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) },
  })
  const handlers = handlersFor(runtime)
  for (const [method, input] of [
    ["api", { method: "GET", path: "/repos/example/other/issues" }],
    ["api", { method: "GET", path: "/search/issues", query: { q: "example" } }],
    ["api", { graphql: { query: "query { viewer { login } }" } }],
    ["api", { method: "POST", path: "/repos/example/work/issues", body: { title: "Write" } }],
    ["issues", { owner: "example", repo: "other" }],
    ["events_list", { since }],
    ["notifications", {}],
  ] as const) {
    await assert.rejects(
      () => run(runtime, method, input, "work"),
      (error: unknown) => error instanceof SourceError && (error.code === "PERMISSION_DENIED" || error.code === "PLAN_INVALID"),
      `${method}: ${JSON.stringify(input)}`,
    )
  }
  await assert.rejects(
    () => handlers["plan_comment"]!.run({ owner: "example", repo: "other", number: 7, body: "No" }, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
  await assert.rejects(
    () => handlers["plan_notification_read"]!.run({ threadId: "101" }, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
  await assert.rejects(
    () => run(runtime, "api", { method: "GET", path: "/repos/example/other/issues", scope: { repositories: ["example/other"] } }, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
  await assert.rejects(
    () => run(runtime, "api", { method: "GET", path: "/repos/example/work/issues", scope: { repositories: ["example/other"] } }, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
  assert.deepEqual(fake.calls, [])
  const allowed = (await run(runtime, "api", { method: "GET", path: "/repos/example/work/issues" }, "work")) as { ok: boolean }
  assert.equal(allowed.ok, true)
  const plan = (await handlers["plan_comment"]!.run({ owner: "example", repo: "work", number: 7, body: "Allowed" }, callFor("work"))) as Record<string, unknown>
  await handlers["commit_comment"]!.run({}, { ...callFor("work"), plan })
  assert.ok((fake.calls as readonly string[]).some((call) => call.startsWith("POST /repos/example/work/issues/7/comments")))
})

test("the handler passes consent, grant and account revisions into the cursor fence", async () => {
  const runtime = runtimeFor()
  const handler = handlersFor(runtime)["events_list"]
  assert.ok(handler !== undefined)
  const principal = (rev: number) =>
    ({ actor: { kind: "agent", id: "agt_1" }, grants: [{ grantId: "grn_1", grantRev: rev }] }) as unknown as MethodCall["principal"]
  const first = (await handler.run({ since }, { ...callFor("work"), principal: principal(1) })) as { cursor: string }
  await assert.rejects(
    () => handler.run({ cursor: first.cursor }, { ...callFor("work"), principal: principal(2) }),
    (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
  )
  const base = runtime.accounts
  const switched = runtimeFor({
    overrides: {
      accounts: {
        ...base,
        async read(alias: string) {
          const credential = await base.read(alias)
          return { ...credential, revision: "connection-b|ana-work|github.com" }
        },
      },
    },
  })
  const switchedHandler = handlersFor(switched)["events_list"]
  assert.ok(switchedHandler !== undefined)
  const initial = (await handler.run({ since }, callFor("work"))) as { cursor: string }
  await assert.rejects(
    () => switchedHandler.run({ cursor: initial.cursor }, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
  )
})

test("releases, runs, workflows and repos answer table snapshots, with scope and ceiling checks", async () => {
  const fake = createFakeGitHub()
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } })
  const releases = (await run(runtime, "releases", { owner: "example", repo: "work", limit: 1 }, "work")) as {
    account: string
    trust: string
    data: { columns: { key: string }[]; rows: Record<string, unknown>[] }
  }
  assert.equal(releases.account, "work")
  assert.equal(releases.trust, "untrusted")
  assert.deepEqual(releases.data.columns.map((column) => column.key), ["tag", "name", "draft", "prerelease", "published_at", "author", "url"])
  assert.deepEqual(releases.data.rows.map((row) => [row["tag"], row["draft"]]), [["v1.2.0", false]])

  const workflows = (await run(runtime, "workflows", { owner: "example", repo: "work" }, "work")) as {
    data: { rows: Record<string, unknown>[] }
  }
  assert.deepEqual(workflows.data.rows.map((row) => row["name"]), ["CI", "Release"])

  const runs = (await run(runtime, "runs", { owner: "example", repo: "work" }, "work")) as {
    data: { rows: Record<string, unknown>[] }
  }
  assert.deepEqual(runs.data.rows.map((row) => [row["id"], row["status"]]), [[8001, "completed"], [8002, "in_progress"]])

  const repos = (await run(runtime, "repos", { limit: 2 }, "work")) as { data: { rows: Record<string, unknown>[] } }
  assert.deepEqual(repos.data.rows.map((row) => row["full_name"]), ["example/work", "ana/personal"])

  await assert.rejects(
    () => run(runtime, "releases", { owner: "example", repo: "work", scope: { repositories: ["example/other"] } }, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
  for (const input of [{}, { owner: "example" }, { owner: "example", repo: "work", limit: 101 }, { owner: "example", repo: "work", scope: {} }]) {
    await assert.rejects(
      () => run(runtime, "runs", input, "work"),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      JSON.stringify(input),
    )
  }
  await assert.rejects(
    () => run(runtime, "repos", { scope: { repositories: ["example/work"] } }, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
  )

  const ceilingFake = createFakeGitHub()
  const ceilingRuntime = runtimeFor({
    options: { accounts: { work: {} }, repositories: ["example/work"] },
    overrides: { provider: createProvider({ deviceSignIn: true, fetch: ceilingFake.fetch }) },
  })
  await assert.rejects(
    () => run(ceilingRuntime, "repos", {}, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
  const allowed = (await run(ceilingRuntime, "releases", { owner: "example", repo: "work" }, "work")) as { data: { rows: unknown[] } }
  assert.ok(allowed.data.rows.length > 0)
})
