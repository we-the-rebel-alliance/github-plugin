import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { test } from "node:test"
import { act, type ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../../src/handlers/index.ts"
import { GRANT_RECEIPT_PREFIX, grantWiring } from "../../src/grant.ts"
import { manifest, packageName, version } from "../../src/manifest.ts"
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
      async transform(callback: (editor: { namespace(value: { readonly name: string }): void; add(tool: unknown): void }) => void) {
        callback({ namespace() {}, add() {} })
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
  return { context, handlers, emitted }
}

function withKey<T>(key: ReturnType<typeof generateKeyPairSync>, run: () => Promise<T>): Promise<T> {
  const jwk = key.publicKey.export({ format: "jwk" })
  ;(globalThis as Record<symbol, unknown>)[KEY] = { kid: KID, jwk }
  return run().finally(() => {
    delete (globalThis as Record<symbol, unknown>)[KEY]
  })
}

function sign(key: ReturnType<typeof generateKeyPairSync>["privateKey"], input: Readonly<Record<string, unknown>>, overrides: { readonly account?: string; readonly manifest?: string; readonly jti?: string; readonly iat?: number; readonly exp?: number } = {}): string {
  return signGrant({
    key,
    kid: KID,
    audience: AUDIENCE,
    consumer: CONSUMER,
    capability: "github.commit_api",
    account: overrides.account ?? ACCOUNT,
    act: "github.api",
    input,
    manifest: overrides.manifest ?? manifestHash(manifest),
    iat: overrides.iat ?? NOW - 5,
    exp: overrides.exp ?? NOW + 55,
    jti: overrides.jti ?? `grant_${Math.random().toString(36).slice(2)}`,
    cfm: true,
  })
}

/** A plugin instance and the `act` host over its RPC handlers and one storage. */
async function setup() {
  const store = storage()
  const grant = grantWiring({ storage: store }, AUDIENCE)
  assert.ok(grant !== undefined, "the host key and storage make a grant verifier")
  const host = hostContext()
  const runtime = runtimeFor()
  const registration = await register(host.context, manifest, handlersFor(runtime), { grant })
  const rpc = async (method: string, input: unknown) => {
    const handler = host.handlers[method]
    if (handler === undefined) throw new Error(`no RPC handler for ${method}`)
    return handler(input, {
      signal: new AbortController().signal,
      error(type, message, data) {
        return Object.assign(new Error(message), { type, data })
      },
    })
  }
  const actHost: ActHost = {
    async openSession() {
      return { sessionID: "s1", async close() {} }
    },
    async status() {
      return { accounts: [{ alias: "work" }, { alias: "personal" }] }
    },
    async call({ method, sessionID, input, grant: token, consumer }) {
      const answer = await rpc(method, { sessionID, input, ...(token === undefined ? {} : { grant: token, consumer }) })
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  return {
    store,
    host,
    actHost,
    registration,
    async preview(input: Readonly<Record<string, unknown>>, account = ACCOUNT) {
      const outcome = await act(actHost, {
        installed: { package: packageName, version, directory: process.cwd(), manifest, hash: manifestHash(manifest) },
        action: "github.api",
        grant: { consumer: CONSUMER, action: "github.api", account, manifestHash: manifestHash(manifest) },
        consumer: CONSUMER,
        phase: "preview",
        input,
      })
      if (!outcome.ok) throw new Error(outcome.failure.message)
      if (outcome.phase !== "preview") throw new Error("the action did not answer a preview")
      return outcome.preview
    },
    async commit(planId: string, token: string, account = ACCOUNT) {
      return act(actHost, {
        installed: { package: packageName, version, directory: process.cwd(), manifest, hash: manifestHash(manifest) },
        action: "github.api",
        grant: { consumer: CONSUMER, action: "github.api", account, manifestHash: manifestHash(manifest) },
        consumer: CONSUMER,
        phase: "commit",
        planId,
        grantToken: token,
      })
    },
    async close() {
      await registration.dispose()
    },
  }
}

const write = (title: string) => ({ method: "POST", path: "/repos/example/work/issues", body: { title } })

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
      assert.ok([...world.store.held.keys()].some((key) => key.startsWith(GRANT_RECEIPT_PREFIX)), "the grant receipt is stored")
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
            { sessionID, input, ...(token === undefined ? {} : { grant: token, consumer }) },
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
            { sessionID, input, ...(token === undefined ? {} : { grant: token, consumer }) },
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
