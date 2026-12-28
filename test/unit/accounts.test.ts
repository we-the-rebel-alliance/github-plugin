import assert from "node:assert/strict"
import { test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { loadOptions, registerGithubAccounts } from "../../src/accounts.ts"
import { handlersFor } from "../../src/handlers/index.ts"
import { createProvider } from "../../src/provider/client.ts"
import { manifest } from "../../src/manifest.ts"
import { WORK_ACCESS } from "../support/github-fake.ts"
import { callFor, runtimeFor } from "../support/runtime.ts"

interface FakeIntegration {
  id: string
  name: string
  methods: { id: string; type: string }[]
}

/** A context with the two transforms, an integration per server, and one connection per integration. */
function fakeContext() {
  const integrations = new Map<string, FakeIntegration>()
  const servers = new Map<string, { name: string; integrationID: string; config: Record<string, unknown> }>()
  const connections = new Map<string, unknown>()
  const resolved = new Map<string, unknown>()
  const statuses = new Map<string, unknown>()
  const store = new Map<string, unknown>()
  const removedServers: string[] = []
  const removedIntegrations: string[] = []
  let mcpReloads = 0
  let integrationReloads = 0
  const identities = new Map<string, { id: number; login: string }>([[WORK_ACCESS, { id: 4242001, login: "ana-work" }]])
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    if (!url.endsWith("/user")) return Response.json({ message: "Not Found" }, { status: 404 })
    const authorization = new Headers(init.headers).get("authorization") ?? ""
    const token = authorization.replace(/^Bearer\s+/i, "")
    const identity = identities.get(token)
    if (identity === undefined) return Response.json({ message: "Bad credentials" }, { status: 401 })
    return Response.json(identity, { status: 200, headers: { "content-type": "application/json" } })
  }

  const editor = {
    get(id: string) {
      const found = integrations.get(id)
      return found === undefined ? undefined : { id: found.id, name: found.name }
    },
    update(id: string, update: (integration: FakeIntegration) => void) {
      const held = integrations.get(id) ?? { id, name: id, methods: [] }
      update(held)
      integrations.set(id, held)
    },
    remove(id: string) {
      removedIntegrations.push(id)
      integrations.delete(id)
    },
  }
  const integrationEditor = {
    ...editor,
    method: {
      list(id: string) {
        return integrations.get(id)?.methods ?? []
      },
      update(input: { integrationID: string; method: { id: string; type: string } }) {
        const held = integrations.get(input.integrationID)
        if (held === undefined) throw new Error(`no integration ${input.integrationID}`)
        held.methods = held.methods.filter((method) => method.id !== input.method.id)
        held.methods.push({ id: input.method.id, type: input.method.type })
      },
      remove(id: string, method: { id: string }) {
        const held = integrations.get(id)
        if (held !== undefined) held.methods = held.methods.filter((item) => item.id !== method.id)
      },
    },
  }
  const mcpEditor = {
    set(name: string, config: Record<string, unknown>) {
      servers.set(name, { name, integrationID: name, config })
      if (!integrations.has(name)) integrations.set(name, { id: name, name, methods: [{ id: "host-oauth", type: "oauth" }] })
    },
    remove(name: string) {
      removedServers.push(name)
      servers.delete(name)
      integrations.delete(name)
    },
  }
  const context = {
    options: {},
    storage: {
      get: async (key: string) => structuredClone(store.get(key)),
      set: async (key: string, value: unknown) => {
        store.set(key, structuredClone(value))
      },
    },
    mcp: {
      transform: async (callback: (editor: typeof mcpEditor) => void) => {
        callback(mcpEditor)
        return { dispose: async () => undefined }
      },
      reload: async () => {
        mcpReloads += 1
      },
      list: async () => ({ data: [...servers.values()] }),
    },
    integration: {
      transform: async (callback: (editor: typeof integrationEditor) => void) => {
        callback(integrationEditor)
        return { dispose: async () => undefined }
      },
      reload: async () => {
        integrationReloads += 1
      },
      get: async ({ integrationID }: { integrationID: string }) => ({ data: integrations.get(integrationID) }),
      connection: {
        active: async (id: string) => {
          const held = connections.get(id)
          return held !== undefined && statuses.has(id) ? { ...(held as object), status: statuses.get(id) } : held
        },
        resolve: async (connection: { id: string }) => resolved.get(connection.id),
        status: async ({ integrationID, status }: { integrationID: string; status: unknown }) => {
          if (status === undefined) statuses.delete(integrationID)
          else statuses.set(integrationID, status)
        },
      },
    },
    event: {
      subscribe: () =>
        ({
          async *[Symbol.asyncIterator]() {
            // No event arrives in a test.
          },
        }) as AsyncIterable<never>,
    },
  }
  return {
    context: context as unknown as Plugin.Context,
    integrations,
    servers,
    connections,
    resolved,
    statuses,
    store,
    removedServers,
    removedIntegrations,
    reloads: () => ({ mcp: mcpReloads, integration: integrationReloads }),
    identities,
    fetch,
  }
}

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

test("two aliases get one MCP server each, with an integration of their own", async () => {
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, { manifest, options: loadOptions({ accounts: { work: {}, personal: {} } }), fetch: fake.fetch })
  try {
    assert.deepEqual([...fake.servers.keys()], ["github-work", "github-personal"])
    const config = fake.servers.get("github-work")?.config as { type: string; url: string; headers: Record<string, string> }
    assert.equal(config.type, "remote")
    assert.match(config.url, /^https:\/\//)
    assert.match(config.headers["X-MCP-Toolsets"] ?? "", /repos/)
    assert.equal(config.headers["X-MCP-Readonly"], "false")
    assert.deepEqual(wiring.problems(), [])
    await wait()
    for (const name of ["github-work", "github-personal"]) {
      const methods = fake.integrations.get(name)?.methods.map((method) => method.id).sort()
      assert.deepEqual(methods, ["github-token"], name)
    }
  } finally {
    await wiring.dispose()
  }
})

test("an alias's credential is resolved from its server integration", async () => {
  const fake = fakeContext()
  fake.connections.set("github-work", { id: "github-work", label: "ana-work" })
  fake.resolved.set("github-work", { type: "oauth", access: "fixture-work-access", metadata: { login: "ana-work" } })
  const wiring = await registerGithubAccounts(fake.context, { manifest, options: loadOptions({ accounts: { work: {}, personal: {} } }), fetch: fake.fetch })
  try {
    const credential = await wiring.read("work")
    assert.equal(credential.id, "4242001")
    assert.equal(credential.login, "ana-work")
    assert.equal(credential.token, WORK_ACCESS)
    assert.deepEqual(await wiring.state("work"), { state: "ready", owner: { id: "github:4242001", label: "ana-work" } })
    const state = await wiring.state("personal")
    assert.equal(state.state, "needs_sign_in")
    await assert.rejects(() => wiring.read("personal"), (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN")
  } finally {
    await wiring.dispose()
  }
})

test("the default account is the server github, and the rules option reaches the server header", async () => {
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, { manifest, options: loadOptions({ access: "read-only", lockdown: true }), fetch: fake.fetch })
  try {
    assert.deepEqual([...fake.servers.keys()], ["github"])
    assert.deepEqual(wiring.accounts.map((account) => account.alias), ["default"])
    const config = fake.servers.get("github")?.config as { headers: Record<string, string> }
    assert.equal(config.headers["X-MCP-Readonly"], "true")
    assert.equal(config.headers["X-MCP-Lockdown"], "true")
  } finally {
    await wiring.dispose()
  }
})

test("an Enterprise alias gets an integration of its own, with the same sign-in, and no MCP server", async () => {
  const fake = fakeContext()
  fake.connections.set("github-enterprise", { id: "github-enterprise", label: "ana-work" })
  fake.resolved.set("github-enterprise", { type: "oauth", access: "fixture-work-access", metadata: { login: "ana-work" } })
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ accounts: { work: {}, enterprise: { host: "github.example.com" } } }),
    fetch: fake.fetch,
  })
  try {
    assert.deepEqual([...fake.servers.keys()], ["github-work"])
    const enterpriseCredential = await wiring.read("enterprise")
    assert.equal(enterpriseCredential.id, "4242001")
    assert.equal(enterpriseCredential.login, "ana-work")
    assert.equal(enterpriseCredential.token, WORK_ACCESS)
    assert.equal(enterpriseCredential.host, "github.example.com")
    assert.equal(enterpriseCredential.issuer, "https://github.example.com")
    await wait()
    assert.ok(fake.integrations.has("github-enterprise"))
    assert.deepEqual(await wiring.state("enterprise"), { state: "ready", owner: { id: "github:4242001", label: "ana-work (github.example.com)" } })
    await wait()
    const methods = fake.integrations.get("github-enterprise")?.methods.map((method) => method.id).sort()
    assert.deepEqual(methods, ["github-token"])
  } finally {
    await wiring.dispose()
  }
})

test("a connection the host reports as needing sign-in is NEEDS_SIGN_IN, and a call that succeeds clears it", async () => {
  const fake = fakeContext()
  fake.connections.set("github-work", { id: "github-work", label: "ana-work" })
  fake.resolved.set("github-work", { type: "oauth", access: WORK_ACCESS, metadata: { login: "ana-work" } })
  const wiring = await registerGithubAccounts(fake.context, { manifest, options: loadOptions({ accounts: { work: {} } }), fetch: fake.fetch })
  try {
    await wiring.mark("work", "GitHub rejected the saved sign-in")
    await assert.rejects(() => wiring.read("work"), (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN")
    const state = await wiring.state("work")
    assert.equal(state.state, "needs_sign_in")
    await wiring.clear("work")
    assert.equal((await wiring.read("work")).login, "ana-work")
  } finally {
    await wiring.dispose()
  }
})

test("a connection whose credential is not OAuth is NEEDS_SIGN_IN", async () => {
  const fake = fakeContext()
  fake.connections.set("github-work", { id: "github-work", label: "ana-work" })
  fake.resolved.set("github-work", { type: "key", access: "a key" })
  const wiring = await registerGithubAccounts(fake.context, { manifest, options: loadOptions({ accounts: { work: {} } }), fetch: fake.fetch })
  try {
    await assert.rejects(() => wiring.read("work"), (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN")
  } finally {
    await wiring.dispose()
  }
})

test("per-alias access and toolsets overrides apply to each alias's MCP server headers independently", async () => {
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({
      access: "all",
      toolsets: ["context", "repos"],
      accounts: {
        work: { access: "read-only", toolsets: ["issues", "pull_requests"] },
        personal: {},
      },
    }),
    fetch: fake.fetch,
  })
  try {
    const workServer = fake.servers.get("github-work")?.config as { headers: Record<string, string> }
    const personalServer = fake.servers.get("github-personal")?.config as { headers: Record<string, string> }
    assert.equal(workServer.headers["X-MCP-Readonly"], "true")
    assert.equal(workServer.headers["X-MCP-Toolsets"], "issues,pull_requests")
    assert.equal(personalServer.headers["X-MCP-Readonly"], "false")
    assert.equal(personalServer.headers["X-MCP-Toolsets"], "context,repos")
  } finally {
    await wiring.dispose()
  }
})

test("account identity requires the verified /user numeric id and never falls back to a label or metadata login", async () => {
  const fake = fakeContext()
  fake.connections.set("github-work", { id: "github-work", label: "label-only" })
  fake.resolved.set("github-work", { type: "oauth", access: WORK_ACCESS, metadata: { login: "metadata-login" } })
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ repositories: ["example/work"], accounts: { work: {} } }),
    fetch: fake.fetch,
  })
  try {
    const credential = await wiring.read("work")
    assert.equal(credential.id, "4242001")
    assert.equal(credential.login, "ana-work")
    assert.match(credential.revision ?? "", /4242001\|ana-work\|github\.com\|https:\/\/github\.com/)
    assert.deepEqual(await wiring.state("work"), { state: "ready", owner: { id: "github:4242001", label: "ana-work" } })
  } finally {
    await wiring.dispose()
  }
  const withoutId = fakeContext()
  withoutId.connections.set("github-work", { id: "github-work", label: "ana-work" })
  withoutId.resolved.set("github-work", { type: "oauth", access: WORK_ACCESS, metadata: { login: "ana-work" } })
  const refused = await registerGithubAccounts(withoutId.context, {
    manifest,
    options: loadOptions({ accounts: { work: {} } }),
    fetch: async () => Response.json({ login: "ana-work" }, { status: 200, headers: { "content-type": "application/json" } }),
  })
  try {
    await assert.rejects(
      () => refused.read("work"),
      (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE" && /numeric/.test(error.message),
    )
    assert.equal((await refused.state("work")).state, "error")
  } finally {
    await refused.dispose()
  }
  const revoked = fakeContext()
  revoked.connections.set("github-work", { id: "github-work", label: "ana-work" })
  revoked.resolved.set("github-work", { type: "oauth", access: WORK_ACCESS, metadata: { login: "ana-work" } })
  const signedOut = await registerGithubAccounts(revoked.context, {
    manifest,
    options: loadOptions({ accounts: { work: {} } }),
    fetch: async () => Response.json({ message: "Bad credentials" }, { status: 401 }),
  })
  try {
    await assert.rejects(
      () => signedOut.read("work"),
      (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
    )
  } finally {
    await signedOut.dispose()
  }
})

test("a repository-restricted alias gets its own integration and no pass-through MCP server", async () => {
  const fake = fakeContext()
  fake.connections.set("github-work", { id: "github-work", label: "ana-work" })
  fake.resolved.set("github-work", { type: "oauth", access: WORK_ACCESS, metadata: { login: "Ana-Work" } })
  fake.identities.set(WORK_ACCESS, { id: 4242001, login: "Ana-Work" })
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ repositories: ["example/work"], accounts: { work: {}, personal: { repositories: ["ana/personal"] } } }),
    fetch: fake.fetch,
  })
  try {
    assert.deepEqual([...fake.servers.keys()], [], "a restricted alias has no hosted MCP server whose tools could escape the ceiling")
    const credential = await wiring.read("work")
    assert.equal(credential.login, "Ana-Work")
    assert.equal(credential.id, "4242001")
    assert.match(credential.revision ?? "", /github-work\|\|4242001\|Ana-Work\|github\.com\|https:\/\/github\.com/)
    await wait()
    for (const name of ["github-work", "github-personal"]) {
      const methods = fake.integrations.get(name)?.methods.map((method) => method.id).sort()
      assert.deepEqual(methods, ["github-token"], name)
    }
    assert.deepEqual(await wiring.state("work"), { state: "ready", owner: { id: "github:4242001", label: "Ana-Work" } })
  } finally {
    await wiring.dispose()
  }
})

test("every sign-in sentence names the place and the name of the alias it speaks of", async () => {
  const fake = fakeContext()
  const names = ["work", "restricted", "enterprise"]
  for (const alias of names) {
    fake.connections.set(`github-${alias}`, { id: `github-${alias}`, label: "ana-work" })
    fake.resolved.set(`github-${alias}`, { type: "oauth", access: WORK_ACCESS, metadata: { login: "ana-work" } })
  }
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ accounts: { work: {}, restricted: { repositories: ["example/work"] }, enterprise: { host: "github.example.com" } } }),
    fetch: fake.fetch,
  })
  const step: Record<string, string> = {
    work: "Open /mcps, choose github-work and sign in, or run: opencode mcp auth github-work.",
    restricted: "Run /connect and choose GitHub (restricted) to sign in.",
    enterprise: "Run /connect and choose GitHub (enterprise) to sign in.",
  }
  const provider = createProvider({ deviceSignIn: true, fetch: async () => Response.json({ message: "Bad credentials" }, { status: 401 }) })
  try {
    await wait()
    for (const alias of names) {
      const credential = await wiring.read(alias)
      const says = (error: unknown) => error instanceof SourceError && error.next.startsWith(step[alias]!)
      const answer = await provider.api({ credential, input: { method: "GET", path: "/user" }, root: "/" })
      assert.equal(answer.output.nextStep, `GitHub rejected the saved sign-in. ${step[alias]}`)
      await assert.rejects(() => provider.notifications({ credential, request: {}, web: "https://github.com", now: 0 }), says)
      if (!fake.servers.has(`github-${alias}`)) assert.equal(fake.integrations.get(`github-${alias}`)?.name, `GitHub (${alias})`)
      fake.connections.delete(`github-${alias}`)
      await assert.rejects(() => wiring.read(alias), says)
    }
  } finally {
    await wiring.dispose()
  }
})

test("a hosted server that is still connecting is not ready, and a local integration has none to wait for", async () => {
  const fake = fakeContext()
  for (const alias of ["work", "restricted"]) {
    fake.connections.set(`github-${alias}`, { id: `github-${alias}`, label: "ana-work" })
    fake.resolved.set(`github-${alias}`, { type: "oauth", access: WORK_ACCESS, metadata: { login: "ana-work" } })
  }
  const wiring = await registerGithubAccounts(fake.context, { manifest, options: loadOptions({ accounts: { work: {}, restricted: { repositories: ["example/work"] } } }), fetch: fake.fetch })
  try {
    const server = fake.servers.get("github-work") as { status?: { status: string } }
    server.status = { status: "pending" }
    const state = await wiring.state("work")
    assert.deepEqual([state.state, state.reason], ["error", "the server is still connecting"])
    assert.equal((await wiring.state("restricted")).state, "ready")
    server.status = { status: "connected" }
    assert.equal((await wiring.state("work")).state, "ready")
  } finally {
    await wiring.dispose()
  }
})

test("options.oauth is accepted and validated while hosted MCP server config keeps oauth empty", async () => {
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({
      accounts: { work: {} },
      oauth: {
        clientId: "https://app.example.com/oauth/client.json",
        redirectUri: "https://app.example.com/connected",
      },
    }),
    fetch: fake.fetch,
  })
  try {
    const config = fake.servers.get("github-work")?.config as { oauth?: Record<string, unknown> }
    assert.deepEqual(config.oauth, {})
    assert.equal(Object.hasOwn(config.oauth ?? {}, "client_id"), false)
    assert.equal(Object.hasOwn(config.oauth ?? {}, "redirect_uri"), false)
    assert.equal(Object.hasOwn(config.oauth ?? {}, "client_secret"), false)
    assert.equal(Object.hasOwn(config.oauth ?? {}, "callback_port"), false)
  } finally {
    await wiring.dispose()
  }
})

test("dynamic accounts_add and accounts_remove update live registrations without disturbing sibling accounts", async () => {
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ accounts: { work: {} } }),
    fetch: fake.fetch,
  })
  try {
    const runtime = runtimeFor({ overrides: { accounts: wiring } })
    const handlers = handlersFor(runtime)

    // Add a hosted github.com account with an auto-generated opaque alias.
    const added = (await handlers["accounts_add"]!.run({ label: "Second account", ownerId: "github:4242002" }, callFor("work"))) as {
      alias: string
      name: string
      problems: string[]
    }
    assert.match(added.alias, /^a[0-9a-f]{12}$/)
    assert.equal(added.name, `github-${added.alias}`)
    assert.deepEqual(added.problems, [])
    assert.deepEqual(wiring.accounts.map((a) => a.alias), ["work", added.alias])
    assert.ok(fake.servers.has("github-work"))
    assert.ok(fake.servers.has(`github-${added.alias}`))
    assert.ok(fake.reloads().mcp >= 2)

    // Add a second hosted account using the only permitted dynamic profile field (access).
    const scoped = (await handlers["accounts_add"]!.run(
      { alias: "corp", profile: { access: "read-only" }, label: "Corp Read" },
      callFor("work"),
    )) as { alias: string; name: string }
    assert.equal(scoped.alias, "corp")
    assert.equal(wiring.access?.("corp"), "read-only")
    assert.ok(fake.servers.has("github-corp"))

    // Refuse host, toolsets, repositories, mode, broker, connectorTokenEndpoint, static alias removal and unknown alias removal.
    for (const profile of [
      { host: "github.com" },
      { host: "github.example.com" },
      { host: "127.0.0.1:9999" },
      { toolsets: ["issues"] },
      { repositories: ["example/corp"] },
      { mode: "broker" },
      { broker: { endpoint: "http://127.0.0.1:9999/token" } },
      { connectorTokenEndpoint: "http://127.0.0.1:9999/token" },
    ]) {
      await assert.rejects(
        () => handlers["accounts_add"]!.run({ alias: "badprofile", profile }, callFor("work")),
        (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
        JSON.stringify(profile),
      )
    }
    await assert.rejects(
      () => handlers["accounts_remove"]!.run({ alias: "work" }, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
    )
    await assert.rejects(
      () => handlers["accounts_remove"]!.run({ alias: "missing" }, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "ACCOUNT_UNKNOWN",
    )

    // Remove the dynamic hosted account: sibling `work` and `corp` stay live.
    const removed = (await handlers["accounts_remove"]!.run({ alias: added.alias }, callFor("work"))) as {
      alias: string
      removed: boolean
    }
    assert.equal(removed.alias, added.alias)
    assert.equal(removed.removed, true)
    assert.equal(fake.servers.has(`github-${added.alias}`), false)
    assert.equal(fake.servers.has("github-work"), true, "sibling MCP server stays live")
    assert.ok(fake.servers.has("github-corp"), "sibling dynamic server stays live")
    assert.deepEqual(wiring.accounts.map((a) => a.alias), ["work", "corp"])

    // Remove the second dynamic account: sibling `work` stays live.
    await handlers["accounts_remove"]!.run({ alias: "corp" }, callFor("work"))
    assert.equal(fake.servers.has("github-corp"), false)
    assert.equal(fake.servers.has("github-work"), true)
    assert.deepEqual(wiring.accounts.map((a) => a.alias), ["work"])
    assert.ok(Array.isArray(fake.store.get("accounts.dynamic.v1")))
    assert.equal((fake.store.get("accounts.dynamic.v1") as unknown[]).length, 0)
  } finally {
    await wiring.dispose()
  }
})

test("signing in a third user under an existing alias updates owner.id and refuses old cursors", async () => {
  const fake = fakeContext()
  const thirdAccess = "fixture-third-access"
  const personalAccess = "fixture-personal-access"
  fake.identities.set(personalAccess, { id: 4242002, login: "ana-personal" })
  fake.identities.set(thirdAccess, { id: 9999003, login: "carol-third" })
  fake.connections.set("github-work", { id: "cred-1", label: "ana-work" })
  fake.resolved.set("cred-1", { type: "oauth", access: WORK_ACCESS, metadata: { login: "ana-work" } })
  fake.connections.set("github-personal", { id: "cred-p", label: "ana-personal" })
  fake.resolved.set("cred-p", { type: "oauth", access: personalAccess, metadata: { login: "ana-personal" } })
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ accounts: { work: {}, personal: {} } }),
    fetch: fake.fetch,
  })
  try {
    const provider = createProvider({
      deviceSignIn: true,
      fetch: async (url) => {
        if (url.includes("/search/")) return Response.json({ total_count: 0, incomplete_results: false, items: [] })
        if (url.includes("/notifications")) return Response.json([])
        return Response.json({ message: "Not Found" }, { status: 404 })
      },
    })
    const runtime = runtimeFor({ overrides: { accounts: wiring, provider } })
    const handlers = handlersFor(runtime)
    const beforeState = await wiring.state("work")
    assert.deepEqual(beforeState, { state: "ready", owner: { id: "github:4242001", label: "ana-work" } })

    const firstPage = (await handlers["events_list"]!.run({ since: "2026-11-01T00:00:00.000Z" }, callFor("work"))) as { cursor: string }

    // Cross-account cursor refusal.
    await assert.rejects(
      () => handlers["events_list"]!.run({ cursor: firstPage.cursor }, callFor("personal")),
      (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
    )

    // Third user signs in under the same alias `work`.
    fake.connections.set("github-work", { id: "cred-2", label: "carol-third" })
    fake.resolved.set("cred-2", { type: "oauth", access: thirdAccess, metadata: { login: "carol-third" } })
    const afterState = await wiring.state("work")
    assert.deepEqual(afterState, { state: "ready", owner: { id: "github:9999003", label: "carol-third" } })

    // Old cursor bound to github:4242001 is refused for github:9999003.
    await assert.rejects(
      () => handlers["events_list"]!.run({ cursor: firstPage.cursor }, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
    )
  } finally {
    await wiring.dispose()
  }
})

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

test("attach() re-checks alias activity inside integration.transform so remove() cannot be undone", async () => {
  const fake = fakeContext()
  let emit: (() => void) | undefined
  let gateNextTransform = false
  let deferredDisposed = false
  const entered = deferred()
  const release = deferred()
  const finished = deferred()
  const rawContext = fake.context as unknown as {
    integration: {
      transform: (callback: (editor: never) => void) => Promise<{ dispose(): Promise<void> }>
      reload: () => Promise<void>
    }
    event: { subscribe: () => AsyncIterable<never> }
  }
  const originalTransform = rawContext.integration.transform
  rawContext.integration.transform = async (callback) => {
    if (!gateNextTransform) return originalTransform(callback)
    gateNextTransform = false
    entered.resolve()
    await release.promise
    await originalTransform(callback)
    finished.resolve()
    return {
      dispose: async () => {
        deferredDisposed = true
      },
    }
  }
  rawContext.event.subscribe = () =>
    ({
      async *[Symbol.asyncIterator]() {
        while (true) {
          const tick = deferred()
          emit = () => tick.resolve()
          await tick.promise
          yield { type: "integration.updated" as const }
        }
      },
    }) as AsyncIterable<never>

  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ repositories: ["example/work"], accounts: { work: {} } }),
    fetch: fake.fetch,
  })
  try {
    const added = await wiring.add!({ alias: "corp" })
    assert.equal(added.ok, true)
    assert.ok(fake.integrations.has("github-corp"))

    // Simulate the generic OAuth method reappearing so the next check() re-runs attach() for `corp`.
    gateNextTransform = true
    fake.integrations.get("github-corp")!.methods.push({ id: "host-oauth", type: "oauth" })
    assert.ok(emit !== undefined)
    emit()
    await entered.promise

    // Complete remove("corp") while attach()'s transform callback is still waiting to run.
    const removed = await wiring.remove!({ alias: "corp" })
    assert.equal(removed.ok, true)
    assert.equal(fake.integrations.has("github-corp"), false)

    // Let the deferred attach() callback execute; it must bail out and dispose without re-creating github-corp.
    release.resolve()
    await finished.promise
    await wait()
    assert.equal(fake.integrations.has("github-corp"), false)
    assert.equal(deferredDisposed, true)
    assert.deepEqual(wiring.accounts.map((account) => account.alias), ["work"])
  } finally {
    release.resolve()
    await wiring.dispose()
  }
})

test("per-alias serialization prevents concurrent add() and remove() from orphaning or tearing down a local Enterprise alias", async () => {
  const fake = fakeContext()
  const rawContext = fake.context as unknown as {
    integration: {
      transform: (callback: (editor: never) => void) => Promise<{ dispose(): Promise<void> }>
      reload: () => Promise<void>
    }
  }
  const originalReload = rawContext.integration.reload
  const originalTransform = rawContext.integration.transform
  let gateReload: { entered: ReturnType<typeof deferred>; release: ReturnType<typeof deferred> } | undefined
  let gateTransform: { entered: ReturnType<typeof deferred>; release: ReturnType<typeof deferred> } | undefined

  rawContext.integration.reload = async () => {
    if (gateReload !== undefined) {
      const gate = gateReload
      gateReload = undefined
      gate.entered.resolve()
      await gate.release.promise
    }
    await originalReload()
  }
  rawContext.integration.transform = async (callback) => {
    if (gateTransform !== undefined) {
      const gate = gateTransform
      gateTransform = undefined
      gate.entered.resolve()
      await gate.release.promise
    }
    return originalTransform(callback)
  }

  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ repositories: ["example/work"], accounts: { work: {} } }),
    fetch: fake.fetch,
  })
  try {
    // Case 1: add("corp") is mid-flight when remove("corp") arrives; remove must wait, observe wasLocal=true, and delete github-corp.
    const addReloadGate = { entered: deferred(), release: deferred() }
    gateReload = addReloadGate
    const firstAdd = wiring.add!({ alias: "corp" })
    await addReloadGate.entered.promise
    assert.ok(fake.integrations.has("github-corp"))
    const firstRemove = wiring.remove!({ alias: "corp" })
    await wait(10)
    assert.equal(fake.integrations.has("github-corp"), true, "remove() waits for in-flight add() on the same alias")
    addReloadGate.release.resolve()
    const [firstAdded, firstRemoved] = await Promise.all([firstAdd, firstRemove])
    assert.equal(firstAdded.ok, true)
    assert.equal(firstRemoved.ok, true)
    assert.equal(fake.integrations.has("github-corp"), false, "no orphaned local integration remains")
    assert.deepEqual(wiring.accounts.map((account) => account.alias), ["work"])

    // Case 2: remove("corp") is mid-flight when add("corp") re-adds the same alias; add must wait so the earlier remove cannot tear it down.
    const seed = await wiring.add!({ alias: "corp" })
    assert.equal(seed.ok, true)
    assert.ok(fake.integrations.has("github-corp"))

    const removeTransformGate = { entered: deferred(), release: deferred() }
    gateTransform = removeTransformGate
    const secondRemove = wiring.remove!({ alias: "corp" })
    await removeTransformGate.entered.promise
    const reAdd = wiring.add!({ alias: "corp" })
    await wait(10)
    assert.equal(
      wiring.accounts.some((account) => account.alias === "corp"),
      false,
      "re-add waits until in-flight remove() completes",
    )
    removeTransformGate.release.resolve()
    const [secondRemoved, reAdded] = await Promise.all([secondRemove, reAdd])
    assert.equal(secondRemoved.ok, true)
    assert.equal(reAdded.ok, true)
    assert.deepEqual(wiring.accounts.map((account) => account.alias), ["work", "corp"])
    assert.ok(fake.integrations.has("github-corp"), "re-added local integration stays live")
    assert.deepEqual(
      fake.integrations.get("github-corp")?.methods.map((method) => method.id).sort(),
      ["github-token"],
    )
  } finally {
    await wiring.dispose()
  }
})

test("wiring.add({ profile: null }) returns ACCOUNT_INVALID instead of throwing", async () => {
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ accounts: { work: {} } }),
    fetch: fake.fetch,
  })
  try {
    const nullResult = await wiring.add!({ alias: "badnull", profile: null as unknown as Record<string, unknown> })
    assert.ok(!nullResult.ok)
    assert.equal(nullResult.code, "ACCOUNT_INVALID")

    const arrayResult = await wiring.add!({ alias: "badarr", profile: [] as unknown as Record<string, unknown> })
    assert.ok(!arrayResult.ok)
    assert.equal(arrayResult.code, "ACCOUNT_INVALID")
  } finally {
    await wiring.dispose()
  }
})

test("attach() generation check prevents ABA race when remove() and add() replace an alias mid-transform", async () => {
  const fake = fakeContext()
  let emit: (() => void) | undefined
  let gateNextTransform = false
  let deferredDisposed = false
  let recordAttaches = false
  let onMcpReload: (() => void) | undefined
  const attachedUrls: string[] = []
  let attachCount = 0
  let liveCorpAuthorize: (() => Promise<{ url: string }>) | undefined
  const currentAuthorize = () => liveCorpAuthorize
  const entered = deferred()
  const release = deferred()
  const finished = deferred()
  const rawContext = fake.context as unknown as {
    mcp: { reload: () => Promise<void> }
    integration: {
      transform: (callback: (editor: {
        method: {
          update: (input: { integrationID: string; method: { id: string; type: string }; authorize?: () => Promise<{ url: string }> }) => void
        }
      }) => void) => Promise<{ dispose(): Promise<void> }>
    }
    event: { subscribe: () => AsyncIterable<never> }
  }
  const originalMcpReload = rawContext.mcp.reload
  rawContext.mcp.reload = async () => {
    await originalMcpReload()
    onMcpReload?.()
  }
  const originalTransform = rawContext.integration.transform
  const runObserved = async (
    callback: (editor: {
      method: {
        update: (input: { integrationID: string; method: { id: string; type: string }; authorize?: () => Promise<{ url: string }> }) => void
      }
    }) => void,
  ) => {
    const pending: Promise<void>[] = []
    const handle = await originalTransform((editor) => {
      const originalUpdate = editor.method.update
      const wrappedEditor = {
        ...editor,
        method: {
          ...editor.method,
          update(input: { integrationID: string; method: { id: string; type: string }; authorize?: () => Promise<{ url: string }> }) {
            if (input.integrationID === "github-corp" && input.method.id === "github-token" && input.authorize !== undefined) {
              const authorize = input.authorize
              liveCorpAuthorize = authorize
              if (recordAttaches) {
                attachCount += 1
                pending.push(
                  authorize().then((auth) => {
                    attachedUrls.push(auth.url)
                  }),
                )
              }
            }
            originalUpdate(input)
          },
        },
      }
      callback(wrappedEditor)
    })
    await Promise.all(pending)
    return handle
  }
  rawContext.integration.transform = async (callback) => {
    if (!gateNextTransform) return runObserved(callback)
    gateNextTransform = false
    entered.resolve()
    await release.promise
    await runObserved(callback)
    finished.resolve()
    return {
      dispose: async () => {
        deferredDisposed = true
      },
    }
  }
  rawContext.event.subscribe = () =>
    ({
      async *[Symbol.asyncIterator]() {
        while (true) {
          const tick = deferred()
          emit = () => tick.resolve()
          await tick.promise
          yield { type: "integration.updated" as const }
        }
      },
    }) as AsyncIterable<never>

  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ repositories: ["example/work"], accounts: { work: {} } }),
    fetch: fake.fetch,
  })
  try {
    const added = await wiring.add!({ alias: "corp" })
    assert.equal(added.ok, true)
    assert.ok(fake.integrations.has("github-corp"))
    const initialAuthorize = currentAuthorize()
    assert.ok(initialAuthorize !== undefined)
    assert.match((await initialAuthorize()).url, /^https:\/\/github\.com\//)

    // Suspend check()'s attach() for `corp` (generation 1) inside ctx.integration.transform.
    gateNextTransform = true
    fake.integrations.get("github-corp")!.methods.push({ id: "host-oauth", type: "oauth" })
    assert.ok(emit !== undefined)
    emit()
    await entered.promise

    // Complete remove("corp") while attach() is suspended, then re-add `corp` with read-only access.
    const removed = await wiring.remove!({ alias: "corp" })
    assert.equal(removed.ok, true)
    assert.equal(fake.integrations.has("github-corp"), false)
    liveCorpAuthorize = undefined
    recordAttaches = true

    const reAddReloaded = deferred()
    onMcpReload = () => {
      onMcpReload = undefined
      reAddReloaded.resolve()
    }
    const reAddPromise = wiring.add!({ alias: "corp", profile: { access: "read-only" } })
    await reAddReloaded.promise
    // Let manager.add() resolve, bump generation, and call schedule() (setting again = true).
    await wait(10)

    // Resume the stale generation-1 callback; it must bail out and never attach.
    release.resolve()
    await finished.promise
    const reAdded = await reAddPromise
    assert.equal(reAdded.ok, true)
    assert.equal(deferredDisposed, true)
    assert.equal(attachCount, 1, "only the re-added generation should attach")
    assert.equal(attachedUrls.length, 1)
    assert.equal(wiring.access?.("corp"), "read-only")
    assert.deepEqual(wiring.repositories?.("corp"), ["example/work"])
    assert.deepEqual(wiring.accounts.map((account) => account.alias), ["work", "corp"])
  } finally {
    release.resolve()
    await wiring.dispose()
  }
})

test("wiring.add rejects repositories, toolsets and wider access with ACCOUNT_INVALID", async () => {
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ accounts: { work: { access: "read-only", toolsets: ["issues"], repositories: ["org/only"] } } }),
    fetch: fake.fetch,
  })
  try {
    for (const profile of [
      { repositories: ["org/only"] },
      { repositories: ["owner/.."] },
      { toolsets: ["issues"] },
      { host: "github.example.com" },
      { access: "all" },
    ]) {
      const result = await wiring.add!({ alias: "bad", profile })
      assert.ok(!result.ok, `expected rejection for ${JSON.stringify(profile)}`)
      assert.equal(result.code, "ACCOUNT_INVALID")
    }
  } finally {
    await wiring.dispose()
  }
})

test("added accounts inherit omitted access and toolsets from the first account and refuse wider overrides", async () => {
  const fake = fakeContext()
  // Seed a pre-existing dynamic account whose stored profile omitted access and toolsets.
  fake.store.set("accounts.dynamic.v1", [
    { alias: "stored", profile: {}, addedAt: "2026-12-28T00:00:00.000Z" },
  ])
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({
      access: "all",
      toolsets: ["context", "repos", "issues"],
      accounts: {
        first: { access: "read-only", toolsets: ["issues"] },
      },
    }),
    fetch: fake.fetch,
  })
  try {
    const runtime = runtimeFor({ overrides: { accounts: wiring } })
    const handlers = handlersFor(runtime)

    // Pre-existing dynamic record inherits first account's narrowed rights instead of top-level defaults.
    assert.equal(wiring.access?.("stored"), "read-only")
    const storedServer = fake.servers.get("github-stored")
    assert.ok(storedServer !== undefined)
    const storedHeaders = (storedServer.config as { headers: Record<string, string> }).headers
    assert.equal(storedHeaders["X-MCP-Readonly"], "true")
    assert.equal(storedHeaders["X-MCP-Toolsets"], "issues")

    // Newly added account omitting access and toolsets inherits the first account's effective rights.
    await handlers["accounts_add"]!.run({ alias: "second", profile: {} }, callFor("first"))
    assert.equal(wiring.access?.("second"), "read-only")
    const secondServer = fake.servers.get("github-second")
    assert.ok(secondServer !== undefined)
    const secondHeaders = (secondServer.config as { headers: Record<string, string> }).headers
    assert.equal(secondHeaders["X-MCP-Readonly"], "true")
    assert.equal(secondHeaders["X-MCP-Toolsets"], "issues")
    const records = fake.store.get("accounts.dynamic.v1") as Array<{ alias: string; profile?: Record<string, unknown> }>
    const secondRecord = records.find((entry) => entry.alias === "second")
    assert.deepEqual(secondRecord?.profile, { access: "read-only" })

    // Explicit wider access is refused with INPUT_INVALID; toolsets is rejected because it is not in dynamicProfile.
    for (const wider of [
      { access: "all" },
      { access: "ask-changes" },
      { toolsets: ["issues", "repos"] },
      { toolsets: ["repos"] },
      { toolsets: ["issues"] },
    ]) {
      await assert.rejects(
        () => handlers["accounts_add"]!.run({ alias: "wider", profile: wider }, callFor("first")),
        (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
        JSON.stringify(wider),
      )
    }
  } finally {
    await wiring.dispose()
  }
})

test("added accounts inherit omitted repositories from the first account and wider stored records are rejected", async () => {
  const options = loadOptions({
    access: "all",
    toolsets: ["context", "repos", "issues"],
    accounts: {
      first: { access: "read-only", toolsets: ["issues"], repositories: ["org/only"] },
    },
  })

  // Case 1: A pre-existing dynamic record with wider access or disallowed fields is rejected by v0.8.1 storage checks.
  const corrupt = fakeContext()
  corrupt.store.set("accounts.dynamic.v1", [
    {
      alias: "stored",
      profile: { access: "all", toolsets: ["repos"], repositories: ["org/other"] },
      addedAt: "2026-12-28T00:00:00.000Z",
    },
  ])
  const corruptWiring = await registerGithubAccounts(corrupt.context, { manifest, options, fetch: corrupt.fetch })
  try {
    assert.equal(corrupt.servers.has("github-stored"), false)
    assert.ok(corruptWiring.problems().length > 0, "wider stored record must be reported in problems")
    const corruptHandlers = handlersFor(runtimeFor({ overrides: { accounts: corruptWiring } }))
    await assert.rejects(
      () => corruptHandlers["accounts_add"]!.run({ alias: "second" }, callFor("first")),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
    )
  } finally {
    await corruptWiring.dispose()
  }

  // Case 2: On clean storage, adding an account omitting profile inherits access, toolsets and repositories.
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, { manifest, options, fetch: fake.fetch })
  try {
    const runtime = runtimeFor({ overrides: { accounts: wiring } })
    const handlers = handlersFor(runtime)

    await handlers["accounts_add"]!.run({ alias: "second" }, callFor("first"))
    assert.equal(wiring.access?.("second"), "read-only")
    assert.deepEqual(wiring.repositories?.("second"), ["org/only"])
    assert.equal(fake.servers.has("github-second"), false)
    const records = fake.store.get("accounts.dynamic.v1") as Array<{ alias: string; profile?: Record<string, unknown> }>
    const secondRecord = records.find((entry) => entry.alias === "second")
    assert.deepEqual(secondRecord?.profile, { access: "read-only" })

    // Explicit repositories are refused with INPUT_INVALID because repositories is not in dynamicProfile.
    for (const wider of [{ repositories: ["org/only"] }, { repositories: ["org/other"] }, { repositories: ["org/only", "org/other"] }]) {
      await assert.rejects(
        () => handlers["accounts_add"]!.run({ alias: "wider", profile: wider }, callFor("first")),
        (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
        JSON.stringify(wider),
      )
    }
  } finally {
    await wiring.dispose()
  }
})
