// Observation and a controlled model-free OpenCode 2.6.7 host for the programmatic synthetic GitHub fixture.
//
// The observer makes a disposable copy of the installed pinned contract distribution with one test-only export of
// its own serializer, so the tests can inspect the actual adapters and MCP tool declarations retained behind the
// public factory's private WeakMap without patching shared dependencies or copying a trust marker. The host runtime
// keeps the fixture state and measurements in-process, serves simulated fetch/MCP/ask controls, and opens the real
// installed SDK 2.6.7 host with queued activation prompts that never resume a model turn.
import { appendFileSync, cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { OpenCode } from "@opencode/sdk"
import type {
  SyntheticAsk,
  SyntheticAskDecision,
  SyntheticAskProbe,
  SyntheticEffect,
  SyntheticEffectInput,
  SyntheticFetchRequest,
  SyntheticFetchResponse,
  SyntheticMcpCall,
  SyntheticMcpCallRecord,
  SyntheticPromptRecord,
  SyntheticProviderContext,
  SyntheticProviderFixture,
  SyntheticRequestRecord,
} from "@we-the-rebel-alliance/plugin-contract/conformance"

export interface ObservedFixture {
  readonly serialized: {
    readonly plugin: string
    readonly accounts: readonly { readonly alias: string; readonly credential?: string }[]
    readonly state: Readonly<Record<string, unknown>>
    readonly inputs: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    readonly expectedEffects: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    readonly mcpTools: readonly { readonly name: string; readonly mutating?: boolean; readonly arguments?: Readonly<Record<string, unknown>> }[]
    readonly hasFetch: boolean
    readonly hasAnswerAsk: boolean
    readonly hasMcp: boolean
    readonly hasMcpCall: boolean
    readonly options?: Readonly<Record<string, unknown>>
    readonly mcpStatus?: Readonly<Record<string, unknown>>
  }
  readonly adapters: {
    readonly fetch?: (request: SyntheticFetchRequest, context: SyntheticProviderContext) => SyntheticFetchResponse | Promise<SyntheticFetchResponse>
    readonly answerAsk?: (ask: SyntheticAsk) => SyntheticAskDecision | Promise<SyntheticAskDecision>
    readonly mcpCall?: (call: SyntheticMcpCall, context: SyntheticProviderContext) => unknown | Promise<unknown>
  }
  readonly cleanup: () => void
}

export interface ObservedFactory {
  readonly factory: (spec: unknown) => SyntheticProviderFixture
  readonly observe: (fixture: SyntheticProviderFixture) => ObservedFixture
  readonly cleanup: () => void
}

/**
 * Copy the installed pinned contract distribution into a disposable directory and expose its own serializer and
 * public factory in the same module graph, so the copy's WeakMap identifies fixtures created by that exact copy.
 */
export async function loadObservedFactory(): Promise<ObservedFactory> {
  const conformance = fileURLToPath(import.meta.resolve("@we-the-rebel-alliance/plugin-contract/conformance"))
  const source = dirname(conformance)
  const scratch = mkdtempSync(join(tmpdir(), "github-fixture-observe-"))
  const copy = join(scratch, "dist")
  cpSync(source, copy, { recursive: true })
  const chunks = join(copy, "chunks")
  const files = readdirSync(chunks)
    .filter((name) => name.endsWith(".js"))
    .map((name) => join(chunks, name))
  const entries = files.filter((file) => readFileSync(file, "utf8").includes("function serializeSyntheticFixture("))
  if (entries.length !== 1) throw new Error(`expected one pinned serializer chunk, found ${entries.length}`)
  appendFileSync(entries[0]!, "\nexport { serializeSyntheticFixture as observeSerializedFixture }\n")
  const chunk = (await import(pathToFileURL(entries[0]!).href)) as {
    observeSerializedFixture(value: SyntheticProviderFixture): { serialized: ObservedFixture["serialized"]; adapters: ObservedFixture["adapters"] }
  }
  const copied = (await import(pathToFileURL(join(copy, "conformance.js")).href)) as {
    syntheticProviderFixture(spec: never): SyntheticProviderFixture
  }
  return {
    factory: (spec: unknown) => copied.syntheticProviderFixture(spec as never),
    observe: (fixture: SyntheticProviderFixture) => {
      const observed = chunk.observeSerializedFixture(fixture)
      return { serialized: observed.serialized, adapters: observed.adapters, cleanup: () => undefined }
    },
    cleanup: () => rmSync(scratch, { recursive: true, force: true }),
  }
}

export type SequenceEvent =
  | { readonly type: "request"; readonly url: string; readonly method: string; readonly account?: string; status?: number; ok: boolean; error?: string }
  | { readonly type: "effect"; readonly operation: string; readonly account?: string; readonly target: string; readonly method?: string }
  | { readonly type: "ask"; readonly action: string; readonly resources: readonly string[]; readonly decision: SyntheticAskDecision; readonly probe: SyntheticAskProbe }
  | { readonly type: "mcp"; readonly server: string; readonly account?: string; readonly tool: string; readonly arguments: Readonly<Record<string, unknown>>; ok: boolean }

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value)
}

const clone = <T>(value: T): T => structuredClone(value)

function bodyText(body: unknown): string {
  if (body === undefined || body === null) return ""
  if (typeof body === "string") return body
  if (body instanceof URLSearchParams) return body.toString()
  if (body instanceof ArrayBuffer) return Buffer.from(body).toString("utf8")
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString("utf8")
  return JSON.stringify(body)
}

/** In-process fixture state and controls for a controlled model-free host run. */
export class FixtureRuntime {
  readonly observed: ObservedFixture
  state: Record<string, unknown>
  effects: SyntheticEffect[] = []
  requests: SyntheticRequestRecord[] = []
  prompts: SyntheticPromptRecord[] = []
  mcpCalls: SyntheticMcpCallRecord[] = []
  readonly sequence: SequenceEvent[] = []
  readonly credentials: Readonly<Record<string, string>>
  armedUncertain: string | undefined
  activeMethod: string | undefined
  activeAccount: string | undefined

  constructor(observed: ObservedFixture) {
    this.observed = observed
    this.state = clone(observed.serialized.state) as Record<string, unknown>
    this.credentials = Object.fromEntries(
      observed.serialized.accounts.flatMap((account) => (account.credential === undefined ? [] : [[account.alias, account.credential]])),
    )
  }

  resetState(): void {
    this.state = clone(this.observed.serialized.state) as Record<string, unknown>
  }

  stateSnapshot(): string {
    return stable(this.state)
  }

  armUncertain(method: string): void {
    this.armedUncertain = method
  }

  clearUncertain(): void {
    this.armedUncertain = undefined
  }

  beginCall(method: string | undefined, account: string | undefined): void {
    this.activeMethod = method
    this.activeAccount = account
  }

  endCall(): void {
    this.activeMethod = undefined
    this.activeAccount = undefined
  }

  private accountOf(headers: Readonly<Record<string, string>>, body: string): string | undefined {
    const haystack = `${Object.values(headers).join("\n")}\n${body}`
    let best: { alias: string; length: number } | undefined
    for (const [alias, credential] of Object.entries(this.credentials)) {
      if (haystack.includes(credential) && (best === undefined || credential.length > best.length)) best = { alias, length: credential.length }
    }
    return best?.alias
  }

  private effectRecorder(
    context: { readonly method?: string; readonly account?: string },
    stateEffects: SyntheticEffect[],
  ): (input: SyntheticEffectInput) => void {
    return (input) => {
      if (input === null || typeof input !== "object") throw new Error("SYNTHETIC_FIXTURE_INVALID: recordEffect needs an object")
      const operation = input.operation
      const target = input.target
      if (typeof operation !== "string" || operation.trim() === "") throw new Error("SYNTHETIC_FIXTURE_INVALID: operation")
      if (typeof target !== "string" || target.trim() === "") throw new Error("SYNTHETIC_FIXTURE_INVALID: target")
      const account = input.account ?? context.account
      if (account === undefined) throw new Error("SYNTHETIC_FIXTURE_INVALID: account")
      if (context.account !== undefined && account !== context.account) throw new Error("SYNTHETIC_FIXTURE_INVALID: effect account does not match the active account")
      if (!Object.hasOwn(this.credentials, account)) throw new Error("SYNTHETIC_FIXTURE_INVALID: unknown effect account")
      const effect: SyntheticEffect = {
        operation,
        account,
        target,
        ...(context.method === undefined ? {} : { method: context.method }),
        detail: input.detail === undefined ? {} : clone(input.detail as Record<string, unknown>),
      }
      stateEffects.push(effect)
      this.sequence.push({
        type: "effect",
        operation: effect.operation,
        ...(effect.account === undefined ? {} : { account: effect.account }),
        target: effect.target,
        ...(effect.method === undefined ? {} : { method: effect.method }),
      })
      if (this.armedUncertain !== undefined && (this.armedUncertain === "*" || this.armedUncertain === context.method)) {
        this.armedUncertain = undefined
        const error = new Error("UNAVAILABLE: the synthetic provider connection failed after the effect was applied. Next step: check provider state before retrying; the kit does not retry.")
        error.name = "SyntheticUncertainError"
        throw error
      }
    }
  }

  async handleFetch(input: unknown, init?: RequestInit): Promise<Response> {
    let url: string
    let method = init?.method ?? "GET"
    let headerBag: Headers
    let body = ""
    if (input instanceof Request) {
      url = input.url
      method = init?.method ?? input.method
      headerBag = new Headers(input.headers)
      if (init?.headers !== undefined) headerBag = new Headers(init.headers)
      if (init?.body !== undefined) body = bodyText(init.body)
      else if (method !== "GET" && method !== "HEAD") {
        try {
          body = await input.clone().text()
        } catch {
          body = ""
        }
      }
    } else {
      url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input)
      headerBag = new Headers(init?.headers)
      body = bodyText(init?.body)
    }
    const headers = Object.fromEntries([...headerBag.entries()].map(([key, value]) => [key.toLowerCase(), value]))
    let json: unknown
    if (body.trim() !== "") {
      try {
        json = JSON.parse(body) as unknown
      } catch {
        json = undefined
      }
    }
    const account = this.accountOf(headers, body)
    const request: SyntheticFetchRequest = {
      url,
      method: method.toUpperCase(),
      headers,
      body,
      json,
      ...(account === undefined ? {} : { account }),
    }
    const contextAccount = account ?? this.activeAccount
    const record: { url: string; method: string; account?: string; status?: number; ok: boolean; error?: string } = {
      url,
      method: request.method,
      ...(account === undefined ? {} : { account }),
      ok: false,
    }
    this.requests.push(record as SyntheticRequestRecord)
    const sequenceRecord: Extract<SequenceEvent, { type: "request" }> = { type: "request", url, method: request.method, ...(account === undefined ? {} : { account }), ok: false }
    this.sequence.push(sequenceRecord)
    const state = clone(this.state)
    const stateEffects: SyntheticEffect[] = []
    const context: SyntheticProviderContext = {
      state,
      ...(this.activeMethod === undefined ? {} : { method: this.activeMethod }),
      ...(contextAccount === undefined ? {} : { account: contextAccount }),
      credentials: this.credentials,
      recordEffect: this.effectRecorder({ ...(this.activeMethod === undefined ? {} : { method: this.activeMethod }), ...(contextAccount === undefined ? {} : { account: contextAccount }) }, stateEffects),
    }
    const fail = (error: unknown): never => {
      this.state = clone(state)
      this.effects.push(...stateEffects)
      const message = error instanceof Error ? error.message : String(error)
      record.ok = false
      record.error = message.slice(0, 300)
      sequenceRecord.ok = false
      sequenceRecord.error = message.slice(0, 300)
      throw error
    }
    if (this.observed.adapters.fetch === undefined) return fail(new Error("UNAVAILABLE: the fixture supplies no fetch handler"))
    let raw: SyntheticFetchResponse
    try {
      raw = await this.observed.adapters.fetch(request, context)
    } catch (error) {
      return fail(error)
    }
    this.state = clone(state)
    this.effects.push(...stateEffects)
    if (raw === null || typeof raw !== "object") return fail(new Error("UNAVAILABLE: the fixture fetch handler returned no response"))
    const status = raw.status ?? 200
    if (!Number.isInteger(status) || status < 200 || status > 599) return fail(new Error("UNAVAILABLE: the fixture fetch handler returned an invalid status"))
    const responseHeaders: Record<string, string> = raw.headers === undefined ? {} : { ...raw.headers }
    let responseBody: string | null = null
    if (raw.body !== undefined && raw.body !== null && status !== 204 && status !== 205 && status !== 304) {
      if (typeof raw.body === "string") responseBody = raw.body
      else {
        responseBody = JSON.stringify(raw.body)
        if (!Object.keys(responseHeaders).some((key) => key.toLowerCase() === "content-type")) responseHeaders["content-type"] = "application/json"
      }
    }
    record.ok = true
    record.status = status
    sequenceRecord.ok = true
    sequenceRecord.status = status
    return new Response(responseBody, { status, headers: responseHeaders })
  }

  async invokeMcp(call: SyntheticMcpCall): Promise<unknown> {
    if (this.observed.adapters.mcpCall === undefined) throw new Error("UNAVAILABLE: the fixture supplies no MCP backend")
    const record: SyntheticMcpCallRecord = {
      server: call.server,
      ...(call.account === undefined ? {} : { account: call.account }),
      tool: call.tool,
      arguments: clone(call.arguments),
      ok: false,
    }
    this.mcpCalls.push(record)
    const sequenceRecord: Extract<SequenceEvent, { type: "mcp" }> = {
      type: "mcp",
      server: call.server,
      ...(call.account === undefined ? {} : { account: call.account }),
      tool: call.tool,
      arguments: clone(call.arguments),
      ok: false,
    }
    this.sequence.push(sequenceRecord)
    const method = `mcp:${call.tool}`
    const state = clone(this.state)
    const stateEffects: SyntheticEffect[] = []
    const context: SyntheticProviderContext = {
      state,
      method,
      ...(call.account === undefined ? {} : { account: call.account }),
      credentials: this.credentials,
      recordEffect: this.effectRecorder({ method, ...(call.account === undefined ? {} : { account: call.account }) }, stateEffects),
    }
    try {
      const output = await this.observed.adapters.mcpCall(call, context)
      this.state = clone(state)
      this.effects.push(...stateEffects)
      record.ok = true
      sequenceRecord.ok = true
      return output
    } catch (error) {
      this.state = clone(state)
      this.effects.push(...stateEffects)
      throw error
    }
  }

  async decideAsk(ask: SyntheticAsk, probe: SyntheticAskProbe): Promise<SyntheticAskDecision> {
    let decision: SyntheticAskDecision
    if (this.observed.adapters.answerAsk === undefined) decision = probe === "refusal" ? "deny" : "approve"
    else {
      try {
        const raw = await this.observed.adapters.answerAsk({ action: ask.action, resources: [...ask.resources], probe })
        decision = raw === "approve" || raw === "deny" ? raw : "deny"
      } catch {
        decision = "deny"
      }
    }
    this.prompts.push({ action: ask.action, resources: [...ask.resources], decision, probe })
    this.sequence.push({ type: "ask", action: ask.action, resources: [...ask.resources], decision, probe })
    return decision
  }
}

export interface FixtureHostWorld {
  readonly host: Awaited<ReturnType<typeof OpenCode.create>>
  readonly runtime: FixtureRuntime
  readonly home: string
  readonly project: string
  readonly errors: readonly string[]
  readonly sessionID: string
  readonly servers: readonly { readonly name: string; readonly integrationID?: string }[]
  close(removeHome?: boolean): Promise<void>
}

const ACTIVATION = "activate the github plugin"

async function waitForActivation(
  host: Awaited<ReturnType<typeof OpenCode.create>>,
  project: string,
  errors: readonly string[],
): Promise<readonly { readonly name: string; readonly integrationID?: string }[]> {
  const deadline = Date.now() + 30_000
  for (;;) {
    if (errors.length > 0) throw new Error(`plugin activation failed: ${errors.slice(-3).join(" | ")}`)
    const plugins = await host.plugin.list({ location: { directory: project } }).catch(() => undefined)
    const listed = plugins?.data.some((entry: { id?: string }) => entry.id === "github") ?? false
    const servers = (await host.mcp.list({ location: { directory: project } })).data as readonly { readonly name: string; readonly integrationID?: string }[]
    const hasBaseServers = servers.some((server: { readonly name: string }) => server.name === "github-work") && servers.some((server: { readonly name: string }) => server.name === "github-personal")
    if (listed && hasBaseServers && servers.every((server: { readonly integrationID?: string }) => server.integrationID !== undefined)) return servers
    if (Date.now() > deadline) {
      throw new Error(`the host did not activate the github plugin: ${servers.map((server) => server.name).join(", ") || "no servers"} ${errors.slice(-3).join(" | ")}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** Open the installed 2.6.7 host on a byte-checked packed package and activate it without starting a model turn. */
export async function openFixtureHost(
  runtime: FixtureRuntime,
  packageRoot: string,
  existing?: { home: string; project: string },
): Promise<FixtureHostWorld> {
  const home = existing?.home ?? (await mkdtemp(join(tmpdir(), "github-fixture-host-")))
  process.env["HOME"] = home
  for (const key of ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"]) process.env[key] = join(home, key.toLowerCase())
  const project = join(home, "project")
  const config = join(home, "config")
  if (existing === undefined) {
    await mkdir(project)
    await mkdir(config)
  }
  const originalFetch = globalThis.fetch
  globalThis.fetch = ((input: unknown, init?: RequestInit) => runtime.handleFetch(input, init)) as typeof fetch
  const errors: string[] = []
  let host: Awaited<ReturnType<typeof OpenCode.create>>
  try {
    host = await OpenCode.create({
      plugins: [],
      config: {
        content: JSON.stringify({
          plugins: [{ package: packageRoot, options: { accounts: { work: { access: "all" }, personal: { access: "all" } } } }],
        }),
        directory: config,
        project: false,
      },
      app: { name: "opencode", version: "2.6.7" },
      database: { path: join(home, "opencode.db") },
      fetch: (async () => new Response(JSON.stringify({ error: "offline test host" }), { status: 404, headers: { "content-type": "application/json" } })) as never,
      models: { fetch: false },
      fs: { filewatcher: false },
      log: {
        level: "error",
        emit: (event: unknown) => {
          const text = JSON.stringify(event)
          if (text.includes('"level":"error"') || text.includes('"level":50')) errors.push(text)
        },
      },
    })
  } catch (error) {
    globalThis.fetch = originalFetch
    if (existing === undefined) await rm(home, { recursive: true, force: true })
    throw error
  }
  let closed = false
  const close = async (removeHome = true): Promise<void> => {
    if (closed) return
    closed = true
    await host.close().catch(() => undefined)
    globalThis.fetch = originalFetch
    if (removeHome) await rm(home, { recursive: true, force: true }).catch(() => undefined)
  }
  try {
    const session = await host.sessions.create({ location: { directory: project }, agent: "build" })
    await host.sessions.prompt({ sessionID: session.id, text: ACTIVATION, delivery: "queue", resume: false })
    const servers = await waitForActivation(host, project, errors)
    const existingCredentials = (await host.credential.list()) as readonly { readonly integrationID?: string }[]
    for (const server of servers) {
      if (existingCredentials.some((entry) => entry.integrationID === server.integrationID)) continue
      const work = server.name === "github-work"
      const alias = work ? "work" : "personal"
      try {
        await host.credential.create({
          id: work ? "fixture-synthetic-work-credential" : "fixture-synthetic-personal-credential",
          integrationID: server.integrationID!,
          value: {
            type: "oauth",
            methodID: "github-token",
            refresh: "",
            access: runtime.credentials[alias]!,
            expires: 0,
            metadata: { tokenType: "Bearer", login: work ? "ana-work" : "ana-personal" },
          },
          activate: true,
        })
      } catch (error) {
        if (!String(error).includes("Credential already exists")) throw error
      }
    }
    const messages = (await host.message.list({ sessionID: session.id })) as { readonly data?: readonly { readonly type?: string }[] }
    if ((messages.data ?? []).some((message) => message.type === "assistant")) {
      throw new Error("activation started a model turn: an assistant message exists in the activation session")
    }
    return {
      host,
      runtime,
      home,
      project,
      errors,
      sessionID: session.id,
      servers,
      close,
    }
  } catch (error) {
    await close()
    throw error
  }
}

/** Run one RPC call with fresh fake permission answers from the fixture boundary, recording the full attempt order. */
export async function callFixtureRpc(
  world: FixtureHostWorld,
  method: string,
  input: Readonly<Record<string, unknown>>,
  options: { readonly rules?: readonly Readonly<Record<string, unknown>>[]; readonly probe?: SyntheticAskProbe; readonly sessionID?: string } = {},
): Promise<
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly code: string; readonly message: string }
> {
  const sessionID =
    options.sessionID ??
    (
      await world.host.sessions.create({
        location: { directory: world.project },
        agent: "build",
        permissions: options.rules ?? [],
      })
    ).id
  const probe = options.probe ?? "approval"
  let done = false
  const seen = new Set<string>()
  const loop = (async () => {
    while (!done) {
      let listed: unknown
      try {
        listed = await world.host.permission.list({ sessionID })
      } catch {
        break
      }
      const rows = Array.isArray(listed)
        ? listed
        : typeof listed === "object" && listed !== null && Array.isArray((listed as { data?: unknown }).data)
          ? ((listed as { data: unknown[] }).data)
          : []
      for (const raw of rows) {
        if (typeof raw !== "object" || raw === null) continue
        const request = raw as { readonly id?: unknown; readonly action?: unknown; readonly resources?: unknown }
        if (typeof request.id !== "string" || seen.has(request.id)) continue
        seen.add(request.id)
        const action = typeof request.action === "string" ? request.action : ""
        const resources = Array.isArray(request.resources) ? request.resources.filter((entry): entry is string => typeof entry === "string") : []
        const decision = await world.runtime.decideAsk({ action, resources, probe }, probe)
        try {
          await world.host.permission.reply({
            sessionID,
            requestID: request.id,
            decision: decision === "approve" ? "once" : "reject",
            ...(decision === "deny" ? { message: "The synthetic fixture denied this ask." } : {}),
          })
        } catch {
          // The host may already have removed the request after the call failed.
        }
      }
      if (!done) await new Promise((resolve) => setTimeout(resolve, 2))
    }
  })()
  world.runtime.beginCall(method, typeof input["account"] === "string" ? input["account"] : undefined)
  try {
    const answer = await world.host.rpc.call({
      rpcID: "github",
      method,
      input: { sessionID, input },
      location: { directory: world.project },
    })
    return { ok: true, output: answer?.output }
  } catch (cause) {
    const error = cause as { type?: string; message?: string; data?: { code?: string } }
    return { ok: false, code: error.data?.code ?? error.type ?? "UNAVAILABLE", message: error.message ?? String(cause) }
  } finally {
    done = true
    await loop.catch(() => undefined)
    world.runtime.endCall()
  }
}

/** Pack once and unpack the exact entry a consumer receives, checking the bytes against the repository bundle. */
export async function packFixtureEntry(root: string): Promise<{ packageRoot: string; cleanup: () => Promise<void>; sha256: string; bytes: number }> {
  const { execFileSync } = await import("node:child_process")
  const { createHash } = await import("node:crypto")
  const packRoot = await mkdtemp(join(tmpdir(), "github-fixture-pack-"))
  const output = execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", packRoot], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  })
  const packed = JSON.parse(output)[0] as { filename?: unknown }
  if (typeof packed.filename !== "string") throw new Error("npm pack named no tarball")
  const extract = join(packRoot, "unpacked")
  await mkdir(extract)
  execFileSync("tar", ["-xzf", join(packRoot, packed.filename), "-C", extract], { stdio: ["ignore", "pipe", "pipe"] })
  const packageRoot = join(extract, "package")
  await mkdir(join(packageRoot, "node_modules"))
  await symlink(join(root, "node_modules", "@opencode"), join(packageRoot, "node_modules", "@opencode"), "dir")
  const packedEntry = readFileSync(join(packageRoot, "dist", "index.js"))
  const builtEntry = readFileSync(join(root, "dist", "index.js"))
  if (!packedEntry.equals(builtEntry)) throw new Error("the packed dist/index.js bytes differ from the repository bundle")
  return {
    packageRoot,
    sha256: createHash("sha256").update(packedEntry).digest("hex"),
    bytes: packedEntry.byteLength,
    cleanup: async () => {
      await rm(packRoot, { recursive: true, force: true })
    },
  }
}
