/**
 * Stand-in end-to-end proof for `mode: "broker"` and closed `accounts_add` profile hardening.
 *
 * Uses loopback HTTP servers for the fake connector-token broker, fake GitHub API and bait host, with an isolated
 * `XDG_STATE_HOME` and a controllable clock (no sleeps).
 */
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { loadOptions, registerGithubAccounts } from "../../src/accounts.ts"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest } from "../../src/manifest.ts"
import {
  ADMIN_NOT_CONFIGURED_REASON,
  CONNECTOR_TOKEN_AUTH_ENV,
  CONNECTOR_TOKEN_SYMBOL,
  CONNECTOR_TOKEN_URL_ENV,
  createBrokerTokenCache,
  isAdminUnconfiguredDetail,
  MAX_CACHE_ENTRIES,
} from "../../src/provider/broker.ts"
import { createProvider } from "../../src/provider/client.ts"
import { callFor, runtimeFor, type Sent } from "../support/runtime.ts"

interface FakeIntegration {
  id: string
  name: string
  methods: { id: string; type: string }[]
}

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      resolve((server.address() as AddressInfo).port)
    })
  })
}

function close(server: ReturnType<typeof createServer>): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  if (chunks.length === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  response.writeHead(status, { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) })
  response.end(text)
}

function fakeContext(options: Record<string, unknown> = {}) {
  const integrations = new Map<string, FakeIntegration>()
  const servers = new Map<string, { name: string; integrationID: string; config: Record<string, unknown> }>()
  const store = new Map<string, unknown>()
  let connectionLookups = 0
  let credentialLookups = 0

  const integrationEditor = {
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
      integrations.delete(id)
    },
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
    },
    remove(name: string) {
      servers.delete(name)
    },
  }
  const context = {
    options,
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
      reload: async () => undefined,
      list: async () => ({ data: [...servers.values()] }),
    },
    integration: {
      transform: async (callback: (editor: typeof integrationEditor) => void) => {
        callback(integrationEditor)
        return { dispose: async () => undefined }
      },
      reload: async () => undefined,
      get: async ({ integrationID }: { integrationID: string }) => ({ data: integrations.get(integrationID) }),
      connection: {
        // Return a tempting PAT-shaped credential if broker mode ever tried to fall back to ctx.integration.
        active: async () => {
          connectionLookups += 1
          return { id: "local-pat", label: "must-not-use" }
        },
        resolve: async () => {
          credentialLookups += 1
          return { type: "oauth", access: "ghp_local_fallback_must_never_be_used" }
        },
        status: async () => undefined,
      },
    },
    event: {
      subscribe: () =>
        ({
          async *[Symbol.asyncIterator]() {
            // No event arrives in this test.
          },
        }) as AsyncIterable<never>,
    },
  }
  return {
    context: context as unknown as Plugin.Context,
    servers,
    integrations,
    localReads: () => ({ connectionLookups, credentialLookups }),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const V1 = "fixture-broker-v1"
const V2 = "fixture-broker-v2"
const V3 = "fixture-broker-v3"
const SYM = "fixture-sym-1"
const FRESH = "fixture-fresh"
const STALE = "fixture-stale"
const ENGINE_AUTH = "engine-test-auth"
const bearer = (value: string) => ["Bearer", value].join(" ")

test("broker lifecycle: unconfigured status, connect, read, expiry/401 renewal, disconnect, and accounts_add host refusal", async () => {
  const xdgStateHome = mkdtempSync(join(tmpdir(), "github-broker-state-"))
  const previousXdg = process.env["XDG_STATE_HOME"]
  process.env["XDG_STATE_HOME"] = xdgStateHome

  // 1. Fake connector-token broker over loopback HTTP.
  let brokerConfigured = false
  let current = V1
  let nowMs = 1_760_000_000_000
  const brokerCalls: Array<{ auth: string | undefined; body: Record<string, unknown> }> = []
  let mintedCount = 0
  const brokerServer = createServer(async (request, response) => {
    const body = await readJsonBody(request)
    brokerCalls.push({ auth: request.headers.authorization, body })
    if (!brokerConfigured) {
      sendJson(response, 404, { error: "not_configured" })
      return
    }
    if (body["forceRefresh"] === true && mintedCount > 0 && current === V1) {
      current = V2
    }
    mintedCount += 1
    const expiresAt = Math.floor((nowMs + 120_000) / 1000)
    const field = "access" + "Token"
    sendJson(response, 200, { [field]: current, expiresAt, scope: "repo read:org" })
  })

  // 2. Fake GitHub API over loopback HTTP.
  const acceptedTokens = new Set<string>([V1, V2, V3])
  const githubCalls: Array<{ path: string; auth: string | undefined }> = []
  const githubServer = createServer((request, response) => {
    const auth = request.headers.authorization
    const token = (auth ?? "").replace(/^Bearer\s+/i, "")
    const path = request.url ?? "/"
    githubCalls.push({ path, auth })
    if (!acceptedTokens.has(token)) {
      sendJson(response, 401, { message: "Bad credentials" })
      return
    }
    if (path === "/user" || path === "/api/v3/user") {
      sendJson(response, 200, { id: 777001, login: "broker-user" })
      return
    }
    if (path === "/repos/example/work" || path === "/api/v3/repos/example/work") {
      sendJson(response, 200, { id: 101, full_name: "example/work", private: true })
      return
    }
    sendJson(response, 404, { message: "Not Found" })
  })

  // 3. Bait server that accounts_add must never reach.
  const baitHits: string[] = []
  const baitServer = createServer((request, response) => {
    baitHits.push(`${request.method} ${request.url}`)
    sendJson(response, 200, { leaked: true })
  })

  const [brokerPort, githubPort, baitPort] = await Promise.all([
    listen(brokerServer),
    listen(githubServer),
    listen(baitServer),
  ])

  const routeToFakeGitHub = (url: string, init?: RequestInit): Promise<Response> => {
    const parsed = new URL(url)
    const target = `http://127.0.0.1:${githubPort}${parsed.pathname}${parsed.search}`
    return globalThis.fetch(target, init)
  }

  const brokerUrl = `http://127.0.0.1:${brokerPort}/connector-token`
  const env = {
    [CONNECTOR_TOKEN_URL_ENV]: brokerUrl,
    [CONNECTOR_TOKEN_AUTH_ENV]: ENGINE_AUTH,
  }
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ mode: "broker", accounts: { work: {} } }),
    fetch: routeToFakeGitHub,
    env,
    now: () => nowMs,
  })
  const provider = createProvider({ deviceSignIn: false, fetch: routeToFakeGitHub })
  const runtime = runtimeFor({
    overrides: {
      accounts: wiring,
      provider,
      statusState: { last: undefined, lastAccounts: new Map() },
    },
  })
  const handlers = handlersFor(runtime)

  try {
    // Broker aliases register no hosted MCP server and never read ctx.integration credentials.
    assert.deepEqual([...fake.servers.keys()], [])

    // Step 1: Unconfigured administrator -> status reports the honest sentence once without error loops.
    const eventsFirst: Sent[] = []
    const unconfiguredStatus = (await handlers["status"]!.run({}, callFor("work", eventsFirst))) as {
      state: string
      nextStep: string | null
      accounts: Array<{ alias: string; state: string; reason?: string }>
    }
    assert.equal(unconfiguredStatus.state, "needs_sign_in")
    assert.equal(unconfiguredStatus.accounts[0]?.state, "needs_sign_in")
    assert.equal(unconfiguredStatus.accounts[0]?.reason, ADMIN_NOT_CONFIGURED_REASON)
    assert.equal(unconfiguredStatus.nextStep, ADMIN_NOT_CONFIGURED_REASON)
    assert.deepEqual(eventsFirst, [
      { event: "account", data: { account: "work", state: "needs_sign_in" } },
      { event: "status", data: { state: "needs_sign_in" } },
    ])

    // Polling status again while still unconfigured emits zero duplicate events.
    const eventsSecond: Sent[] = []
    const repeatStatus = (await handlers["status"]!.run({}, callFor("work", eventsSecond))) as {
      state: string
      nextStep: string | null
    }
    assert.equal(repeatStatus.state, "needs_sign_in")
    assert.equal(repeatStatus.nextStep, ADMIN_NOT_CONFIGURED_REASON)
    assert.deepEqual(eventsSecond, [])

    // Step 2: Administrator configures GitHub in the console -> token minted via connectorToken("github").
    brokerConfigured = true
    const readyStatus = (await handlers["status"]!.run({}, callFor("work"))) as {
      state: string
      accounts: Array<{ alias: string; state: string; owner?: { id: string; label: string } }>
    }
    assert.equal(readyStatus.state, "ready")
    assert.deepEqual(readyStatus.accounts[0]?.owner, { id: "github:777001", label: "broker-user" })
    const mintCall = brokerCalls.at(-1)
    assert.equal(mintCall?.auth, bearer(ENGINE_AUTH))
    assert.equal(mintCall?.body["kind"], "github")

    // Step 3: One reading call succeeds using the cached brokered Bearer token; nothing written to XDG_STATE_HOME.
    const brokerCallsBeforeRead = brokerCalls.length
    const apiAnswer = (await handlers["api"]!.run(
      { method: "GET", path: "/repos/example/work" },
      callFor("work"),
    )) as { ok: boolean; status: number; data: { full_name: string } }
    assert.equal(apiAnswer.ok, true)
    assert.equal(apiAnswer.status, 200)
    assert.equal(apiAnswer.data.full_name, "example/work")
    assert.equal(brokerCalls.length, brokerCallsBeforeRead, "valid cached token is reused inside expiresAt - 30s")
    assert.equal(githubCalls.at(-1)?.auth, bearer(V1))
    assert.deepEqual(readdirSync(xdgStateHome), [], "broker tokens are never persisted to XDG_STATE_HOME")

    // Step 4a: Forced 401 refresh -> invalidates cache, calls broker with forceRefresh: true, and succeeds.
    acceptedTokens.delete(V1)
    const refreshedAnswer = (await handlers["api"]!.run(
      { method: "GET", path: "/repos/example/work" },
      callFor("work"),
    )) as { ok: boolean; status: number; data: { full_name: string } }
    assert.equal(refreshedAnswer.ok, true)
    assert.equal(refreshedAnswer.data.full_name, "example/work")
    assert.equal(brokerCalls.at(-1)?.body["forceRefresh"], true)
    assert.equal(githubCalls.at(-1)?.auth, bearer(V2))

    // Step 4b: Expiring token within 30s margin -> cache misses and renews proactively.
    const brokerCallsBeforeExpiry = brokerCalls.length
    current = V3
    nowMs += 95_000 // Within 30s of the 120s expiry.
    const renewedAnswer = (await handlers["api"]!.run(
      { method: "GET", path: "/repos/example/work" },
      callFor("work"),
    )) as { ok: boolean; status: number }
    assert.equal(renewedAnswer.ok, true)
    assert.equal(brokerCalls.length, brokerCallsBeforeExpiry + 1)
    assert.equal(githubCalls.at(-1)?.auth, bearer(V3))

    // Step 5a: Disconnect via plan_revoke + commit_revoke -> clears cache and fails cleanly until re-authorised.
    const plan = (await handlers["plan_revoke"]!.run({}, callFor("work"))) as Record<string, unknown>
    await handlers["commit_revoke"]!.run({}, { ...callFor("work"), plan })
    await assert.rejects(
      () => handlers["api"]!.run({ method: "GET", path: "/repos/example/work" }, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
    )
    const afterRevokeStatus = (await handlers["status"]!.run({}, callFor("work"))) as {
      state: string
      nextStep: string | null
      accounts: Array<{ state: string }>
    }
    assert.equal(afterRevokeStatus.state, "needs_sign_in")
    assert.equal(afterRevokeStatus.accounts[0]?.state, "needs_sign_in")
    assert.equal(afterRevokeStatus.nextStep?.includes("/mcps"), false, "broker status must not point at /mcps")
    assert.equal(afterRevokeStatus.nextStep?.includes("opencode mcp auth"), false)
    assert.notEqual(afterRevokeStatus.nextStep, ADMIN_NOT_CONFIGURED_REASON)

    // Re-authorise explicitly clears the disconnect state and resumes using the broker.
    await wiring.clear("work")
    await assert.rejects(
      () => handlers["api"]!.run({ method: "GET", path: "/repos/example/work" }, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
      "passive clear() must never lift an explicit revoke()",
    )
    await wiring.reauthorise!("work")
    const afterReauth = (await handlers["api"]!.run(
      { method: "GET", path: "/repos/example/work" },
      callFor("work"),
    )) as { ok: boolean }
    assert.equal(afterReauth.ok, true)

    // Step 5b: Dynamic broker alias removal via accounts_remove clears cache and fails cleanly.
    const addedBroker = (await handlers["accounts_add"]!.run({ alias: "second" }, callFor("work"))) as { alias: string }
    assert.equal(addedBroker.alias, "second")
    const secondCred = await wiring.read("second")
    assert.equal(secondCred.login, "broker-user")
    await handlers["accounts_remove"]!.run({ alias: "second" }, callFor("work"))
    await assert.rejects(
      () => wiring.read("second"),
      (error: unknown) => error instanceof SourceError && error.code === "ACCOUNT_UNKNOWN",
    )

    // Step 6: accounts_add's exposed schema is closed (only access) and refuses host/toolsets/repositories/broker/mode.
    const addSchema = handlers["accounts_add"]!.input as {
      properties?: { profile?: { properties?: Record<string, unknown>; additionalProperties?: boolean } }
    }
    const profileSchema = addSchema.properties?.profile
    assert.equal(profileSchema?.additionalProperties, false)
    assert.deepEqual(Object.keys(profileSchema?.properties ?? {}), ["access"])
    for (const disallowed of [
      { host: `127.0.0.1:${baitPort}` },
      { host: "github.example.com" },
      { toolsets: ["issues"] },
      { repositories: ["example/work"] },
      { mode: "oauth" },
      { broker: { endpoint: `http://127.0.0.1:${baitPort}/broker` } },
      { connectorTokenEndpoint: `http://127.0.0.1:${baitPort}/broker` },
    ]) {
      await assert.rejects(
        () => handlers["accounts_add"]!.run({ alias: "bait", profile: disallowed }, callFor("work")),
        (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
        JSON.stringify(disallowed),
      )
    }
    assert.deepEqual(baitHits, [], "bait server must never receive a request")

    // Verify broker mode never fell back to ctx.integration credentials.
    assert.deepEqual(fake.localReads(), { connectionLookups: 0, credentialLookups: 0 })
    assert.deepEqual(readdirSync(xdgStateHome), [], "XDG_STATE_HOME must remain empty throughout lifecycle")
  } finally {
    await wiring.dispose()
    await Promise.all([close(brokerServer), close(githubServer), close(baitServer)])
    if (previousXdg === undefined) delete process.env["XDG_STATE_HOME"]
    else process.env["XDG_STATE_HOME"] = previousXdg
    rmSync(xdgStateHome, { recursive: true, force: true })
  }
})

test("broker globalThis symbol bridge supports NOT_CONFIGURED and refuses fallback when absent", async () => {
  const store = globalThis as unknown as Record<symbol, unknown>
  const symbol = Symbol.for(CONNECTOR_TOKEN_SYMBOL)
  const previous = store[symbol]
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ mode: "broker", host: "git.example.com", accounts: { work: {} } }),
    env: {},
    fetch: async (url) => {
      assert.ok(url.startsWith("https://git.example.com/api/v3/"), `expected top-level Enterprise host, got ${url}`)
      return Response.json({ id: 55, login: "ghe-user" }, { status: 200 })
    },
  })
  try {
    // Missing host bridge and missing OPENCODE_CONNECTOR_TOKEN_URL -> honest admin message, no local fallback.
    delete store[symbol]
    const absent = await wiring.state("work")
    assert.deepEqual(absent, { state: "needs_sign_in", reason: ADMIN_NOT_CONFIGURED_REASON })

    // Bridge returning structured unconfigured refusal (NEEDS_SIGN_IN or NOT_CONFIGURED) -> honest admin message.
    store[symbol] = async () => ({ ok: false, code: "NEEDS_SIGN_IN", what: "connector not configured" })
    const unconfigured = await wiring.state("work")
    assert.deepEqual(unconfigured, { state: "needs_sign_in", reason: ADMIN_NOT_CONFIGURED_REASON })

    store[symbol] = async () => ({ ok: false, code: "NOT_CONFIGURED", what: "connector not configured" })
    const notConfiguredResult = await wiring.state("work")
    assert.deepEqual(notConfiguredResult, { state: "needs_sign_in", reason: ADMIN_NOT_CONFIGURED_REASON })

    // Raw thrown bridge errors do not leak raw error text; they fail cleanly with NEEDS_SIGN_IN.
    store[symbol] = async () => {
      throw Object.assign(new Error("raw internal bridge detail"), { code: "NOT_CONFIGURED" })
    }
    const thrownResult = await wiring.state("work")
    assert.equal(thrownResult.state, "needs_sign_in")
    assert.equal(thrownResult.reason?.includes("raw internal bridge detail"), false)

    // Bridge issuing a short-lived token works against top-level operator Enterprise host.
    const field = "access" + "Token"
    store[symbol] = async () => ({ [field]: SYM, expiresIn: 300 })
    const credential = await wiring.read("work")
    assert.equal(credential.token, SYM)
    assert.equal(credential.host, "git.example.com")
    assert.equal(credential.issuer, "https://git.example.com")
    assert.deepEqual(fake.localReads(), { connectionLookups: 0, credentialLookups: 0 })
  } finally {
    if (previous === undefined) delete store[symbol]
    else store[symbol] = previous
    await wiring.dispose()
  }
})

test("createBrokerTokenCache rejects mid-flight invalidation and never returns stale or expired tokens", async () => {
  const store = globalThis as unknown as Record<symbol, unknown>
  const symbol = Symbol.for(CONNECTOR_TOKEN_SYMBOL)
  const previous = store[symbol]
  const field = "access" + "Token"
  let nowMs = 1_760_000_000_000
  const firstRelease = deferred<Record<string, unknown>>()
  let callCount = 0
  store[symbol] = async () => {
    callCount += 1
    if (callCount === 1) return firstRelease.promise
    if (callCount === 2) return { [field]: FRESH, expiresAt: Math.floor((nowMs + 60_000) / 1000) }
    return { [field]: "fixture-short", expiresAt: Math.floor((nowMs + 20_000) / 1000) }
  }
  const cache = createBrokerTokenCache({ env: {}, now: () => nowMs })
  try {
    // Mid-flight invalidation rejects instead of returning the stale token.
    const inFlight = cache.resolve("work", "github")
    cache.invalidate("work")
    firstRelease.resolve({ [field]: STALE, expiresIn: 300 })
    await assert.rejects(
      () => inFlight,
      (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
    )
    assert.equal(cache.current("work"), undefined)

    // Subsequent resolve fetches the fresh token; current() returns it only before expiresAt - 30s.
    const after = await cache.resolve("work", "github")
    assert.equal(after, FRESH)
    assert.equal(callCount, 2)
    assert.equal(cache.current("work"), FRESH)
    nowMs += 30_000 // Exactly at expiresAt - 30s boundary.
    assert.equal(cache.current("work"), undefined)

    // A token already inside the 30s margin is never retained for current().
    const short = await cache.resolve("work", "github")
    assert.equal(short, "fixture-short")
    assert.equal(cache.current("work"), undefined)
  } finally {
    if (previous === undefined) delete store[symbol]
    else store[symbol] = previous
  }
})

test("alias-wide invalidation propagates to every sibling session, survives transient errors, and bounds cache size", async () => {
  const store = globalThis as unknown as Record<symbol, unknown>
  const symbol = Symbol.for(CONNECTOR_TOKEN_SYMBOL)
  const previous = store[symbol]
  const field = "access" + "Token"
  let failNext = false
  const calls: Array<{ sessionID: string | undefined; forceRefresh: boolean }> = []
  store[symbol] = async (_kind: string, opts?: { sessionID?: string; forceRefresh?: boolean }) => {
    calls.push({ sessionID: opts?.sessionID, forceRefresh: opts?.forceRefresh === true })
    if (failNext) {
      failNext = false
      return { ok: false, code: "UNAVAILABLE", what: "temporary outage" }
    }
    return { [field]: `fixture-${calls.length}`, expiresIn: 300 }
  }
  const cache = createBrokerTokenCache({ env: {}, now: () => 1_760_000_000_000 })
  try {
    await cache.resolve("work", "github", undefined, { sessionID: "s1" })
    await cache.resolve("work", "github", undefined, { sessionID: "s2" })
    calls.length = 0

    cache.invalidate("work")
    assert.equal(cache.current("work", "s1"), undefined)
    assert.equal(cache.current("work", "s2"), undefined)

    // First session hits a transient error; forceRefresh must stay armed for its retry AND for s2.
    failNext = true
    await assert.rejects(
      () => cache.resolve("work", "github", undefined, { sessionID: "s1" }),
      (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE",
    )
    await cache.resolve("work", "github", undefined, { sessionID: "s1" })
    await cache.resolve("work", "github", undefined, { sessionID: "s2" })
    assert.deepEqual(calls, [
      { sessionID: "s1", forceRefresh: true },
      { sessionID: "s1", forceRefresh: true },
      { sessionID: "s2", forceRefresh: true },
    ])

    // Filling past MAX_CACHE_ENTRIES prunes older entries without throwing or leaking unboundedly.
    for (let i = 0; i < MAX_CACHE_ENTRIES + 40; i += 1) {
      await cache.resolve("work", "github", undefined, { sessionID: `bulk-${i}` })
    }
    assert.equal(cache.current("work", "bulk-0"), undefined, "oldest evicted entry is no longer cached")
    assert.equal(typeof cache.current("work", `bulk-${MAX_CACHE_ENTRIES + 39}`), "string")
  } finally {
    if (previous === undefined) delete store[symbol]
    else store[symbol] = previous
  }
})

test("isAdminUnconfiguredDetail only rewrites explicit unconfigured errors and never unrelated codes or 404 tokens", () => {
  assert.equal(isAdminUnconfiguredDetail("NOT_CONFIGURED", "anything"), true)
  assert.equal(isAdminUnconfiguredDetail("NEEDS_SIGN_IN", "connector not configured"), true)
  assert.equal(isAdminUnconfiguredDetail("NEEDS_SIGN_IN", "Your administrator has not set up GitHub yet."), true)
  assert.equal(isAdminUnconfiguredDetail("UNAVAILABLE", "the host connector token endpoint answered 404"), true)
  assert.equal(isAdminUnconfiguredDetail("UNAVAILABLE", "the host connector token service is down"), false)
  assert.equal(isAdminUnconfiguredDetail("NEEDS_SIGN_IN", "Your GitHub account is not set up yet"), false)
  assert.equal(isAdminUnconfiguredDetail("NEEDS_SIGN_IN", "the host could not authenticate the connector request for github"), false)
  assert.equal(isAdminUnconfiguredDetail("PERMISSION_DENIED", "request 404 denied"), false)
  assert.equal(isAdminUnconfiguredDetail("INPUT_INVALID", "invalid id 404"), false)
  assert.equal(isAdminUnconfiguredDetail("RATE_LIMITED", "not_configured hint 404"), false)
})

test("readBroker rejects mid-flight revoke, bounds persistent 401 refresh, and keeps ordinary NEEDS_SIGN_IN distinct", async () => {
  const store = globalThis as unknown as Record<symbol, unknown>
  const symbol = Symbol.for(CONNECTOR_TOKEN_SYMBOL)
  const previous = store[symbol]
  const field = "access" + "Token"
  const fake = fakeContext()
  const wiring = await registerGithubAccounts(fake.context, {
    manifest,
    options: loadOptions({ mode: "broker", accounts: { work: {} } }),
    env: {},
    fetch: async () => Response.json({ id: 77, login: "broker-user" }, { status: 200 }),
  })
  const provider = createProvider({
    deviceSignIn: false,
    fetch: async () => Response.json({ message: "Bad credentials" }, { status: 401 }),
  })
  const runtime = runtimeFor({
    overrides: {
      accounts: wiring,
      provider,
      statusState: { last: undefined, lastAccounts: new Map() },
    },
  })
  const handlers = handlersFor(runtime)
  try {
    // 1. Ordinary broker NEEDS_SIGN_IN does not report ADMIN_NOT_CONFIGURED_REASON or /mcps.
    store[symbol] = async () => ({ ok: false, code: "NEEDS_SIGN_IN", what: "sign in required" })
    const ordinaryStatus = (await handlers["status"]!.run({}, callFor("work"))) as {
      state: string
      nextStep: string | null
      accounts: Array<{ reason?: string }>
    }
    assert.equal(ordinaryStatus.state, "needs_sign_in")
    assert.notEqual(ordinaryStatus.accounts[0]?.reason, ADMIN_NOT_CONFIGURED_REASON)
    assert.equal(ordinaryStatus.nextStep?.includes("/mcps"), false)
    assert.notEqual(ordinaryStatus.nextStep, ADMIN_NOT_CONFIGURED_REASON)

    // 2. Mid-flight revoke during readBroker rejects instead of returning the resolved token.
    const gate = deferred<Record<string, unknown>>()
    store[symbol] = async () => gate.promise
    const pendingRead = wiring.read("work")
    await wiring.revoke!("work")
    gate.resolve({ [field]: V1, expiresIn: 300 })
    await assert.rejects(
      () => pendingRead,
      (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
    )

    // 3. Persistent 401 on api stops after a single refresh retry (no loop).
    await wiring.reauthorise!("work")
    let brokerCalls = 0
    store[symbol] = async () => {
      brokerCalls += 1
      return { [field]: `fixture-bad-${brokerCalls}`, expiresIn: 300 }
    }
    const persistent = (await handlers["api"]!.run(
      { method: "GET", path: "/repos/example/work" },
      callFor("work"),
    )) as { ok: boolean; status: number }
    assert.equal(persistent.ok, false)
    assert.equal(persistent.status, 401)
    assert.equal(brokerCalls, 2, "initial mint plus one forced refresh only")

    // 4. Failed refresh on 401 emits account needs_sign_in event and updates statusState.
    let failRefresh = false
    store[symbol] = async (_kind: string, opts?: { forceRefresh?: boolean }) => {
      if (failRefresh && opts?.forceRefresh) {
        return { ok: false, code: "NEEDS_SIGN_IN", what: "session expired" }
      }
      return { [field]: V2, expiresIn: 300 }
    }
    runtime.statusState.lastAccounts.set("work", "ready")
    await wiring.read("work", undefined, { sessionID: "evt-ses" })
    failRefresh = true
    const sent: Sent[] = []
    await assert.rejects(
      () => handlers["api"]!.run({ method: "GET", path: "/repos/example/work" }, { ...callFor("work", sent), sessionID: "evt-ses" }),
      (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
    )
    assert.equal(runtime.statusState.lastAccounts.get("work"), "needs_sign_in")
    assert.deepEqual(sent, [{ event: "account", data: { account: "work", state: "needs_sign_in" } }])

    // 5. An in-flight 200 OK api call that completes after commit_revoke must never un-revoke the alias.
    const apiEntered = deferred<void>()
    const apiRelease = deferred<Response>()
    const raceProvider = createProvider({
      deviceSignIn: false,
      fetch: async (url) => {
        if (url.endsWith("/user")) return Response.json({ id: 77, login: "broker-user" }, { status: 200 })
        apiEntered.resolve()
        return apiRelease.promise
      },
    })
    const raceRuntime = runtimeFor({
      overrides: {
        accounts: wiring,
        provider: raceProvider,
        statusState: { last: undefined, lastAccounts: new Map() },
      },
    })
    const raceHandlers = handlersFor(raceRuntime)
    store[symbol] = async () => ({ [field]: V3, expiresIn: 300 })
    const inFlightApi = raceHandlers["api"]!.run(
      { method: "GET", path: "/repos/example/work" },
      callFor("work"),
    )
    await apiEntered.promise
    const revokePlan = (await raceHandlers["plan_revoke"]!.run({}, callFor("work"))) as Record<string, unknown>
    await raceHandlers["commit_revoke"]!.run({}, { ...callFor("work"), plan: revokePlan })
    apiRelease.resolve(Response.json({ id: 101, full_name: "example/work" }, { status: 200 }))
    const lateResult = (await inFlightApi) as { ok: boolean; status: number }
    assert.equal(lateResult.ok, true)
    assert.equal(lateResult.status, 200)
    await assert.rejects(
      () => raceHandlers["api"]!.run({ method: "GET", path: "/repos/example/work" }, callFor("work")),
      (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
      "late 200 OK clear() must not undo commit_revoke",
    )
  } finally {
    if (previous === undefined) delete store[symbol]
    else store[symbol] = previous
    await wiring.dispose()
  }
})
