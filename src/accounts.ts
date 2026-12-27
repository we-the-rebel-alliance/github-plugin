/**
 * The account wiring: several aliases through the contract's `accounts` module, one vendor MCP server per alias, and
 * the plugin's own sign-in methods on each alias's integration.
 *
 * GitHub's hosted MCP server serves github.com. One server per alias, named `github` for `default` and
 * `github-<alias>` otherwise, gives each alias its own OAuth credential and its own set of `github-<alias>_<tool>`
 * tools. The plugin replaces the server's generic OAuth method (GitHub has no dynamic client registration, so it cannot
 * succeed) with GitHub device flow and a fine-grained personal access token, and reads the alias's token from the same
 * integration for `api`, `events_list` and `probe`.
 *
 * A profile with a `host` names a GitHub Enterprise Server, which GitHub does not host an MCP server for. That alias
 * gets an integration of its own under the same name, with the same two sign-in methods; no MCP tools are registered
 * for it, and `api` is its tool. The contract's `accounts` mechanism is one per plugin, so this is the plugin's own
 * extension of the `mcp` mechanism for a provider whose server is not hosted for every host it serves.
 */
import type { Plugin } from "@opencode/plugin"
import {
  accountLabel,
  accountName,
  accountsOf,
  createDynamicAccountsManager,
  oauthClientOptions,
  redactReason,
  type AccountProfile,
  type AccountSignal,
  type AccountStorage,
  type DynamicAccountAddInput,
  type DynamicAccountAddOutput,
  type DynamicAccountRemoveInput,
  type DynamicAccountRemoveOutput,
  type DynamicAccountResult,
  type DynamicAccountsContext,
  type OAuthClientOptions,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { Credential } from "./provider/client.ts"
import type { Fetch } from "./provider/api.ts"
import { endpointsFor, MCP_URL } from "./provider/endpoints.ts"
import { fetchVerifiedUser, signInStep } from "./provider/identity.ts"
import { isOwnMethod, signIn, type IntegrationEditor } from "./provider/sign-in.ts"
import { ownerOf } from "./provider/events.ts"
import { isRepository, normalizeRepositories } from "./repositories.ts"

/** The three access levels the contract defines. */
const ACCESS = ["all", "ask-changes", "read-only"] as const
export type Access = (typeof ACCESS)[number]

/** GitHub's documented toolsets, including the ones only the remote server offers. */
export const TOOLSETS = [
  "context",
  "actions",
  "code_quality",
  "code_security",
  "copilot",
  "copilot_issue_intents",
  "copilot_spaces",
  "dependabot",
  "discussions",
  "gists",
  "git",
  "github_support_docs_search",
  "governance",
  "issues",
  "labels",
  "notifications",
  "orgs",
  "projects",
  "pull_requests",
  "repos",
  "secret_protection",
  "security_advisories",
  "stargazers",
  "users",
] as const
type Toolset = (typeof TOOLSETS)[number]

/** Every read-only toolset the default scopes (`repo read:org`) cover. */
export const DEFAULT_TOOLSETS: readonly Toolset[] = [
  "context",
  "repos",
  "issues",
  "pull_requests",
  "users",
  "actions",
  "git",
  "labels",
  "code_quality",
  "code_security",
  "secret_protection",
  "dependabot",
  "security_advisories",
  "discussions",
  "orgs",
]
const DEFAULT_SCOPES: readonly string[] = ["repo", "read:org"]

const CLIENT_ID = /^[A-Za-z0-9._-]{1,100}$/
const APP_SLUG = /^[a-z0-9]([a-z0-9-]{0,98}[a-z0-9])?$/
const SCOPE = /^[a-z][a-z0-9_:.-]{0,63}$/
const HOST = /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+(:[0-9]{1,5})?$/

interface AccountOverride {
  readonly host?: string
  readonly access?: Access
  readonly toolsets?: readonly Toolset[]
  readonly repositories?: readonly string[]
}

/** The plugin's options, after the checks the manifest's JSON Schema also states. */
export interface Options {
  readonly access: Access
  readonly accounts: Readonly<Record<string, AccountOverride>>
  readonly allowUntestedHost: boolean
  readonly toolsets: readonly Toolset[]
  readonly repositories?: readonly string[]
  readonly lockdown: boolean
  readonly clientId?: string
  readonly appSlug?: string
  readonly scopes: readonly string[]
  readonly oauth?: OAuthClientOptions
}

const optionsError: (detail: string) => never = (detail) => {
  throw new Error(`OPTIONS_INVALID: ${detail}. Next step: fix the plugin's options in opencode.json.`)
}

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** Read and check the plugin's options. Unknown keys and wrong types are OPTIONS_INVALID, never a silent default. */
export function loadOptions(raw: unknown): Options {
  if (raw === undefined || raw === null) raw = {}
  if (!plain(raw)) return optionsError("the plugin's options must be an object")
  const known = new Set(["access", "accounts", "allowUntestedHost", "toolsets", "repositories", "lockdown", "clientId", "appSlug", "scopes", "oauth"])
  for (const key of Object.keys(raw)) if (!known.has(key)) optionsError(`"${key}" is not an option of this plugin`)

  const access = raw["access"] ?? "all"
  if (typeof access !== "string" || !(ACCESS as readonly string[]).includes(access)) optionsError(`access must be one of ${ACCESS.join(", ")}`)

  const allowUntestedHost = raw["allowUntestedHost"] ?? false
  if (typeof allowUntestedHost !== "boolean") optionsError("allowUntestedHost must be true or false")

  const lockdown = raw["lockdown"] ?? false
  if (typeof lockdown !== "boolean") optionsError("lockdown must be true or false")

  let clientId: string | undefined
  const rawClientId = raw["clientId"]
  if (rawClientId !== undefined) {
    if (typeof rawClientId !== "string" || !CLIENT_ID.test(rawClientId)) optionsError("clientId must be an OAuth App or GitHub App client ID")
    clientId = rawClientId
  }
  let appSlug: string | undefined
  const rawAppSlug = raw["appSlug"]
  if (rawAppSlug !== undefined) {
    if (typeof rawAppSlug !== "string" || !APP_SLUG.test(rawAppSlug)) optionsError("appSlug must be a GitHub App's URL name")
    appSlug = rawAppSlug
  }

  const rawScopes = raw["scopes"] ?? DEFAULT_SCOPES
  if (!Array.isArray(rawScopes) || rawScopes.length === 0) optionsError("scopes must be a non-empty list of GitHub OAuth scopes")
  const scopes: string[] = []
  for (const scope of rawScopes) {
    if (typeof scope !== "string" || !SCOPE.test(scope)) optionsError("each scope must be a GitHub OAuth scope name such as repo or read:org")
    if (!scopes.includes(scope)) scopes.push(scope)
  }

  const rawToolsets = raw["toolsets"] ?? DEFAULT_TOOLSETS
  if (!Array.isArray(rawToolsets) || rawToolsets.length === 0) optionsError("toolsets must be a non-empty list")
  const toolsets: Toolset[] = []
  for (const toolset of rawToolsets) {
    if (typeof toolset !== "string" || !(TOOLSETS as readonly string[]).includes(toolset)) optionsError(`"${String(toolset)}" is not a GitHub toolset`)
    if (!toolsets.includes(toolset as Toolset)) toolsets.push(toolset as Toolset)
  }

  const parseRepositories = (raw: unknown, where: string): string[] => {
    if (!Array.isArray(raw) || raw.length === 0) optionsError(`${where} must be a non-empty list of owner/repo values`)
    for (const entry of raw) {
      if (!isRepository(entry)) optionsError(`${where} must hold owner/repo values such as example/work`)
    }
    return normalizeRepositories(raw)
  }

  const repositories = raw["repositories"] === undefined ? undefined : parseRepositories(raw["repositories"], "repositories")

  const rawAccounts = raw["accounts"] ?? {}
  if (!plain(rawAccounts)) optionsError("accounts must be a map of alias to profile")
  const accounts: Record<string, AccountOverride> = {}
  const accountFields = new Set(["host", "access", "toolsets", "repositories"])
  for (const [alias, profile] of Object.entries(rawAccounts)) {
    if (!plain(profile)) optionsError(`accounts.${alias} must be an object`)
    for (const key of Object.keys(profile)) if (!accountFields.has(key)) optionsError(`accounts.${alias}.${key} is not a profile field`)
    const host = profile["host"]
    if (host !== undefined && (typeof host !== "string" || !HOST.test(host))) optionsError(`accounts.${alias}.host must be a host name such as github.example.com`)
    if (host !== undefined && /^(.*\.)?github\.com(:[0-9]+)?$/i.test(host)) optionsError(`accounts.${alias}.host is github.com by default; leave it out`)
    if (host !== undefined && /\.ghe\.com(:[0-9]+)?$/i.test(host)) optionsError(`accounts.${alias}.host: GHE.com data residency is not supported yet`)
    const aliasAccess = profile["access"]
    if (aliasAccess !== undefined && (typeof aliasAccess !== "string" || !(ACCESS as readonly string[]).includes(aliasAccess))) {
      optionsError(`accounts.${alias}.access must be one of ${ACCESS.join(", ")}`)
    }
    let aliasToolsets: Toolset[] | undefined
    const rawAliasToolsets = profile["toolsets"]
    if (rawAliasToolsets !== undefined) {
      if (!Array.isArray(rawAliasToolsets) || rawAliasToolsets.length === 0) optionsError(`accounts.${alias}.toolsets must be a non-empty list`)
      aliasToolsets = []
      for (const toolset of rawAliasToolsets) {
        if (typeof toolset !== "string" || !(TOOLSETS as readonly string[]).includes(toolset)) optionsError(`"${String(toolset)}" is not a GitHub toolset`)
        if (!aliasToolsets.includes(toolset as Toolset)) aliasToolsets.push(toolset as Toolset)
      }
    }
    const aliasRepositories = profile["repositories"] === undefined ? undefined : parseRepositories(profile["repositories"], `accounts.${alias}.repositories`)
    accounts[alias] = {
      ...(host === undefined ? {} : { host }),
      ...(aliasAccess === undefined ? {} : { access: aliasAccess as Access }),
      ...(aliasToolsets === undefined ? {} : { toolsets: aliasToolsets }),
      ...(aliasRepositories === undefined ? {} : { repositories: aliasRepositories }),
    }
  }

  const oauthChecked = oauthClientOptions(raw)
  if (!oauthChecked.ok) return optionsError(oauthChecked.problems.join("; "))

  return {
    access: access as Access,
    accounts,
    allowUntestedHost,
    toolsets,
    ...(repositories === undefined ? {} : { repositories }),
    lockdown,
    ...(clientId === undefined ? {} : { clientId }),
    ...(appSlug === undefined ? {} : { appSlug }),
    scopes,
    ...(oauthChecked.value === undefined ? {} : { oauth: oauthChecked.value }),
  }
}

/** The alias's integration or server name: `github` for `default`, `github-<alias>` otherwise. */
export function accountServerName(alias: string): string {
  return accountName("github", alias)
}

/** The alias's GitHub Enterprise host, or undefined on github.com. */
export function hostOf(options: Options, alias: string): string | undefined {
  return options.accounts[alias]?.host
}

/** The repositories the alias's methods may touch, or undefined when the account is not repository-restricted. */
export function repositoriesFor(options: Options, alias: string): readonly string[] | undefined {
  return options.accounts[alias]?.repositories ?? options.repositories
}

/** The effective access level for one account alias: its profile override, or the top-level access level. */
export function accessFor(options: Options, alias: string): Access {
  return options.accounts[alias]?.access ?? options.access
}

/** The MCP server config for one github.com alias, applying per-alias `access` and `toolsets` overrides. */
function serverConfig(options: Options, account: AccountProfile): Record<string, unknown> {
  const override = (account.profile ?? options.accounts[account.alias]) as AccountOverride | undefined
  const toolsets = override?.toolsets ?? options.toolsets
  const access = override?.access ?? options.access
  return {
    type: "remote",
    url: MCP_URL,
    // GitHub's hosted MCP server advertises neither DCR nor CIMD; generic OAuth stays empty and the plugin attaches
    // GitHub device flow or a fine-grained personal access token instead of forwarding options.oauth.
    oauth: {},
    headers: {
      "X-MCP-Toolsets": toolsets.join(","),
      // The server is read-only only when this alias's access level is read-only.
      "X-MCP-Readonly": String(access === "read-only"),
      ...(options.lockdown ? { "X-MCP-Lockdown": "true" } : {}),
    },
  }
}

/** One alias's sign-in, resolved when a handler runs; status reads `state` instead. */
interface AccountCredentials {
  read(alias: string, signal?: AbortSignal | undefined): Promise<Credential>
  state(alias: string): Promise<AccountSignal>
}

/** The account wiring a handler runtime holds. */
export interface AccountWiring extends AccountCredentials {
  readonly accounts: readonly AccountProfile[]
  /** Add a dynamic account alias at runtime, persisting under `accounts.dynamic.v1` and reloading registrations. */
  add?(input?: DynamicAccountAddInput): Promise<DynamicAccountResult<DynamicAccountAddOutput>>
  /** Remove one dynamic account alias at runtime without disturbing sibling accounts. */
  remove?(input: DynamicAccountRemoveInput): Promise<DynamicAccountResult<DynamicAccountRemoveOutput>>
  /** Live repository ceiling for an account alias (static or dynamic), or undefined when unrestricted. */
  repositories?(alias: string): readonly string[] | undefined
  /** Live effective access level for an account alias (static or dynamic). */
  access?(alias: string): Access
  /** What registering the servers and attaching the sign-in methods could not do, read by status. */
  problems(): readonly string[]
  /** Record that GitHub rejected an alias's credential, so /mcps (or /connect for local integrations) and status say so. */
  mark(alias: string, reason: string): Promise<void>
  /** Clear a recorded rejection after a call GitHub accepted. */
  clear(alias: string): Promise<void>
  dispose(): Promise<void>
}

/** The reason an alias gives while OpenCode still connects its MCP server. */
export const STILL_CONNECTING = "the server is still connecting"

const signInFailure = (what: string, next: string) => new SourceError({ code: "NEEDS_SIGN_IN", what, next })

/** Calls `handle` for each event of `types` until `signal` aborts or the stream ends. */
async function forEachEvent(
  subscribe: Plugin.Context["event"]["subscribe"],
  types: readonly "integration.updated"[],
  signal: AbortSignal,
  handle: () => void,
): Promise<void> {
  const iterator = subscribe({ types, signal })[Symbol.asyncIterator]()
  let stop = () => {}
  const aborted = new Promise<undefined>((resolve) => {
    stop = () => resolve(undefined)
  })
  signal.addEventListener("abort", stop, { once: true })
  try {
    while (!signal.aborted) {
      // Waiting on the abort too: a pending next() is not guaranteed to settle on return().
      const result = await Promise.race([iterator.next(), aborted])
      if (!result || result.done) return
      handle()
    }
  } finally {
    signal.removeEventListener("abort", stop)
    void iterator.return?.()?.catch(() => undefined)
  }
}

/** Waits `ms`, or less if `signal` aborts first. Never rejects. */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener("abort", done, { once: true })
  })
}

const STARTUP_POLL_MS = 250
const STARTUP_WINDOW_MS = 10_000
const RESUBSCRIBE_MS = 5_000

interface RegisterRequest {
  readonly manifest: Manifest
  readonly options: Options
  /** The HTTP transport for credential identity checks; tests pass a synthetic fake. */
  readonly fetch?: Fetch
}

/** Minimal narrowed context hooks needed for dynamic account registration and reload. */
type AccountsHostContext = Plugin.Context & {
  readonly storage: Plugin.Context["storage"]
  readonly mcp: Plugin.Context["mcp"] & { readonly reload?: (() => Promise<unknown>) | undefined }
  readonly integration: Plugin.Context["integration"] & { readonly reload?: (() => Promise<unknown>) | undefined }
}

/** Whether a profile uses its own integration without a hosted MCP server. */
function isLocalProfile(options: Options, profile: AccountOverride | undefined): boolean {
  return profile?.host !== undefined || (profile?.repositories ?? options.repositories) !== undefined
}

/**
 * Register every static and dynamic alias, then attach the sign-in methods to each alias's integration. Returns the
 * wiring handlers use (including live `accounts`, `add`, and `remove`) and a disposer; a registration or attach failure
 * is recorded in `problems` and never takes the plugin down.
 */
export async function registerGithubAccounts(ctx: AccountsHostContext, request: RegisterRequest): Promise<AccountWiring> {
  const { manifest, options } = request
  const send: Fetch = request.fetch ?? ((url, init) => fetch(url, init))
  const oauthChecked = oauthClientOptions(options as unknown as Record<string, unknown>)
  if (!oauthChecked.ok) return optionsError(oauthChecked.problems.join("; "))
  const plan = accountsOf(manifest, options as unknown as Record<string, unknown>)
  if (!plan.ok) return optionsError(plan.problems.join("; "))
  const problems: string[] = []
  const stopped = new AbortController()

  const storage: AccountStorage = {
    get: (key) => ctx.storage.get(key),
    set: (key, value) => ctx.storage.set(key, value as Parameters<typeof ctx.storage.set>[1]),
  }

  let profilesSnapshot = (): readonly AccountProfile[] => plan.value.accounts
  const profileOf = (alias: string): AccountOverride | undefined => {
    const found = profilesSnapshot().find((account) => account.alias === alias)
    return (found?.profile ?? options.accounts[alias]) as AccountOverride | undefined
  }
  const hostFor = (alias: string): string | undefined => profileOf(alias)?.host
  const reposFor = (alias: string): readonly string[] | undefined => profileOf(alias)?.repositories ?? options.repositories
  const accessOf = (alias: string): Access => profileOf(alias)?.access ?? options.access
  const localFor = (alias: string): boolean => isLocalProfile(options, profileOf(alias))
  const localServerNames = (): Set<string> => {
    const names = new Set<string>()
    for (const account of profilesSnapshot()) {
      if (isLocalProfile(options, account.profile as AccountOverride | undefined)) names.add(accountServerName(account.alias))
    }
    return names
  }

  // Enterprise and repository-restricted aliases get their own integration instead of a hosted MCP server, so wrap
  // the MCP transform passed to the dynamic accounts manager to skip those server names while forwarding every
  // unrestricted github.com alias and every removal unchanged.
  const dynamicContext: DynamicAccountsContext = {
    storage,
    integration: {
      transform: (callback) => ctx.integration.transform(callback as Parameters<Plugin.Context["integration"]["transform"]>[0]),
      ...(ctx.integration.reload === undefined ? {} : { reload: () => ctx.integration.reload!() }),
    },
    mcp: {
      transform: async (callback) => {
        const localNames = localServerNames()
        const sets: Array<[string, Record<string, unknown>]> = []
        const removes: string[] = []
        const collector = {
          set(name: string, config: Record<string, unknown>) {
            if (!localNames.has(name)) sets.push([name, config])
          },
          remove(name: string) {
            removes.push(name)
          },
        }
        callback(collector)
        if (sets.length === 0 && removes.length === 0) return { dispose: async () => undefined }
        return ctx.mcp.transform((raw) => {
          const editor = raw as { set(name: string, config: Record<string, unknown>): void; remove?(name: string): void }
          for (const [name, config] of sets) editor.set(name, config)
          for (const name of removes) editor.remove?.(name)
        })
      },
      ...(ctx.mcp.reload === undefined ? {} : { reload: () => ctx.mcp.reload!() }),
    },
  }

  const manager = createDynamicAccountsManager(dynamicContext, {
    manifest,
    options: options as unknown as Record<string, unknown>,
    server: (account) => (isLocalProfile(options, account.profile as AccountOverride | undefined) ? {} : serverConfig(options, account)),
  })
  profilesSnapshot = () => manager.profiles()
  const registered = await manager.sync()
  problems.push(...registered.problems)

  const targetsOf = (): { alias: string; name: string; create: boolean }[] =>
    manager.profiles().map((account) => ({
      alias: account.alias,
      name: accountServerName(account.alias),
      create: isLocalProfile(options, account.profile as AccountOverride | undefined),
    }))

  const aliasGenerations = new Map<string, number>()
  const generationOf = (alias: string): number => aliasGenerations.get(alias) ?? 0
  const bumpGeneration = (alias: string): number => {
    const next = generationOf(alias) + 1
    aliasGenerations.set(alias, next)
    return next
  }

  const attached = new Map<string, { id: string; generation: number; dispose: () => Promise<void> }>()

  /** The name a person chooses to sign the alias in: its MCP server in /mcps, or its own integration in /connect. */
  const serviceOf = (alias: string): string => (localFor(alias) ? accountLabel(manifest.plugin.title, alias) : accountServerName(alias))

  const attach = async (target: { alias: string; name: string; create: boolean }, id: string, expectedGeneration: number): Promise<void> => {
    const methods = signIn(
      {
        ...(options.clientId === undefined ? {} : { clientId: options.clientId }),
        scopes: options.scopes,
        endpoints: endpointsFor(hostFor(target.alias)),
        service: serviceOf(target.alias),
      },
      stopped.signal,
    )
    let applied = false
    const next = await ctx.integration.transform((editor: IntegrationEditor) => {
      if (!isCurrentTarget(target.alias, expectedGeneration)) return
      // A server's integration belongs to the server, and the host creates it after setup; an enterprise alias's own
      // integration is created here, on the first transform that names it.
      if (!target.create && editor.get(id) === undefined) return
      editor.update(id, (integration) => {
        integration.name = accountLabel(manifest.plugin.title, target.alias)
      })
      for (const method of editor.method.list(id)) {
        if (method.type === "oauth" && !isOwnMethod(method.id)) editor.method.remove(id, method)
      }
      methods.attach(editor, id)
      applied = true
    })
    if (!applied || !isCurrentTarget(target.alias, expectedGeneration)) {
      await next.dispose().catch(() => undefined)
      return
    }
    const previous = attached.get(target.alias)
    attached.set(target.alias, { id, generation: expectedGeneration, dispose: () => next.dispose() })
    await previous?.dispose()
  }

  const serverIntegration = async (name: string): Promise<string | undefined> => {
    try {
      return (await ctx.mcp.list()).data.find((server) => server.name === name)?.integrationID
    } catch {
      return undefined
    }
  }

  const connecting = async (name: string): Promise<boolean> => {
    try {
      return (await ctx.mcp.list()).data.find((server) => server.name === name)?.status?.status === "pending"
    } catch {
      return false
    }
  }

  const genericReturned = async (id: string): Promise<boolean> => {
    try {
      const { data } = await ctx.integration.get({ integrationID: id })
      return data.methods.some((method) => method.type === "oauth" && !isOwnMethod(method.id))
    } catch {
      return false
    }
  }

  const isActiveAlias = (alias: string): boolean => targetsOf().some((candidate) => candidate.alias === alias)
  const isCurrentTarget = (alias: string, expectedGeneration: number): boolean =>
    !stopped.signal.aborted && isActiveAlias(alias) && generationOf(alias) === expectedGeneration

  let checking: Promise<void> | undefined
  let again = false
  const check = async (): Promise<void> => {
    for (const target of targetsOf()) {
      if (stopped.signal.aborted) return
      const gen = generationOf(target.alias)
      const id = target.create ? target.name : await serverIntegration(target.name)
      if (id === undefined || !isCurrentTarget(target.alias, gen)) continue
      const held = attached.get(target.alias)
      if (held !== undefined && held.id === id && held.generation === gen && !(await genericReturned(id))) continue
      if (!isCurrentTarget(target.alias, gen)) continue
      try {
        await attach(target, id, gen)
        if (!isCurrentTarget(target.alias, gen)) {
          const stale = attached.get(target.alias)
          if (stale !== undefined && stale.generation === gen) {
            attached.delete(target.alias)
            await stale.dispose().catch(() => undefined)
          }
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        if (!problems.includes(reason)) problems.push(`accounts.${target.alias}: ${reason}`)
      }
    }
  }
  const schedule = (): Promise<void> => {
    if (checking) {
      again = true
      return checking
    }
    checking = (async () => {
      do {
        again = false
        if (!stopped.signal.aborted) await check().catch(() => undefined)
      } while (again)
    })().finally(() => {
      checking = undefined
    })
    return checking
  }

  const listen = (async () => {
    while (!stopped.signal.aborted) {
      await forEachEvent(ctx.event.subscribe, ["integration.updated"], stopped.signal, () => void schedule()).catch(() => undefined)
      if (!stopped.signal.aborted) void schedule()
      await delay(RESUBSCRIBE_MS, stopped.signal)
    }
  })()
  const startup = (async () => {
    const until = Date.now() + STARTUP_WINDOW_MS
    while (!stopped.signal.aborted && Date.now() < until) {
      await schedule()
      await delay(STARTUP_POLL_MS, stopped.signal)
    }
  })()

  const integrationFor = async (alias: string): Promise<string | undefined> => {
    if (localFor(alias)) return accountServerName(alias)
    return serverIntegration(accountServerName(alias))
  }

  type ConnectionInfo = Awaited<ReturnType<Plugin.Context["integration"]["connection"]["active"]>>
  type CredentialValue = Awaited<ReturnType<Plugin.Context["integration"]["connection"]["resolve"]>>

  const signInNext = (alias: string): string => signInStep(serviceOf(alias))

  const read = async (alias: string, signal?: AbortSignal): Promise<Credential> => {
    signal?.throwIfAborted()
    const id = await integrationFor(alias)
    if (id === undefined) {
      throw signInFailure(`the ${alias} account's GitHub server is not registered yet`, "Wait a moment, then read status; sign the account in if it stays unregistered.")
    }
    let connection: ConnectionInfo
    try {
      connection = await ctx.integration.connection.active(id)
    } catch {
      throw signInFailure(`the ${alias} account's sign-in could not be read`, signInNext(alias))
    }
    if (connection === undefined) throw signInFailure(`the ${alias} account is not signed in`, signInNext(alias))
    const reported = "status" in connection ? connection.status : undefined
    if (reported?.status === "needs_auth") throw signInFailure(reported.message || `the ${alias} account needs sign-in again`, signInNext(alias))
    let credential: CredentialValue
    try {
      credential = await ctx.integration.connection.resolve(connection)
    } catch {
      throw signInFailure(`GitHub rejected the saved sign-in for ${alias}`, signInNext(alias))
    }
    signal?.throwIfAborted()
    if (credential?.type !== "oauth") throw signInFailure(`the ${alias} account's connection holds no GitHub OAuth credential`, signInNext(alias))
    if (typeof credential.access !== "string" || credential.access === "") {
      throw signInFailure(`the ${alias} account's connection holds no GitHub token`, signInNext(alias))
    }
    const host = hostFor(alias)
    const endpoints = endpointsFor(host)
    // The current credential must prove its immutable numeric /user id and current login; metadata and labels are never
    // trusted as identity.
    const verified = await fetchVerifiedUser({
      token: credential.access,
      endpoints,
      service: serviceOf(alias),
      fetch: send,
      ...(signal === undefined ? {} : { signal }),
    })
    // A non-secret account revision binds the exact connection, credential, host, issuer, numeric id and current login.
    const held = typeof connection === "object" && connection !== null ? (connection as Record<string, unknown>) : {}
    const connectionID = typeof held["id"] === "string" ? held["id"] : typeof held["credentialID"] === "string" ? held["credentialID"] : ""
    const methodID = "methodID" in credential && typeof credential.methodID === "string" ? credential.methodID : ""
    const issuer = new URL(endpoints.web).origin
    const revision = [connectionID, methodID, verified.id, verified.login, host ?? "github.com", issuer].join("|")
    return {
      token: credential.access,
      id: verified.id,
      login: verified.login,
      issuer,
      revision,
      service: serviceOf(alias),
      ...(host === undefined ? {} : { host }),
    }
  }

  const aliasQueues = new Map<string, Promise<void>>()
  const serializeAlias = <T>(alias: string, task: () => Promise<T>): Promise<T> => {
    const previous = aliasQueues.get(alias) ?? Promise.resolve()
    const next = previous.then(task, task)
    const tail = next.then(
      () => undefined,
      () => undefined,
    )
    aliasQueues.set(alias, tail)
    return next.finally(() => {
      if (aliasQueues.get(alias) === tail) aliasQueues.delete(alias)
    })
  }

  const add = async (input?: DynamicAccountAddInput): Promise<DynamicAccountResult<DynamicAccountAddOutput>> => {
    const alias = typeof input?.alias === "string" ? input.alias : undefined
    const run = async (): Promise<DynamicAccountResult<DynamicAccountAddOutput>> => {
      const rawProfile = input?.profile
      if (rawProfile !== undefined && !plain(rawProfile)) {
        return {
          ok: false,
          code: "ACCOUNT_INVALID",
          what: "profile must be an object",
          next: "Pass a profile matching the manifest's profile schema.",
        }
      }
      const rawHost = rawProfile !== undefined && typeof rawProfile["host"] === "string" ? rawProfile["host"] : undefined
      if (rawHost !== undefined && /^(.*\.)?github\.com(:[0-9]+)?$/i.test(rawHost)) {
        return {
          ok: false,
          code: "ACCOUNT_INVALID",
          what: "profile.host is github.com by default; leave it out",
          next: "Omit host for github.com, or pass a GitHub Enterprise Server host name.",
        }
      }
      if (rawHost !== undefined && /\.ghe\.com(:[0-9]+)?$/i.test(rawHost)) {
        return {
          ok: false,
          code: "ACCOUNT_INVALID",
          what: "profile.host: GHE.com data residency is not supported yet",
          next: "Omit host for github.com, or pass a GitHub Enterprise Server host name.",
        }
      }
      const rawRepositories = rawProfile !== undefined ? rawProfile["repositories"] : undefined
      if (rawRepositories !== undefined && (!Array.isArray(rawRepositories) || rawRepositories.length === 0 || !rawRepositories.every((entry) => isRepository(entry)))) {
        return {
          ok: false,
          code: "ACCOUNT_INVALID",
          what: "profile.repositories must hold owner/repo values such as example/work",
          next: "Pass a non-empty list of owner/repo values without . or .. repository segments.",
        }
      }
      const result = await manager.add(input)
      if (!result.ok) return result
      bumpGeneration(result.value.alias)
      await schedule()
      if (localFor(result.value.alias)) {
        try {
          await ctx.integration.reload?.()
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          return { ok: true, value: { ...result.value, problems: [...result.value.problems, `accounts: integration reload failed: ${reason}`] } }
        }
      }
      return result
    }
    return alias === undefined ? run() : serializeAlias(alias, run)
  }

  const remove = async (input: DynamicAccountRemoveInput): Promise<DynamicAccountResult<DynamicAccountRemoveOutput>> => {
    const alias = typeof input?.alias === "string" ? input.alias : undefined
    const run = async (): Promise<DynamicAccountResult<DynamicAccountRemoveOutput>> => {
      const wasLocal = alias !== undefined && localFor(alias)
      const result = await manager.remove(input)
      if (!result.ok) return result
      bumpGeneration(result.value.alias)
      const held = attached.get(result.value.alias)
      if (held !== undefined) {
        attached.delete(result.value.alias)
        await held.dispose().catch(() => undefined)
      }
      if (wasLocal) {
        try {
          await ctx.integration.transform((editor) => {
            ;(editor as unknown as { remove?(id: string): void }).remove?.(result.value.name)
          })
          await ctx.integration.reload?.()
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          return { ok: true, value: { ...result.value, problems: [...result.value.problems, `accounts: integration reload failed: ${reason}`] } }
        }
      }
      return result
    }
    return alias === undefined ? run() : serializeAlias(alias, run)
  }

  return {
    get accounts() {
      return manager.profiles()
    },
    add,
    remove,
    repositories: reposFor,
    access: accessOf,
    problems: () => [...problems],
    read,
    async state(alias) {
      try {
        const credential = await read(alias)
        const owner = ownerOf(credential.id, credential.login, credential.host)
        if (!localFor(alias) && (await connecting(accountServerName(alias)))) return { state: "error", reason: STILL_CONNECTING, owner }
        return { state: "ready", owner }
      } catch (error) {
        if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") return { state: "needs_sign_in", reason: error.what }
        return { state: "error", reason: error instanceof Error ? error.message : String(error) }
      }
    },
    async mark(alias, reason) {
      const id = await integrationFor(alias)
      if (id === undefined) return
      try {
        const connection = await ctx.integration.connection.active(id)
        if (connection === undefined) return
        await ctx.integration.connection.status({ integrationID: id, connection, status: { status: "needs_auth", message: redactReason(reason) } })
      } catch {
        // A host that cannot record it still maps the failure; the next pull sees it.
      }
    },
    async clear(alias) {
      const id = await integrationFor(alias)
      if (id === undefined) return
      try {
        const connection = await ctx.integration.connection.active(id)
        if (connection === undefined || !("status" in connection) || connection.status === undefined) return
        await ctx.integration.connection.status({ integrationID: id, connection, status: undefined })
      } catch {
        // The status is a hint; a failure to clear it changes no call.
      }
    },
    async dispose() {
      stopped.abort()
      await Promise.all([listen, startup, checking])
      for (const held of attached.values()) await held.dispose().catch(() => undefined)
      attached.clear()
    },
  }
}
