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
import { createBrokerTokenCache } from "./provider/broker.ts"
import { endpointsFor, MCP_URL } from "./provider/endpoints.ts"
import { fetchVerifiedUser, signInStep } from "./provider/identity.ts"
import { isOwnMethod, signIn, type IntegrationEditor } from "./provider/sign-in.ts"
import { ownerOf } from "./provider/events.ts"
import { isRepository, normalizeRepositories } from "./repositories.ts"

/** The three access levels the contract defines. */
const ACCESS = ["all", "ask-changes", "read-only"] as const
export type Access = (typeof ACCESS)[number]

/** How an account authenticates: OpenCode OAuth (device flow or PAT) or the host connector-token broker. */
const AUTH_MODES = ["oauth", "broker"] as const
export type AuthMode = (typeof AUTH_MODES)[number]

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
  readonly mode?: AuthMode
  readonly access?: Access
  readonly toolsets?: readonly Toolset[]
  readonly repositories?: readonly string[]
}

/** The plugin's options, after the checks the manifest's JSON Schema also states. */
export interface Options {
  readonly access: Access
  readonly mode: AuthMode
  readonly host?: string
  readonly connectorTokenEndpoint?: string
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

/** True for a loopback hostname where local plaintext HTTP is permitted. */
function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1"
}

/** Validate a host connector-token broker URL: `https:`, or loopback-only `http:`, with no credentials or fragment. */
function brokerUrlProblem(value: string): string | undefined {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return "must be a valid https: URL (or loopback http: URL)"
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "must use https: (or loopback http:)"
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) return "must use https: for non-loopback hosts"
  if (url.username !== "" || url.password !== "") return "must not carry embedded credentials"
  if (url.hash !== "") return "must not carry a fragment"
  return undefined
}

/** Validate a GitHub Enterprise Server host name from operator configuration. */
function checkEnterpriseHost(host: unknown, where: string): string | undefined {
  if (host === undefined) return undefined
  if (typeof host !== "string" || !HOST.test(host)) optionsError(`${where} must be a host name such as github.example.com`)
  if (/^(.*\.)?github\.com(:[0-9]+)?$/i.test(host)) optionsError(`${where} is github.com by default; leave it out`)
  if (/\.ghe\.com(:[0-9]+)?$/i.test(host)) optionsError(`${where}: GHE.com data residency is not supported yet`)
  return host
}

/** The profile fields `accounts_add` may accept at runtime (closed allow-list). */
const DYNAMIC_PROFILE_FIELDS = new Set(["access"])

/** Read and check the plugin's options. Unknown keys and wrong types are OPTIONS_INVALID, never a silent default. */
export function loadOptions(raw: unknown): Options {
  if (raw === undefined || raw === null) raw = {}
  if (!plain(raw)) return optionsError("the plugin's options must be an object")
  const known = new Set(["access", "mode", "host", "connectorTokenEndpoint", "accounts", "allowUntestedHost", "toolsets", "repositories", "lockdown", "clientId", "appSlug", "scopes", "oauth"])
  for (const key of Object.keys(raw)) if (!known.has(key)) optionsError(`"${key}" is not an option of this plugin`)

  const access = raw["access"] ?? "all"
  if (typeof access !== "string" || !(ACCESS as readonly string[]).includes(access)) optionsError(`access must be one of ${ACCESS.join(", ")}`)

  const mode = raw["mode"] ?? "oauth"
  if (typeof mode !== "string" || !(AUTH_MODES as readonly string[]).includes(mode)) optionsError(`mode must be one of ${AUTH_MODES.join(", ")}`)

  const host = checkEnterpriseHost(raw["host"], "host")

  let connectorTokenEndpoint: string | undefined
  const rawEndpoint = raw["connectorTokenEndpoint"]
  if (rawEndpoint !== undefined) {
    const problem = typeof rawEndpoint === "string" ? brokerUrlProblem(rawEndpoint) : "must be a string"
    if (problem !== undefined) optionsError(`connectorTokenEndpoint ${problem}`)
    connectorTokenEndpoint = (rawEndpoint as string).trim()
  }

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
  const accountFields = new Set(["host", "mode", "access", "toolsets", "repositories"])
  for (const [alias, profile] of Object.entries(rawAccounts)) {
    if (!plain(profile)) optionsError(`accounts.${alias} must be an object`)
    for (const key of Object.keys(profile)) if (!accountFields.has(key)) optionsError(`accounts.${alias}.${key} is not a profile field`)
    const aliasHost = checkEnterpriseHost(profile["host"], `accounts.${alias}.host`)
    const aliasMode = profile["mode"]
    if (aliasMode !== undefined && (typeof aliasMode !== "string" || !(AUTH_MODES as readonly string[]).includes(aliasMode))) {
      optionsError(`accounts.${alias}.mode must be one of ${AUTH_MODES.join(", ")}`)
    }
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
      ...(aliasHost === undefined ? {} : { host: aliasHost }),
      ...(aliasMode === undefined ? {} : { mode: aliasMode as AuthMode }),
      ...(aliasAccess === undefined ? {} : { access: aliasAccess as Access }),
      ...(aliasToolsets === undefined ? {} : { toolsets: aliasToolsets }),
      ...(aliasRepositories === undefined ? {} : { repositories: aliasRepositories }),
    }
  }

  const oauthChecked = oauthClientOptions(raw)
  if (!oauthChecked.ok) return optionsError(oauthChecked.problems.join("; "))

  return {
    access: access as Access,
    mode: mode as AuthMode,
    ...(host === undefined ? {} : { host }),
    ...(connectorTokenEndpoint === undefined ? {} : { connectorTokenEndpoint }),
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
  return options.accounts[alias]?.host ?? options.host
}

/** The effective authentication mode for one account alias: its static override or the top-level mode. */
export function modeOf(options: Options, alias: string): AuthMode {
  return options.accounts[alias]?.mode ?? options.mode ?? "oauth"
}

/** Ordered restrictiveness for access levels: lower rank is narrower. */
const ACCESS_RANK: Readonly<Record<Access, number>> = {
  "read-only": 0,
  "ask-changes": 1,
  all: 2,
}

interface FirstAccountBounds {
  readonly access: Access
  readonly toolsets: readonly Toolset[]
  readonly repositories?: readonly string[]
}

/** The first configured account's effective rights, used as both default and ceiling for added accounts. */
function firstAccountBounds(options: Options, staticAccounts: readonly AccountProfile[]): FirstAccountBounds {
  const first = staticAccounts[0]
  const profile = (first?.profile ?? (first === undefined ? undefined : options.accounts[first.alias])) as AccountOverride | undefined
  const repositories = profile?.repositories ?? options.repositories
  return {
    access: profile?.access ?? options.access,
    toolsets: profile?.toolsets ?? options.toolsets,
    ...(repositories === undefined ? {} : { repositories: normalizeRepositories(repositories) }),
  }
}

/** Resolve a dynamic account's effective profile, inheriting omitted rights from the first account and never widening past it. */
function boundDynamicProfile(bounds: FirstAccountBounds, profile: AccountOverride | undefined): AccountOverride {
  const access =
    profile?.access === undefined
      ? bounds.access
      : ACCESS_RANK[profile.access] > ACCESS_RANK[bounds.access]
        ? bounds.access
        : profile.access
  const allowedToolsets = new Set(bounds.toolsets)
  const narrowedToolsets = profile?.toolsets?.filter((toolset) => allowedToolsets.has(toolset))
  const toolsets =
    narrowedToolsets !== undefined && narrowedToolsets.length > 0 ? narrowedToolsets : bounds.toolsets
  let repositories: readonly string[] | undefined
  if (bounds.repositories === undefined) {
    repositories = profile?.repositories
  } else if (profile?.repositories === undefined) {
    repositories = bounds.repositories
  } else {
    const allowedRepos = new Set(bounds.repositories)
    const narrowedRepos = profile.repositories.filter((repo) => allowedRepos.has(repo))
    repositories = narrowedRepos.length > 0 ? narrowedRepos : bounds.repositories
  }
  return {
    ...profile,
    access,
    toolsets,
    ...(repositories === undefined ? {} : { repositories }),
  }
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
function serverConfig(options: Options, account: AccountProfile, resolved?: AccountOverride): Record<string, unknown> {
  const override = resolved ?? ((account.profile ?? options.accounts[account.alias]) as AccountOverride | undefined)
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

/** Options accepted when reading an alias's credential. */
export interface AccountReadOptions {
  readonly forceRefresh?: boolean | undefined
  readonly sessionID?: string | undefined
}

/** One alias's sign-in, resolved when a handler runs; status reads `state` instead. */
interface AccountCredentials {
  read(alias: string, signal?: AbortSignal | undefined, options?: AccountReadOptions | undefined): Promise<Credential>
  state(alias: string, options?: AccountReadOptions | undefined): Promise<AccountSignal>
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
  /** True when the account alias authenticates through the host connector-token broker. */
  isBroker?(alias: string): boolean
  /** What registering the servers and attaching the sign-in methods could not do, read by status. */
  problems(): readonly string[]
  /** Record that GitHub rejected an alias's credential, so /mcps (or /connect for local integrations) and status say so. */
  mark(alias: string, reason: string): Promise<void>
  /** Disconnect an alias, clearing any in-memory broker token and marking the account as needing sign-in. */
  revoke?(alias: string): Promise<void>
  /** Explicitly re-enable a revoked broker alias after re-authorisation. Never called by post-request clear(). */
  reauthorise?(alias: string): Promise<void>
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
  /** Optional HTTP transport for connector-token broker calls; defaults to `globalThis.fetch`. */
  readonly brokerFetch?: typeof globalThis.fetch
  /** Optional environment map for broker endpoint lookup; defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Optional clock for broker token expiry checks; defaults to `Date.now`. */
  readonly now?: () => number
}

/** Minimal narrowed context hooks needed for dynamic account registration and reload. */
type AccountsHostContext = Plugin.Context & {
  readonly storage: Plugin.Context["storage"]
  readonly mcp: Plugin.Context["mcp"] & { readonly reload?: (() => Promise<unknown>) | undefined }
  readonly integration: Plugin.Context["integration"] & { readonly reload?: (() => Promise<unknown>) | undefined }
}

/** Whether a profile uses its own integration without a hosted MCP server. */
function isLocalProfile(options: Options, profile: AccountOverride | undefined): boolean {
  const mode = profile?.mode ?? options.mode
  return mode === "broker" || (profile?.host ?? options.host) !== undefined || (profile?.repositories ?? options.repositories) !== undefined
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

  const staticAliases = new Set(plan.value.accounts.map((account) => account.alias))
  const firstBounds = firstAccountBounds(options, plan.value.accounts)
  const effectiveProfileOf = (alias: string, rawProfile: AccountOverride | undefined): AccountOverride | undefined =>
    staticAliases.has(alias) ? (rawProfile ?? options.accounts[alias]) : boundDynamicProfile(firstBounds, rawProfile)

  let profilesSnapshot = (): readonly AccountProfile[] => plan.value.accounts
  const profileOf = (alias: string): AccountOverride | undefined => {
    const found = profilesSnapshot().find((account) => account.alias === alias)
    return effectiveProfileOf(alias, found?.profile as AccountOverride | undefined)
  }
  const hostFor = (alias: string): string | undefined => profileOf(alias)?.host ?? options.host
  const modeFor = (alias: string): AuthMode => profileOf(alias)?.mode ?? options.mode
  const isBrokerAlias = (alias: string): boolean => modeFor(alias) === "broker"
  const reposFor = (alias: string): readonly string[] | undefined => profileOf(alias)?.repositories ?? options.repositories
  const accessOf = (alias: string): Access => profileOf(alias)?.access ?? options.access
  const localFor = (alias: string): boolean => isLocalProfile(options, profileOf(alias))
  const brokerCache = createBrokerTokenCache({
    endpointFor: () => options.connectorTokenEndpoint,
    kindFor: () => "github",
    scopesFor: () => options.scopes,
    env: request.env ?? process.env,
    ...(request.brokerFetch === undefined ? {} : { fetch: request.brokerFetch }),
    ...(request.now === undefined ? {} : { now: request.now }),
  })
  const revokedAliases = new Set<string>()
  const localServerNames = (): Set<string> => {
    const names = new Set<string>()
    for (const account of profilesSnapshot()) {
      const effective = effectiveProfileOf(account.alias, account.profile as AccountOverride | undefined)
      if (isLocalProfile(options, effective)) names.add(accountServerName(account.alias))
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
            // A local alias's server callback answers an empty config; skip it even while the profile snapshot is still
            // catching up to the account just added.
            if (!localNames.has(name) && Object.keys(config).length > 0) sets.push([name, config])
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
    server: (account) => {
      const effective = effectiveProfileOf(account.alias, account.profile as AccountOverride | undefined)
      return isLocalProfile(options, effective) ? {} : serverConfig(options, account, effective)
    },
  })
  profilesSnapshot = () => manager.profiles()
  const registered = await manager.sync()
  problems.push(...registered.problems)

  const targetsOf = (): { alias: string; name: string; create: boolean }[] =>
    manager.profiles().map((account) => ({
      alias: account.alias,
      name: accountServerName(account.alias),
      create: isLocalProfile(options, effectiveProfileOf(account.alias, account.profile as AccountOverride | undefined)),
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
    if (isBrokerAlias(target.alias)) {
      // Broker aliases hold no local PAT or device-flow credentials in OpenCode.
      const previous = attached.get(target.alias)
      attached.delete(target.alias)
      await previous?.dispose()
      return
    }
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

  const readBroker = async (alias: string, signal?: AbortSignal, callOptions?: AccountReadOptions): Promise<Credential> => {
    const assertStillUsable = () => {
      signal?.throwIfAborted()
      if (!isActiveAlias(alias)) {
        throw new SourceError({
          code: "ACCOUNT_UNKNOWN",
          what: `${alias} is not an account of github`,
          next: "Use one of the aliases in the plugin's accounts option.",
        })
      }
      if (revokedAliases.has(alias)) {
        throw signInFailure(
          `the ${alias} account was disconnected`,
          `Authorise GitHub for the account "${alias}" in your workspace connector settings, then try again.`,
        )
      }
    }
    assertStillUsable()
    const sessionID = callOptions?.sessionID
    const host = hostFor(alias)
    const endpoints = endpointsFor(host)
    const issuer = new URL(endpoints.web).origin
    const resolveAndVerify = async (forceRefresh: boolean): Promise<Credential> => {
      const token = await brokerCache.resolve(alias, "github", signal, {
        ...(forceRefresh ? { forceRefresh: true } : {}),
        ...(sessionID === undefined ? {} : { sessionID }),
      })
      assertStillUsable()
      const verified = await fetchVerifiedUser({
        token,
        endpoints,
        service: serviceOf(alias),
        fetch: send,
        ...(signal === undefined ? {} : { signal }),
      })
      assertStillUsable()
      const revision = ["broker", alias, verified.id, verified.login, host ?? "github.com", issuer].join("|")
      return {
        token,
        id: verified.id,
        login: verified.login,
        issuer,
        revision,
        service: serviceOf(alias),
        ...(host === undefined ? {} : { host }),
      }
    }
    try {
      return await resolveAndVerify(callOptions?.forceRefresh === true)
    } catch (error) {
      if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") {
        brokerCache.invalidate(alias, sessionID)
        if (callOptions?.forceRefresh === true) throw error
        // Only retry with forceRefresh when GitHub rejected a resolved token (not when the broker itself refused or alias was disconnected).
        if (!error.what.startsWith("GitHub rejected the saved sign-in")) throw error
        assertStillUsable()
        try {
          return await resolveAndVerify(true)
        } catch (retryError) {
          if (retryError instanceof SourceError && retryError.code === "NEEDS_SIGN_IN") {
            brokerCache.invalidate(alias, sessionID)
          }
          throw retryError
        }
      }
      throw error
    }
  }

  const read = async (alias: string, signal?: AbortSignal, callOptions?: AccountReadOptions): Promise<Credential> => {
    if (isBrokerAlias(alias)) return readBroker(alias, signal, callOptions)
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
      if (rawProfile !== undefined) {
        for (const key of Object.keys(rawProfile)) {
          if (!DYNAMIC_PROFILE_FIELDS.has(key)) {
            return {
              ok: false,
              code: "ACCOUNT_INVALID",
              what:
                key === "host"
                  ? "profile.host is not accepted by accounts_add"
                  : `profile.${key} is not accepted by accounts_add`,
              next:
                key === "host"
                  ? "Configure custom GitHub Enterprise hosts in top-level operator settings (options.host or options.accounts.<alias>.host)."
                  : "Pass only access in profile; toolsets and repositories are inherited from the first configured account.",
            }
          }
        }
      }
      const rawAccess = rawProfile !== undefined ? rawProfile["access"] : undefined
      if (rawAccess !== undefined && (typeof rawAccess !== "string" || !(ACCESS as readonly string[]).includes(rawAccess))) {
        return {
          ok: false,
          code: "ACCOUNT_INVALID",
          what: `profile.access must be one of ${ACCESS.join(", ")}`,
          next: `Omit access or pass one of ${ACCESS.join(", ")}.`,
        }
      }
      if (rawAccess !== undefined && ACCESS_RANK[rawAccess as Access] > ACCESS_RANK[firstBounds.access]) {
        return {
          ok: false,
          code: "ACCOUNT_INVALID",
          what: `profile.access "${rawAccess}" is wider than the first account's "${firstBounds.access}"`,
          next: `Omit access or pass "${firstBounds.access}" or narrower.`,
        }
      }
      const dynamicProfile: Record<string, unknown> = {
        access: (rawAccess as Access | undefined) ?? firstBounds.access,
      }
      const result = await manager.add({ ...(input ?? {}), profile: dynamicProfile })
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
      brokerCache.invalidate(result.value.alias)
      revokedAliases.delete(result.value.alias)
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
    isBroker: isBrokerAlias,
    problems: () => [...problems],
    read,
    async state(alias, callOptions) {
      try {
        const credential = await read(alias, undefined, callOptions)
        const owner = ownerOf(credential.id, credential.login, credential.host)
        if (!localFor(alias) && (await connecting(accountServerName(alias)))) return { state: "error", reason: STILL_CONNECTING, owner }
        return { state: "ready", owner }
      } catch (error) {
        if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") return { state: "needs_sign_in", reason: error.what }
        return { state: "error", reason: error instanceof Error ? error.message : String(error) }
      }
    },
    async mark(alias, reason) {
      if (isBrokerAlias(alias)) {
        brokerCache.invalidate(alias)
        return
      }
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
    async revoke(alias) {
      if (isBrokerAlias(alias)) {
        brokerCache.invalidate(alias)
        revokedAliases.add(alias)
        return
      }
      const id = await integrationFor(alias)
      if (id === undefined) return
      try {
        const connection = await ctx.integration.connection.active(id)
        if (connection === undefined) return
        await ctx.integration.connection.status({
          integrationID: id,
          connection,
          status: { status: "needs_auth", message: redactReason("GitHub sign-in revoked for this alias.") },
        })
      } catch {
        // A host that cannot record it still maps the failure; the next pull sees it.
      }
    },
    async reauthorise(alias) {
      if (!isBrokerAlias(alias)) return
      revokedAliases.delete(alias)
      brokerCache.invalidate(alias)
    },
    async clear(alias) {
      if (isBrokerAlias(alias)) {
        // Post-request clear() must never lift an explicit revoke() on a broker alias.
        return
      }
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
