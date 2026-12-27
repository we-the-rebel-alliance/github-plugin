import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { act, type ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import { signGrant, verifyGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import plugin from "../../src/index.ts"
import { handlersFor } from "../../src/handlers/index.ts"
import { grantStore, grantWiring, hostGrantKeys } from "../../src/grant.ts"
import { manifest, packageName, version } from "../../src/manifest.ts"
import { createProvider } from "../../src/provider/client.ts"
import { createFakeGitHub } from "../support/github-fake.ts"
import { runtimeFor } from "../support/runtime.ts"

const KEY = Symbol.for("metal.action-key")
const KID = "host_2026_12"
const CONSUMER = "consumer:test"
const ACCOUNT = "work"
const NOW = Math.floor(Date.now() / 1000)
const AUDIENCE = packageName

type RpcHandler = (input: unknown, call: { readonly signal: AbortSignal; error(type: string, message: string, data?: unknown): Error }) => Promise<unknown>

/** A storage that keeps the receipts for one test, as the host's durable storage does. */
function storage() {
  const held = new Map<string, unknown>()
  return {
    held,
    async get(key: string) {
      return held.get(key)
    },
    async set(key: string, value: unknown) {
      held.set(key, value)
    },
  }
}

/** The smallest host `register` needs, with the RPC handlers captured so `act` can call them. */
function hostContext() {
  const handlers: Record<string, RpcHandler> = {}
  const emitted: { type: string; data: unknown }[] = []
  const asks: { readonly action: string; readonly metadata?: { readonly required?: unknown; readonly input?: unknown }; readonly save?: unknown }[] = []
  const agents = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" as const }] }]
  const context = {
    options: { access: "all", accounts: { work: {}, personal: {} } },
    agent: {
      async list() {
        return { data: agents }
      },
      async transform(callback: (editor: { list(): typeof agents; update(id: string, update: (agent: (typeof agents)[number]) => void): void }) => void) {
        callback({
          list: () => agents,
          update(id, update) {
            const agent = agents.find((held) => held.id === id)
            if (agent !== undefined) update(agent)
          },
        })
        return { async dispose() {} }
      },
      async get(input: { readonly agentID: string }) {
        return { data: { permissions: agents.find((held) => held.id === input.agentID)?.permissions ?? [] } }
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
      async assert(input: { readonly action: string; readonly metadata?: { readonly required?: unknown; readonly input?: unknown }; readonly save?: unknown }) {
        asks.push(input)
      },
    },
    rpc: {
      async register(_definition: unknown, registered: Record<string, RpcHandler>) {
        Object.assign(handlers, registered)
        return {
          events: {
            async emit(type: string, data: unknown) {
              emitted.push({ type, data })
            },
          },
          async dispose() {},
        }
      },
    },
  } as unknown as RegisterContext
  return { context, handlers, emitted, asks }
}

/** A full `Plugin.Context` for `src/index.ts`'s setup: the register host plus the accounts and skills domains. */
function setupContext(store: ReturnType<typeof storage>) {
  const base = hostContext()
  const integrations = new Map<string, { id: string; name: string; methods: { id: string; type: string }[] }>()
  const servers = new Map<string, { name: string; integrationID: string; config: Record<string, unknown> }>()
  const connections = new Map<string, unknown>()
  const resolved = new Map<string, unknown>()
  const statuses = new Map<string, unknown>()
  const editor = {
    get(id: string) {
      const found = integrations.get(id)
      return found === undefined ? undefined : { id: found.id, name: found.name }
    },
    update(id: string, update: (integration: { id: string; name: string; methods: { id: string; type: string }[] }) => void) {
      const held = integrations.get(id) ?? { id, name: id, methods: [] }
      update(held)
      integrations.set(id, held)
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
  const context = {
    ...base.context,
    app: { name: "opencode", version: "2.6.7", channel: "test" },
    location: { directory: process.cwd() },
    options: { access: "all", accounts: { work: {}, personal: {} } },
    storage: store,
    mcp: {
      transform: async (callback: (value: { set(name: string, config: Record<string, unknown>): void }) => void) => {
        callback({
          set(name, config) {
            servers.set(name, { name, integrationID: name, config })
            if (!integrations.has(name)) integrations.set(name, { id: name, name, methods: [{ id: "host-oauth", type: "oauth" }] })
          },
        })
        return { async dispose() {} }
      },
      list: async () => ({ data: [...servers.values()] }),
    },
    integration: {
      transform: async (callback: (value: typeof integrationEditor) => void) => {
        callback(integrationEditor)
        return { async dispose() {} }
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
    skill: {
      transform: async (callback: (value: { add(skill: unknown): void }) => void) => {
        callback({ add() {} })
        return { async dispose() {} }
      },
    },
  } as unknown as Plugin.Context
  connections.set("github-work", { id: "github-work", label: "ana-work" })
  resolved.set("github-work", { type: "oauth", access: "fixture-work-access", metadata: { login: "ana-work" } })
  return { context, base, connections, resolved, integrations, servers }
}

function withKey<T>(key: ReturnType<typeof generateKeyPairSync>, run: () => Promise<T>): Promise<T> {
  const jwk = key.publicKey.export({ format: "jwk" })
  ;(globalThis as Record<symbol, unknown>)[KEY] = { kid: KID, jwk }
  return run().finally(() => {
    delete (globalThis as Record<symbol, unknown>)[KEY]
  })
}

function sign(
  key: ReturnType<typeof generateKeyPairSync>["privateKey"],
  input: Readonly<Record<string, unknown>>,
  overrides: {
    readonly account?: string
    readonly act?: string
    readonly capability?: string
    readonly manifest?: string
    readonly jti?: string
    readonly iat?: number
    readonly exp?: number
  } = {},
): string {
  return signGrant({
    key,
    kid: KID,
    audience: AUDIENCE,
    consumer: CONSUMER,
    capability: overrides.capability ?? "github.commit_api",
    account: overrides.account ?? ACCOUNT,
    act: overrides.act ?? "github.api",
    input,
    manifest: overrides.manifest ?? manifestHash(manifest),
    iat: overrides.iat ?? NOW - 5,
    exp: overrides.exp ?? NOW + 55,
    jti: overrides.jti ?? `grant_${Math.random().toString(36).slice(2)}`,
    cfm: true,
  })
}

/** The installed manifest, as the host reads it. */
function installed() {
  return { package: packageName, version, directory: process.cwd(), manifest, hash: manifestHash(manifest) }
}

/** The `act` host over the plugin's captured RPC handlers. */
function actHostFor(handlers: Record<string, RpcHandler>): ActHost {
  const rpc = async (method: string, input: unknown) => {
    const handler = handlers[method]
    if (handler === undefined) throw new Error(`no RPC handler for ${method}`)
    return handler(input, {
      signal: new AbortController().signal,
      error(type, message, data) {
        return Object.assign(new Error(message), { type, data })
      },
    })
  }
  return {
    async openSession() {
      return { sessionID: "s1", async close() {} }
    },
    async status() {
      return { accounts: [{ alias: "work" }, { alias: "personal" }] }
    },
    async call({ method, sessionID, input, grant: token, consumer }) {
      const answer = await rpc(method, {
        sessionID,
        input,
        ...(token === undefined ? {} : { grant: token }),
        ...(consumer === undefined ? {} : { consumer }),
      })
      if (answer instanceof Error) throw answer
      return answer
    },
  }
}

/** Preview one action through `act`, as an app does. */
async function previewAct(host: ActHost, action: string, input: Readonly<Record<string, unknown>>, account = ACCOUNT) {
  const outcome = await act(host, {
    installed: installed(),
    action,
    grant: { consumer: CONSUMER, action, account, manifestHash: manifestHash(manifest) },
    consumer: CONSUMER,
    phase: "preview",
    input,
  })
  if (!outcome.ok) throw new Error(outcome.failure.message)
  if (outcome.phase !== "preview") throw new Error("the action did not answer a preview")
  return outcome.preview
}

/** Commit one action through `act`, with the plan and the host-signed token. */
function commitAct(host: ActHost, action: string, planId: string, token: string, account = ACCOUNT) {
  return act(host, {
    installed: installed(),
    action,
    grant: { consumer: CONSUMER, action, account, manifestHash: manifestHash(manifest) },
    consumer: CONSUMER,
    phase: "commit",
    planId,
    grantToken: token,
  })
}

/** Preview `github.api` through `act`, as an app does. */
const previewWith = (host: ActHost, input: Readonly<Record<string, unknown>>, account = ACCOUNT) => previewAct(host, "github.api", input, account)

/** Commit `github.api` through `act`, with the plan and the host-signed token. */
const commitWith = (host: ActHost, planId: string, token: string, account = ACCOUNT) => commitAct(host, "github.api", planId, token, account)

/** A plugin instance and the `act` host over its RPC handlers and one storage. */
async function setup(runtime = runtimeFor()) {
  const store = storage()
  const grant = grantWiring({ storage: store }, AUDIENCE)
  assert.ok(grant !== undefined, "the host key and storage make a grant verifier")
  const directory = await mkdtemp(join(tmpdir(), "github-grant-"))
  const host = hostContext()
  const registration = await register(host.context, manifest, handlersFor(runtime), {
    grant,
    execution: { path: join(directory, "execution.sqlite") },
  })
  const actHost = actHostFor(host.handlers)
  return {
    store,
    host,
    actHost,
    registration,
    preview: (input: Readonly<Record<string, unknown>>, account = ACCOUNT) => previewWith(actHost, input, account),
    commit: (planId: string, token: string, account = ACCOUNT) => commitWith(actHost, planId, token, account),
    previewAct: (action: string, input: Readonly<Record<string, unknown>>, account = ACCOUNT) => previewAct(actHost, action, input, account),
    commitAct: (action: string, planId: string, token: string, account = ACCOUNT) => commitAct(actHost, action, planId, token, account),
    async close() {
      await registration.dispose()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const write = (title: string) => ({ method: "POST", path: "/repos/example/work/issues", body: { title } })

test("an unhosted RPC change asks through ctx.permission.assert with required metadata and no saved answer", async () => {
  const key = generateKeyPairSync("ed25519")
  await withKey(key, async () => {
    const world = await setup()
    try {
      const preview = await world.preview(write("A forced question"))
      world.host.asks.length = 0
      const outcome = await act(world.actHost, {
        installed: installed(),
        action: "github.api",
        grant: { consumer: CONSUMER, action: "github.api", account: ACCOUNT, manifestHash: manifestHash(manifest) },
        consumer: CONSUMER,
        phase: "commit",
        planId: preview.planId,
      })
      assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.failure.message)
      const question = world.host.asks.find((ask) => ask.action === "github.commit_api")
      assert.ok(question !== undefined, "the unhosted commit asked through ctx.permission.assert")
      assert.equal(question.metadata?.required, true)
      assert.equal(typeof question.metadata?.input, "object")
      assert.equal(question.save, undefined, "a forced question offers no saved answer")
      assert.deepEqual(world.host.emitted.map((item) => item.type), ["changed"])
    } finally {
      await world.close()
    }
  })
})

test("a host-signed grant previews and commits github.api through act", async () => {
  const key = generateKeyPairSync("ed25519")
  await withKey(key, async () => {
    const world = await setup()
    try {
      const preview = await world.preview(write("A granted issue"))
      assert.equal(preview.method, "commit_api")
      assert.equal(preview.trust, "untrusted")
      const token = sign(key.privateKey, { planId: preview.planId })
      const outcome = await world.commit(preview.planId, token)
      assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.failure.message)
      if (!outcome.ok || outcome.phase !== "commit") return
      const output = outcome.result.output as { status: number; ok: boolean }
      assert.equal(output.status, 201)
      assert.equal(output.ok, true)
      assert.deepEqual(world.host.emitted.map((item) => item.type), ["changed"])
    } finally {
      await world.close()
    }
  })
})

test("an invalid, expired, replayed, wrong-manifest or wrong-account grant is refused", async () => {
  const key = generateKeyPairSync("ed25519")
  const other = generateKeyPairSync("ed25519")
  await withKey(key, async () => {
    const world = await setup()
    try {
      const invalidPlan = await world.preview(write("An invalid grant"))
      const invalid = await world.commit(invalidPlan.planId, sign(other.privateKey, { planId: invalidPlan.planId }))
      assert.equal(invalid.ok, false)
      if (!invalid.ok) assert.equal(invalid.failure.code, "GRANT_INVALID")

      const expiredPlan = await world.preview(write("An expired grant"))
      const expired = await world.commit(expiredPlan.planId, sign(key.privateKey, { planId: expiredPlan.planId }, { iat: NOW - 100, exp: NOW - 40 }))
      assert.equal(expired.ok, false)
      if (!expired.ok) assert.equal(expired.failure.code, "GRANT_INVALID")

      const firstPlan = await world.preview(write("A replayed grant"))
      const secondPlan = await world.preview(write("A replayed grant, second plan"))
      const first = await world.commit(firstPlan.planId, sign(key.privateKey, { planId: firstPlan.planId }, { jti: "grant_replayed" }))
      assert.equal(first.ok, true, first.ok ? "" : first.failure.message)
      const replayed = await world.commit(secondPlan.planId, sign(key.privateKey, { planId: secondPlan.planId }, { jti: "grant_replayed" }))
      assert.equal(replayed.ok, false)
      if (!replayed.ok) assert.equal(replayed.failure.code, "GRANT_INVALID")

      const manifestPlan = await world.preview(write("A wrong manifest"))
      const wrongManifest = await world.commit(manifestPlan.planId, sign(key.privateKey, { planId: manifestPlan.planId }, { manifest: `sha256:${"a".repeat(64)}` }))
      assert.equal(wrongManifest.ok, false)
      if (!wrongManifest.ok) assert.equal(wrongManifest.failure.code, "GRANT_INVALID")

      const accountPlan = await world.preview(write("A wrong account"))
      const wrongAccount = await world.commit(accountPlan.planId, sign(key.privateKey, { planId: accountPlan.planId }, { account: "personal" }))
      assert.equal(wrongAccount.ok, false)
      if (!wrongAccount.ok) assert.equal(wrongAccount.failure.code, "ACCOUNT_MISMATCH")
    } finally {
      await world.close()
    }
  })
})

test("a host with no published action key gets no grant verifier", async () => {
  const key = generateKeyPairSync("ed25519")
  const store = storage()
  delete (globalThis as Record<symbol, unknown>)[KEY]
  assert.equal(grantWiring({ storage: store }, AUDIENCE), undefined)
  const host = hostContext()
  const registration = await register(host.context, manifest, handlersFor(runtimeFor()))
  try {
    const preview = await act(
      {
        async openSession() {
          return { sessionID: "s1", async close() {} }
        },
        async status() {
          return { accounts: [{ alias: "work" }, { alias: "personal" }] }
        },
        async call({ method, sessionID, input, grant: token, consumer }) {
          const handler = host.handlers[method]
          if (handler === undefined) throw new Error(`no RPC handler for ${method}`)
          const answer = await handler(
            { sessionID, input, ...(token === undefined ? {} : { grant: token }), ...(consumer === undefined ? {} : { consumer }) },
            { signal: new AbortController().signal, error: (type, message, data) => Object.assign(new Error(message), { type, data }) },
          )
          if (answer instanceof Error) throw answer
          return answer
        },
      },
      {
        installed: { package: packageName, version, directory: process.cwd(), manifest, hash: manifestHash(manifest) },
        action: "github.api",
        grant: { consumer: CONSUMER, action: "github.api", account: ACCOUNT, manifestHash: manifestHash(manifest) },
        consumer: CONSUMER,
        phase: "preview",
        input: write("No host key"),
      },
    )
    assert.equal(preview.ok, true, preview.ok ? "" : preview.failure.message)
    if (!preview.ok || preview.phase !== "preview") return
    const refused = await act(
      {
        async openSession() {
          return { sessionID: "s1", async close() {} }
        },
        async status() {
          return { accounts: [{ alias: "work" }, { alias: "personal" }] }
        },
        async call({ method, sessionID, input, grant: token, consumer }) {
          const handler = host.handlers[method]
          if (handler === undefined) throw new Error(`no RPC handler for ${method}`)
          const answer = await handler(
            { sessionID, input, ...(token === undefined ? {} : { grant: token }), ...(consumer === undefined ? {} : { consumer }) },
            { signal: new AbortController().signal, error: (type, message, data) => Object.assign(new Error(message), { type, data }) },
          )
          if (answer instanceof Error) throw answer
          return answer
        },
      },
      {
        installed: { package: packageName, version, directory: process.cwd(), manifest, hash: manifestHash(manifest) },
        action: "github.api",
        grant: { consumer: CONSUMER, action: "github.api", account: ACCOUNT, manifestHash: manifestHash(manifest) },
        consumer: CONSUMER,
        phase: "commit",
        planId: preview.preview.planId,
        grantToken: sign(key.privateKey, { planId: preview.preview.planId }),
      },
    )
    assert.equal(refused.ok, false)
    if (!refused.ok) assert.equal(refused.failure.code, "GRANT_INVALID")
  } finally {
    await registration.dispose()
  }
})

test("the plugin's setup wires the grant verifier into register", async () => {
  const key = generateKeyPairSync("ed25519")
  const other = generateKeyPairSync("ed25519")
  const home = await mkdtemp(join(tmpdir(), "github-grant-"))
  const previous = { HOME: process.env.HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME, XDG_STATE_HOME: process.env.XDG_STATE_HOME }
  process.env.HOME = home
  process.env.XDG_DATA_HOME = join(home, "data")
  process.env.XDG_STATE_HOME = join(home, "state")
  try {
    await withKey(key, async () => {
      const store = storage()
      const world = setupContext(store)
      const fake = createFakeGitHub()
      const originalFetch = globalThis.fetch
      globalThis.fetch = ((url: string | URL, init?: RequestInit) => fake.fetch(url.toString(), init ?? {})) as typeof fetch
      let cleanup: Awaited<ReturnType<typeof plugin.setup>> | undefined
      try {
        cleanup = await plugin.setup(world.context)
        if (cleanup === undefined) throw new Error("setup returned no cleanup")
        const host = actHostFor(world.base.handlers)
        const preview = await previewWith(host, write("A granted issue from setup"))
        const outcome = await commitWith(host, preview.planId, sign(key.privateKey, { planId: preview.planId }))
        assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.failure.message)
        if (!outcome.ok || outcome.phase !== "commit") return
        const output = outcome.result.output as { ok: boolean; status: number }
        assert.equal(output.ok, true)
        assert.equal(output.status, 201)
        assert.ok(fake.calls.some((call) => call.startsWith("POST /repos/example/work/issues")), "the fake GitHub answered the write")
        assert.deepEqual(world.base.emitted.map((item) => item.type), ["changed"])
        const badPlan = await previewWith(host, write("An invalid grant from setup"))
        const bad = await commitWith(host, badPlan.planId, sign(other.privateKey, { planId: badPlan.planId }))
        assert.equal(bad.ok, false)
        if (!bad.ok) assert.equal(bad.failure.code, "GRANT_INVALID")
      } finally {
        if (cleanup !== undefined) await cleanup()
        globalThis.fetch = originalFetch
      }
    })
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await rm(home, { recursive: true, force: true })
  }
})

test("the published key shapes are read, and the fail-closed paths refuse", async () => {
  const key = generateKeyPairSync("ed25519")
  const other = generateKeyPairSync("ed25519")
  const jwk = key.publicKey.export({ format: "jwk" })
  const OPENCODE_KEY = Symbol.for("opencode.action-key")
  const clean = () => {
    delete (globalThis as Record<symbol, unknown>)[KEY]
    delete (globalThis as Record<symbol, unknown>)[OPENCODE_KEY]
  }

  try {
    // The top-level `{ kid, kty, crv, x }` shape added in cc9d3458.
    ;(globalThis as Record<symbol, unknown>)[KEY] = { kid: KID, ...jwk }
    const keys = hostGrantKeys(globalThis)
    assert.ok(keys !== undefined)
    const top = await verifyGrant({
      grant: sign(key.privateKey, { planId: "plan_top" }),
      input: { planId: "plan_top" },
      act: "github.api",
      actions: { "github.api": "required" },
      keys,
      audience: AUDIENCE,
      consumer: CONSUMER,
      capability: "github.commit_api",
      account: ACCOUNT,
      manifest: manifestHash(manifest),
      now: NOW,
      store: grantStore({ storage: storage() }),
    })
    assert.equal(top.ok, true, top.ok ? "" : top.reason)

    // The newer accessor name alone.
    clean()
    ;(globalThis as Record<symbol, unknown>)[OPENCODE_KEY] = { kid: KID, jwk }
    assert.ok(hostGrantKeys(globalThis) !== undefined)

    // Two different values under the two names are not trusted.
    ;(globalThis as Record<symbol, unknown>)[KEY] = { kid: KID, jwk }
    ;(globalThis as Record<symbol, unknown>)[OPENCODE_KEY] = { kid: "other", jwk: other.publicKey.export({ format: "jwk" }) }
    assert.equal(hostGrantKeys(globalThis), undefined)

    // A private JWK, and a private PEM, are not accepted.
    clean()
    ;(globalThis as Record<symbol, unknown>)[KEY] = { kid: KID, jwk: { ...jwk, d: "private" } }
    assert.equal(hostGrantKeys(globalThis), undefined)
    ;(globalThis as Record<symbol, unknown>)[KEY] = { kid: KID, publicKey: key.privateKey.export({ type: "pkcs8", format: "pem" }) }
    assert.equal(hostGrantKeys(globalThis), undefined)

    // No storage means no verifier; a throwing store refuses the grant.
    assert.equal(grantWiring({}, AUDIENCE), undefined)
    clean()
    ;(globalThis as Record<symbol, unknown>)[KEY] = { kid: KID, jwk }
    const wiring = grantWiring({ storage: { async get() { throw new Error("storage is down") }, async set() {} } }, AUDIENCE)
    assert.ok(wiring !== undefined)
    const store = wiring.store
    assert.ok(store !== undefined)
    const refused = await verifyGrant({
      grant: sign(key.privateKey, { planId: "plan_store" }),
      input: { planId: "plan_store" },
      act: "github.api",
      actions: { "github.api": "required" },
      keys: wiring.keys,
      audience: AUDIENCE,
      consumer: CONSUMER,
      capability: "github.commit_api",
      account: ACCOUNT,
      manifest: manifestHash(manifest),
      now: NOW,
      store,
    })
    assert.equal(refused.ok, false)
    if (!refused.ok) assert.equal(refused.code, "GRANT_STORE_UNAVAILABLE")
  } finally {
    clean()
  }
})

test("a host-signed grant previews and commits github.revoke through act", async () => {
  const key = generateKeyPairSync("ed25519")
  await withKey(key, async () => {
    const world = await setup()
    try {
      const previewOutcome = await act(world.actHost, {
        installed: installed(),
        action: "github.revoke",
        grant: { consumer: CONSUMER, action: "github.revoke", account: ACCOUNT, manifestHash: manifestHash(manifest) },
        consumer: CONSUMER,
        phase: "preview",
        input: {},
      })
      assert.equal(previewOutcome.ok, true, previewOutcome.ok ? "" : previewOutcome.failure.message)
      if (!previewOutcome.ok || previewOutcome.phase !== "preview") return
      assert.equal(previewOutcome.preview.method, "commit_revoke")
      assert.equal(previewOutcome.preview.trust, "untrusted")
      const commitOutcome = await act(world.actHost, {
        installed: installed(),
        action: "github.revoke",
        grant: { consumer: CONSUMER, action: "github.revoke", account: ACCOUNT, manifestHash: manifestHash(manifest) },
        consumer: CONSUMER,
        phase: "commit",
        planId: previewOutcome.preview.planId,
        grantToken: sign(key.privateKey, { planId: previewOutcome.preview.planId }, { act: "github.revoke", capability: "github.commit_revoke" }),
      })
      assert.equal(commitOutcome.ok, true, commitOutcome.ok ? "" : commitOutcome.failure.message)
      if (!commitOutcome.ok || commitOutcome.phase !== "commit") return
      assert.deepEqual(commitOutcome.result, {
        trust: "untrusted",
        output: { account: ACCOUNT, revoked: true },
      })
    } finally {
      await world.close()
    }
  })
})

/** The typed actions an app may offer, with one input each. */
const TYPED_CASES = [
  { id: "github.comment", input: { owner: "example", repo: "work", number: 7, body: "The runbook is linked from the issue." } },
  { id: "github.issue-create", input: { owner: "example", repo: "work", title: "A granted issue" } },
  { id: "github.issue-update", input: { owner: "example", repo: "work", number: 7, state: "closed" } },
  { id: "github.pr-review", input: { owner: "example", repo: "work", number: 8, event: "APPROVE" } },
  { id: "github.pr-merge", input: { owner: "example", repo: "work", number: 8, method: "squash" } },
  { id: "github.pr-create", input: { owner: "example", repo: "work", title: "A granted pull request", head: "queue-retry", base: "main" } },
  { id: "github.label-add", input: { owner: "example", repo: "work", number: 7, labels: ["ops"] } },
  { id: "github.notification-read", input: { threadId: "101" } },
  { id: "github.pr-automerge", input: { owner: "example", repo: "work", number: 8, method: "squash" } },
  { id: "github.assign", input: { owner: "example", repo: "work", number: 7, assignees: ["ana-work"], operation: "add" } },
] as const

test("every typed action previews and commits through act, under a host-signed grant", async () => {
  const key = generateKeyPairSync("ed25519")
  await withKey(key, async () => {
    for (const held of TYPED_CASES) {
      const world = await setup()
      try {
        const suffix = held.id.slice("github.".length).replaceAll("-", "_")
        const preview = await world.previewAct(held.id, held.input)
        assert.equal(preview.method, `commit_${suffix}`, held.id)
        assert.equal(preview.trust, "untrusted", held.id)
        assert.ok(Array.isArray(preview.changes) && preview.changes.length > 0, held.id)
        assert.ok(Array.isArray(preview.reaches) && preview.reaches.length > 0, held.id)
        // The preview wrote nothing, so no bus event was emitted.
        assert.deepEqual(world.host.emitted, [], held.id)
        const token = sign(key.privateKey, { planId: preview.planId }, { act: held.id, capability: `github.commit_${suffix}` })
        const outcome = await world.commitAct(held.id, preview.planId, token)
        assert.equal(outcome.ok, true, outcome.ok ? "" : `${held.id}: ${outcome.failure.message}`)
        if (!outcome.ok || outcome.phase !== "commit") continue
        assert.equal(outcome.result.trust, "untrusted", held.id)
        assert.equal(world.host.emitted.length >= 1, true, held.id)
      } finally {
        await world.close()
      }
    }
  })
})

test("a typed action's commit under another action's grant is refused", async () => {
  const key = generateKeyPairSync("ed25519")
  await withKey(key, async () => {
    const world = await setup()
    try {
      const preview = await world.previewAct("github.comment", TYPED_CASES[0].input)
      // A grant signed for github.api does not commit github.comment.
      const outcome = await world.commitAct("github.comment", preview.planId, sign(key.privateKey, { planId: preview.planId }))
      assert.equal(outcome.ok, false)
      if (!outcome.ok) assert.equal(outcome.failure.code, "GRANT_INVALID")
    } finally {
      await world.close()
    }
  })
})

test("a completed plan replays its first result without a second provider call", async () => {
  const key = generateKeyPairSync("ed25519")
  await withKey(key, async () => {
    const fake = createFakeGitHub()
    const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } })
    const world = await setup(runtime)
    try {
      const preview = await world.previewAct("github.comment", TYPED_CASES[0].input)
      assert.equal(fake.calls.length, 0, "the preview wrote nothing")
      const firstToken = sign(key.privateKey, { planId: preview.planId }, { act: "github.comment", capability: "github.commit_comment" })
      const first = await world.commitAct("github.comment", preview.planId, firstToken)
      assert.equal(first.ok, true, first.ok ? "" : first.failure.message)
      assert.equal(fake.calls.length, 1)
      assert.equal(fake.calls[0], "POST /repos/example/work/issues/7/comments")
      const secondToken = sign(key.privateKey, { planId: preview.planId }, { act: "github.comment", capability: "github.commit_comment", jti: "grant_replay_comment_2" })
      const replay = await world.commitAct("github.comment", preview.planId, secondToken)
      assert.equal(replay.ok, true, replay.ok ? "" : replay.failure.message)
      if (!first.ok || first.phase !== "commit" || !replay.ok || replay.phase !== "commit") return
      assert.deepEqual(replay.result, first.result)
      assert.equal(fake.calls.length, 1, "the duplicate replay did not call GitHub again")
      const unknown = await world.commitAct(
        "github.comment",
        "plan_that_does_not_exist",
        sign(key.privateKey, { planId: "plan_that_does_not_exist" }, { act: "github.comment", capability: "github.commit_comment", jti: "grant_unknown_plan" }),
      )
      assert.equal(unknown.ok, false)
      if (!unknown.ok) assert.equal(unknown.failure.code, "PLAN_INVALID")
      assert.equal(fake.calls.length, 1)
    } finally {
      await world.close()
    }
  })
})

test("a commit whose response is uncertain fails once and is not retried automatically", async () => {
  const key = generateKeyPairSync("ed25519")
  await withKey(key, async () => {
    const base = createFakeGitHub()
    let writes = 0
    const fetch = async (url: string, init: RequestInit): Promise<Response> => {
      if (url.endsWith("/repos/example/work/issues/7/comments") && (init.method ?? "GET") === "POST") {
        writes++
        throw new Error("connection reset after sending")
      }
      return base.fetch(url, init)
    }
    const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch }) } })
    const world = await setup(runtime)
    try {
      const preview = await world.previewAct("github.comment", TYPED_CASES[0].input)
      const firstToken = sign(key.privateKey, { planId: preview.planId }, { act: "github.comment", capability: "github.commit_comment" })
      const failed = await world.commitAct("github.comment", preview.planId, firstToken)
      assert.equal(failed.ok, false)
      if (!failed.ok) {
        assert.equal(failed.failure.code, "UNAVAILABLE")
        assert.match(failed.failure.message, /could not be confirmed|uncertain/i)
        assert.match(failed.failure.next, /Do not retry automatically/i)
      }
      assert.equal(writes, 1)
      const secondToken = sign(key.privateKey, { planId: preview.planId }, { act: "github.comment", capability: "github.commit_comment", jti: "grant_uncertain_retry" })
      const again = await world.commitAct("github.comment", preview.planId, secondToken)
      assert.equal(again.ok, false)
      if (!again.ok) assert.equal(again.failure.code, "PLAN_USED")
      assert.equal(writes, 1, "an uncertain commit is not replayed automatically")
    } finally {
      await world.close()
    }
  })
})
