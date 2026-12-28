/**
 * Host-neutral connector-token broker client for `mode: "broker"` accounts.
 *
 * Delegates token resolution to `@we-the-rebel-alliance/plugin-contract/credentials`'s `connectorToken(kind, options)`,
 * keeping OAuth client secrets and refresh tokens strictly outside the VM (`Symbol.for("opencode.plugin.connectorToken")`
 * or `OPENCODE_CONNECTOR_TOKEN_URL`). Never passes standalone `ctx.integration`, so broker mode refuses cleanly when the
 * host connector bridge is absent and never falls back to local credentials. Tokens are kept only in memory until
 * `expiresAt - 30s` and evicted immediately on `401`, `NEEDS_SIGN_IN`, `revoke` or `accounts_remove`.
 */
import {
  CONNECTOR_TOKEN_AUTH_ENV,
  CONNECTOR_TOKEN_URL_ENV,
  connectorToken,
  DEFAULT_CONNECTOR_TOKEN_SYMBOL,
  DEFAULT_RESOURCE_TOKEN_SYMBOL,
} from "@we-the-rebel-alliance/plugin-contract/credentials"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"

export const CONNECTOR_TOKEN_SYMBOL = DEFAULT_CONNECTOR_TOKEN_SYMBOL
export { CONNECTOR_TOKEN_AUTH_ENV, CONNECTOR_TOKEN_URL_ENV }

/** The honest status sentence surfaced when the administrator has not configured GitHub yet. */
export const ADMIN_NOT_CONFIGURED_REASON = "Your administrator has not set up GitHub yet."

const REFRESH_MARGIN_MS = 30_000
export const MAX_CACHE_ENTRIES = 256

const ADMIN_UNCONFIGURED_PATTERN =
  /not[_\s-]*configured|unconfigured|missing[_\s-]+connector|connector[_\s-]+not[_\s-]+found|no[_\s-]+oauth[_\s-]+client|has[_\s-]+not[_\s-]+set[_\s-]+up/i

const BROKER_HTTP_404_PATTERN = /(?:answered|status)\s+404\b/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export interface BrokerToken {
  readonly token: string
  readonly expiresAtMs?: number
}

export interface BrokerResolverOptions {
  readonly kind?: string
  readonly sessionID?: string
  readonly endpoint?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly fetch?: typeof globalThis.fetch
  readonly now?: () => number
  readonly scopes?: readonly string[]
  readonly forceRefresh?: boolean
}

function normalizeExpiryMs(
  expiresAt: number | undefined,
  expiresIn: number | undefined,
  nowMs: number,
): number | undefined {
  if (expiresAt !== undefined && Number.isFinite(expiresAt)) {
    return expiresAt > 1e12 ? expiresAt : expiresAt * 1000
  }
  if (expiresIn !== undefined && Number.isFinite(expiresIn)) {
    return nowMs + Math.max(0, Math.floor(expiresIn)) * 1000
  }
  return undefined
}

function hasBridgeSymbol(): boolean {
  try {
    const store = globalThis as unknown as Record<symbol, unknown>
    const direct = store[Symbol.for(DEFAULT_CONNECTOR_TOKEN_SYMBOL)]
    if (typeof direct === "function") return true
    if (isRecord(direct) && (typeof direct["connectorToken"] === "function" || typeof direct["token"] === "function")) {
      return true
    }
    const shared = store[Symbol.for(DEFAULT_RESOURCE_TOKEN_SYMBOL)]
    return isRecord(shared) && typeof shared["connectorToken"] === "function"
  } catch {
    return false
  }
}

/** True when a host connector-token endpoint or global bridge symbol is present. */
export function hasHostBroker(
  endpoint: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const url = endpoint?.trim() || env[CONNECTOR_TOKEN_URL_ENV]?.trim()
  return (url !== undefined && url !== "") || hasBridgeSymbol()
}

/** True when a broker refusal indicates the administrator has not configured the connector yet. */
export function isAdminUnconfiguredDetail(code: string, what: string): boolean {
  if (code === "NOT_CONFIGURED") return true
  if (code === "NEEDS_SIGN_IN") return ADMIN_UNCONFIGURED_PATTERN.test(what)
  if (code === "UNAVAILABLE") return BROKER_HTTP_404_PATTERN.test(what)
  return false
}

/** Resolve a short-lived GitHub access token for `alias` through `plugin-contract`'s `connectorToken`. */
export async function resolveBrokerToken(
  alias: string,
  method: string,
  options: BrokerResolverOptions = {},
  signal?: AbortSignal,
): Promise<BrokerToken> {
  const now = options.now ?? Date.now
  const env = options.env ?? process.env
  const kind = options.kind ?? "github"
  const scope = options.scopes !== undefined && options.scopes.length > 0 ? options.scopes.join(" ") : undefined

  if (!hasHostBroker(options.endpoint, env)) {
    throw new SourceError({
      code: "NEEDS_SIGN_IN",
      what: ADMIN_NOT_CONFIGURED_REASON,
      next: ADMIN_NOT_CONFIGURED_REASON,
    })
  }

  const result = await connectorToken(kind, {
    account: alias,
    ...(options.sessionID === undefined || options.sessionID === "" ? {} : { sessionID: options.sessionID }),
    ...(scope === undefined ? {} : { scope }),
    ...(options.scopes === undefined ? {} : { scopes: options.scopes }),
    ...(options.endpoint === undefined ? {} : { endpoint: options.endpoint }),
    env,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.forceRefresh === true ? { forceRefresh: true } : {}),
    ...(signal === undefined ? {} : { signal }),
  })

  if (!result.ok) {
    if (isAdminUnconfiguredDetail(result.code, result.what)) {
      throw new SourceError({
        code: "NEEDS_SIGN_IN",
        what: ADMIN_NOT_CONFIGURED_REASON,
        next: ADMIN_NOT_CONFIGURED_REASON,
      })
    }
    if (result.code === "NEEDS_SIGN_IN") {
      const what =
        result.what.trim() !== ""
          ? result.what
          : `${method} has no usable GitHub sign-in for the account "${alias}"`
      const next =
        result.next.trim() !== ""
          ? result.next
          : `Authorise GitHub for the account "${alias}" in your workspace connector settings, then try again.`
      throw new SourceError({ code: result.code, what, next })
    }
    throw new SourceError({ code: result.code, what: result.what, next: result.next })
  }

  const expiresAtMs = normalizeExpiryMs(result.value.expiresAt, result.value.expiresIn, now())
  return expiresAtMs === undefined
    ? { token: result.value.accessToken }
    : { token: result.value.accessToken, expiresAtMs }
}

export interface BrokerTokenCache {
  resolve(
    alias: string,
    method: string,
    signal?: AbortSignal,
    options?: { readonly forceRefresh?: boolean; readonly sessionID?: string },
  ): Promise<string>
  /** The cached token for this alias and session while still fresh (before `expiresAt - 30s`), or `undefined`. */
  current(alias: string, sessionID?: string): string | undefined
  invalidate(alias: string, sessionID?: string): void
}

function brokerCacheKey(alias: string, sessionID: string | undefined): string {
  return `${alias}\0${sessionID ?? ""}`
}

function isFresh(entry: BrokerToken, nowMs: number): boolean {
  return entry.expiresAtMs === undefined || nowMs + REFRESH_MARGIN_MS < entry.expiresAtMs
}

function capMap<K, V>(map: Map<K, V>, max: number): void {
  while (map.size > max) {
    const oldest = map.keys().next()
    if (oldest.done) break
    map.delete(oldest.value)
  }
}

function capSet<T>(set: Set<T>, max: number): void {
  while (set.size > max) {
    const oldest = set.values().next()
    if (oldest.done) break
    set.delete(oldest.value)
  }
}

/** In-memory cache of short-lived broker tokens per `(alias, sessionID)`, bounded by `expiresAtMs - 30s` and `MAX_CACHE_ENTRIES`. */
export function createBrokerTokenCache(options: {
  readonly endpointFor?: (alias: string) => string | undefined
  readonly kindFor?: (alias: string) => string | undefined
  readonly scopesFor?: (alias: string) => readonly string[] | undefined
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly fetch?: typeof globalThis.fetch
  readonly now?: () => number
} = {}): BrokerTokenCache {
  const cache = new Map<string, BrokerToken>()
  const invalidated = new Set<string>()
  const generations = new Map<string, number>()
  const aliasEpochs = new Map<string, number>()
  const keySeenAliasEpoch = new Map<string, number>()
  const now = options.now ?? Date.now

  const generationOf = (key: string) => generations.get(key) ?? 0
  const aliasEpochOf = (alias: string) => aliasEpochs.get(alias) ?? 0

  const prune = (nowMs: number) => {
    for (const [key, entry] of [...cache.entries()]) {
      if (!isFresh(entry, nowMs)) cache.delete(key)
    }
    capMap(cache, MAX_CACHE_ENTRIES)
    capSet(invalidated, MAX_CACHE_ENTRIES)
    capMap(generations, MAX_CACHE_ENTRIES)
    capMap(aliasEpochs, MAX_CACHE_ENTRIES)
    capMap(keySeenAliasEpoch, MAX_CACHE_ENTRIES)
  }

  return {
    current(alias, sessionID) {
      const nowMs = now()
      prune(nowMs)
      const key = brokerCacheKey(alias, sessionID)
      if (invalidated.has(key) || (keySeenAliasEpoch.get(key) ?? 0) < aliasEpochOf(alias)) {
        cache.delete(key)
        return undefined
      }
      const cached = cache.get(key)
      if (cached === undefined) return undefined
      if (!isFresh(cached, nowMs)) {
        cache.delete(key)
        return undefined
      }
      return cached.token
    },
    async resolve(alias, method, signal, callOptions) {
      const nowMs = now()
      prune(nowMs)
      const sessionID =
        callOptions?.sessionID !== undefined && callOptions.sessionID !== "" ? callOptions.sessionID : undefined
      const key = brokerCacheKey(alias, sessionID)
      const startGeneration = generationOf(key)
      const targetEpoch = aliasEpochOf(alias)
      const needsRefresh = invalidated.has(key) || (keySeenAliasEpoch.get(key) ?? 0) < targetEpoch
      const forceRefresh = callOptions?.forceRefresh === true || needsRefresh

      if (forceRefresh) {
        cache.delete(key)
      } else {
        const cached = cache.get(key)
        if (cached !== undefined) {
          if (isFresh(cached, nowMs)) return cached.token
          cache.delete(key)
        }
      }

      const endpoint = options.endpointFor?.(alias)
      const kind = options.kindFor?.(alias)
      const scopes = options.scopesFor?.(alias)
      const fresh = await resolveBrokerToken(
        alias,
        method,
        {
          ...(kind === undefined ? {} : { kind }),
          ...(sessionID === undefined ? {} : { sessionID }),
          ...(endpoint === undefined ? {} : { endpoint }),
          ...(options.env === undefined ? {} : { env: options.env }),
          ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
          ...(forceRefresh ? { forceRefresh: true } : {}),
          now,
          ...(scopes === undefined ? {} : { scopes }),
        },
        signal,
      )

      if (generationOf(key) !== startGeneration || aliasEpochOf(alias) !== targetEpoch) {
        throw new SourceError({
          code: "NEEDS_SIGN_IN",
          what: `the ${alias} account's sign-in changed while refreshing`,
          next: `Authorise GitHub for the account "${alias}" in your workspace connector settings, then try again.`,
        })
      }

      invalidated.delete(key)
      keySeenAliasEpoch.delete(key)
      keySeenAliasEpoch.set(key, targetEpoch)

      const resolvedNow = now()
      if (isFresh(fresh, resolvedNow)) {
        cache.delete(key)
        cache.set(key, fresh)
      } else {
        cache.delete(key)
      }
      prune(resolvedNow)
      return fresh.token
    },
    invalidate(alias, sessionID) {
      if (sessionID !== undefined && sessionID !== "") {
        const key = brokerCacheKey(alias, sessionID)
        cache.delete(key)
        const nextGen = generationOf(key) + 1
        generations.delete(key)
        generations.set(key, nextGen)
        invalidated.delete(key)
        invalidated.add(key)
        prune(now())
        return
      }
      const prefix = `${alias}\0`
      const nextEpoch = aliasEpochOf(alias) + 1
      aliasEpochs.delete(alias)
      aliasEpochs.set(alias, nextEpoch)
      for (const existing of [...cache.keys()]) {
        if (existing.startsWith(prefix)) cache.delete(existing)
      }
      for (const existing of [...invalidated]) {
        if (existing.startsWith(prefix)) invalidated.delete(existing)
      }
      prune(now())
    },
  }
}
