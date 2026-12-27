// Sends one api call. Requests go only to the configured API base (uploads to the uploads
// base); the token goes only to those origins. Redirects are handled by hand: a change
// (any method but GET and HEAD) never follows one; a read follows one within the API base;
// a download also follows GitHub's redirects to its storage hosts (logs, artifacts and
// release assets), without the Authorization header. Results are capped for inline display.
import { createHash } from "node:crypto"
import { link, mkdir, open, readFile, realpath, rename, rm, stat } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Endpoints } from "./endpoints.ts"
import { installStep, isAppToken, ownerOf } from "./github-app.ts"
import { signInStep } from "./identity.ts"
import { permissionName } from "./token-permissions.ts"
import { graphqlKind, restKind, type Kind } from "./classify.ts"
import { assertRepositoryAllowed, repositoryOfPath } from "../repositories.ts"

export type Fetch = (url: string, init: RequestInit) => Promise<Response>

const API_VERSION = "2022-11-28"
/** Inline result cap, in bytes of JSON. */
const MAX_INLINE_BYTES = 100_000
/** Most bytes read from one response into memory; larger responses need download. */
const MAX_READ_BYTES = 10 * 1024 * 1024
/** Largest file upload accepts. */
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024
/** Largest file download saves; a bigger response is stopped and its partial file removed. */
const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024
const MAX_REDIRECTS = 5
const DEFAULT_MAX_PAGES = 10
const DEFAULT_MAX_ITEMS = 1000
const REDIRECTS = new Set([301, 302, 303, 307, 308])
const TRUST = "untrusted" as const

export type Accept = "json" | "diff" | "patch" | "raw" | "octet-stream"

const ACCEPT: Readonly<Record<Accept, string>> = {
  json: "application/vnd.github+json",
  diff: "application/vnd.github.diff",
  patch: "application/vnd.github.patch",
  raw: "application/vnd.github.raw+json",
  "octet-stream": "application/octet-stream",
}

export const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const
export type HttpMethod = (typeof METHODS)[number]

/** One REST call's input. Every field is already checked against the method's JSON Schema. */
interface RestInput {
  readonly method: HttpMethod
  readonly path: string
  readonly query?: Readonly<Record<string, string | number | boolean | readonly (string | number | boolean)[]>>
  readonly body?: unknown
  readonly accept?: Accept
  readonly paginate?: boolean
  readonly maxPages?: number
  readonly maxItems?: number
  readonly scope?: { readonly repositories: readonly string[] }
  readonly download?: { readonly path: string; readonly overwrite?: boolean }
  readonly upload?: { readonly path: string; readonly contentType: string }
}

/** One GraphQL call's input. */
interface GraphqlInput {
  readonly graphql: { readonly query: string; readonly variables?: Readonly<Record<string, unknown>> }
  readonly scope?: { readonly repositories: readonly string[] }
}

export type ApiInput = RestInput | GraphqlInput

/** What one call answers. `ok` is a 2xx status, and for GraphQL no errors: a 4xx is a result, not an exception. */
export interface ApiOutput {
  readonly ok: boolean
  readonly status: number
  readonly data?: unknown
  readonly contentType?: string
  readonly truncated: boolean
  readonly nextStep?: string
  readonly rateLimit?: { readonly limit: number; readonly remaining: number; readonly resetAt: string }
  readonly pagination?: { readonly pages: number; readonly items: number; readonly more: boolean }
  readonly download?: { readonly path: string; readonly bytes: number; readonly sha256: string }
  readonly trust: typeof TRUST
  /** Internal: true when GitHub answered with a primary or secondary rate limit. Stripped by provider.api(). */
  readonly rateLimited?: boolean
  /** Internal: whole seconds to wait before retrying, from Retry-After or X-RateLimit-Reset. Stripped by provider.api(). */
  readonly retryAfterSec?: number
  /** Internal: true when a 403 indicates a missing OAuth scope or token/App permission. Stripped by provider.api(). */
  readonly missingPermission?: boolean
}

/** Strips internal provider metadata so the public api tool output matches its declared schema. */
export function publicApiOutput(output: ApiOutput): ApiOutput {
  if (output.rateLimited === undefined && output.retryAfterSec === undefined && output.missingPermission === undefined) return output
  const { rateLimited: _rateLimited, retryAfterSec: _retryAfterSec, missingPermission: _missingPermission, ...rest } = output
  return rest
}

/** Upper bound for parsed retry delays (24 hours), preventing unsafe or unbounded wait values. */
const MAX_RETRY_AFTER_SEC = 86_400

const MONTHS: Readonly<Record<string, number>> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
}

// RFC 9110 §5.6.7 HTTP-date formats (all defined in GMT/UTC), plus ISO-8601 date-time with timezone offset.
const IMF_FIXDATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/
const RFC850_DATE = /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/
const ASCTIME_DATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) ( \d|\d{2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/
const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|([+-])(\d{2}):(\d{2}))$/

/** Builds a UTC timestamp only when every date/time component is valid and does not roll over. */
function strictUtcMs(year: number, month: number, day: number, hour: number, minute: number, second: number, ms = 0): number | undefined {
  if (month < 0 || month > 11 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return undefined
  const at = Date.UTC(year, month, day, hour, minute, second, ms)
  const check = new Date(at)
  if (
    !Number.isFinite(at) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return undefined
  }
  return at
}

function parseDateHeaderMs(trimmed: string, nowMs: number): number | undefined {
  const imf = IMF_FIXDATE.exec(trimmed)
  if (imf !== null) {
    const month = MONTHS[imf[2]!]
    return month === undefined ? undefined : strictUtcMs(Number(imf[3]), month, Number(imf[1]), Number(imf[4]), Number(imf[5]), Number(imf[6]))
  }
  const rfc850 = RFC850_DATE.exec(trimmed)
  if (rfc850 !== null) {
    const month = MONTHS[rfc850[2]!]
    if (month === undefined) return undefined
    const twoDigit = Number(rfc850[3])
    const nowYear = new Date(nowMs).getUTCFullYear()
    let year = Math.floor(nowYear / 100) * 100 + twoDigit
    if (year - nowYear > 50) year -= 100
    else if (nowYear - year > 50) year += 100
    return strictUtcMs(year, month, Number(rfc850[1]), Number(rfc850[4]), Number(rfc850[5]), Number(rfc850[6]))
  }
  const asctime = ASCTIME_DATE.exec(trimmed)
  if (asctime !== null) {
    const month = MONTHS[asctime[1]!]
    return month === undefined ? undefined : strictUtcMs(Number(asctime[6]), month, Number(asctime[2]!.trim()), Number(asctime[3]), Number(asctime[4]), Number(asctime[5]))
  }
  const iso = ISO_DATE_TIME.exec(trimmed)
  if (iso !== null) {
    const year = Number(iso[1])
    const month = Number(iso[2]) - 1
    const day = Number(iso[3])
    const hour = Number(iso[4])
    const minute = Number(iso[5])
    const second = iso[6] === undefined ? 0 : Number(iso[6])
    const ms = iso[7] === undefined ? 0 : Number(iso[7].padEnd(3, "0").slice(0, 3))
    const wall = strictUtcMs(year, month, day, hour, minute, second, ms)
    if (wall === undefined) return undefined
    if (iso[8] === "Z") return wall
    const offsetHour = Number(iso[10])
    const offsetMin = Number(iso[11])
    if (offsetHour > 23 || offsetMin > 59) return undefined
    const offsetMs = (offsetHour * 60 + offsetMin) * 60_000 * (iso[9] === "+" ? 1 : -1)
    return wall - offsetMs
  }
  return undefined
}

function clampRetryAfterSec(seconds: number): number | undefined {
  if (!Number.isFinite(seconds) || seconds < 0) return undefined
  const rounded = Math.ceil(seconds)
  const normalized = rounded === 0 ? 0 : rounded
  return Math.min(normalized, MAX_RETRY_AFTER_SEC)
}

/** Parses a Retry-After header (delta seconds or HTTP date) into a bounded non-negative whole number of seconds. */
export function parseRetryAfterSec(value: string | null, nowMs = Date.now()): number | undefined {
  if (value === null) return undefined
  const trimmed = value.trim()
  if (trimmed === "") return undefined
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return clampRetryAfterSec(Number(trimmed))
  const at = parseDateHeaderMs(trimmed, nowMs)
  if (at === undefined) return undefined
  return clampRetryAfterSec(Math.max(0, (at - nowMs) / 1000))
}

const RATE_LIMIT_MESSAGE = /secondary rate limit|api rate limit exceeded|abuse detection/i

/** Whether a GitHub response is a primary or secondary rate limit. */
function isRateLimitResponse(status: number, headers: Headers, data: unknown): boolean {
  if (status === 429) return true
  if (status !== 403) return false
  if (headers.get("x-ratelimit-remaining") === "0") return true
  if (headers.has("retry-after") && (headers.get("retry-after")?.trim() ?? "") !== "") return true
  const message = (data as { message?: unknown } | undefined)?.message
  return typeof message === "string" && RATE_LIMIT_MESSAGE.test(message)
}

/** Extracts rate-limit status and Retry-After / X-RateLimit-Reset wait seconds from a response. */
function rateLimitFrom(response: Response, data: unknown, nowMs: number): { rateLimited?: boolean; retryAfterSec?: number } {
  if (!isRateLimitResponse(response.status, response.headers, data)) return {}
  let retryAfterSec = parseRetryAfterSec(response.headers.get("retry-after"), nowMs)
  if (retryAfterSec === undefined && response.headers.get("x-ratelimit-remaining") === "0") {
    const rawReset = response.headers.get("x-ratelimit-reset")?.trim() ?? ""
    if (/^\d+(?:\.\d+)?$/.test(rawReset)) {
      const reset = Number(rawReset)
      if (Number.isFinite(reset) && reset > 0) retryAfterSec = clampRetryAfterSec(Math.max(0, reset - nowMs / 1000))
    }
  }
  return { rateLimited: true, ...(retryAfterSec !== undefined ? { retryAfterSec } : {}) }
}

/** Whether a non-rate-limited 403 indicates a missing OAuth scope, fine-grained PAT permission, or App permission. */
function isMissingPermission(response: Response, deps: CallDeps, data: unknown): boolean {
  if (response.status !== 403) return false
  if ((response.headers.get("x-github-sso")?.trim() ?? "") !== "") return false
  const message = (data as { message?: unknown } | undefined)?.message
  const said = (pattern: RegExp) => typeof message === "string" && pattern.test(message)
  const app = isAppToken(deps.token)
  const rawPermissions = response.headers.get("x-accepted-github-permissions")?.trim() ?? ""
  if (said(/not accessible by integration/i) || (app && rawPermissions !== "" && acceptedPermissions(rawPermissions).length > 0)) return true
  const accepted = scopes(response.headers.get("x-accepted-oauth-scopes"))
  const grantedHeader = response.headers.get("x-oauth-scopes")
  if (!app && grantedHeader !== null && accepted.length > 0 && !accepted.some((scope) => scopes(grantedHeader).includes(scope))) return true
  return said(/not accessible by personal access token/i)
}

export type CallDeps = {
  readonly token: string
  readonly endpoints: Endpoints
  /** The name /mcps or /connect shows for the sign-in: `github-work`, or `GitHub (work)`. */
  readonly service: string
  /** Whether device sign-in is offered (a clientId is set), so a token problem can point to it. */
  readonly deviceSignIn?: boolean
  /** The GitHub App's URL name, for the link that installs it. */
  readonly appSlug?: string
  readonly fetch: Fetch
  readonly signal?: AbortSignal
  /** The project folder; download and upload files must be inside it. */
  readonly root: string
  /** GitHub Enterprise Server: no hosted MCP tools, so next steps never name one. */
  readonly enterprise?: boolean
  /** The most bytes an answer may hold, whole: MAX_READ_BYTES, or what a caller that reads a source's own answer sets. */
  readonly maxReadBytes?: number
  /** The most bytes of one inline result: MAX_INLINE_BYTES, or what a caller that reads a source's own answer sets. */
  readonly maxInlineBytes?: number
  /** The repositories every hop of this call may touch; undefined when no repository ceiling is active. */
  readonly repositories?: ReadonlySet<string> | undefined
  /** Clock for parsing HTTP-date Retry-After headers; defaults to Date.now. */
  readonly now?: () => number
  /** Override redirect policy for REST reads; defaults to "api" for GET/HEAD and "never" for writes. */
  readonly follow?: Follow | undefined
}

/** How a request may follow redirects: never for a change; for a read, within the API base; a download also to storage hosts. */
type Follow = "never" | "api" | "storage"

/**
 * A REST call's target: the URL and the path sent. `path` is exactly the path sent, without the query.
 */
type RestTarget = { readonly url: URL; readonly path: string }

function invalid(what: string, next: string): SourceError {
  return new SourceError({ code: "INPUT_INVALID", what, next })
}

/** A write whose request may have reached GitHub: the outcome is uncertain and is never retried automatically. */
function uncertainWrite(what: string): SourceError {
  return new SourceError({
    code: "UNAVAILABLE",
    what: `The outcome of ${what} is uncertain because the request may have reached GitHub`,
    next: "Check GitHub before any new attempt; the plugin did not retry and will refuse to replay this plan.",
  })
}

/** Characters a path segment holds as themselves (RFC 3986 pchar); percent-encoding one only hides it. */
const PLAIN = /^[A-Za-z0-9\-._~!$&'()*+,;=:@]$/
/** Characters the URL parser would percent-encode in a path, encoded here first so nothing changes after the check. */
const URL_ENCODED = /[^!-~]|["<>`{}^]/gu

/** A path with every percent-encoding decoded, as often as it decodes (double encoding too). */
function decodedFully(path: string): string | undefined {
  let current = path
  for (let round = 0; round < 8; round++) {
    const next = current.replace(/%[0-9A-Fa-f]{2}/g, (hex) => String.fromCharCode(Number.parseInt(hex.slice(1), 16)))
    if (next === current) return current
    current = next
  }
  return undefined
}

/**
 * Builds the URL for a relative path on the API base (or the uploads base), and refuses
 * anything that could leave it or that the URL parser or GitHub would read as another path:
 * full URLs, `//`, `.` and `..` segments however they are encoded, an encoded plain character,
 * backslashes and control characters.
 */
export function restTarget(input: Pick<RestInput, "method" | "path" | "query" | "upload">, endpoints: Endpoints): RestTarget {
  const split = input.path.indexOf("?")
  const rawPath = split === -1 ? input.path : input.path.slice(0, split)
  const rawQuery = split === -1 ? "" : input.path.slice(split + 1)
  const wrong = (why: string) => invalid(`The path ${JSON.stringify(input.path.slice(0, 200))} ${why}`, "Pass a relative API path such as /repos/OWNER/REPO/pulls.")
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) throw wrong("must start with a single /")
  if (/[\s\\#%]|\p{Cc}/u.test(rawPath.replace(/%[0-9A-Fa-f]{2}/g, ""))) throw wrong("has characters a path cannot have")
  // A . or .. segment, also encoded (%2e, .%2e, %2E., %252e…) or behind an encoded / or \, is refused.
  const decoded = decodedFully(rawPath)
  if (decoded === undefined || decoded.split(/[/\\]/).some((segment) => segment === "." || segment === "..")) throw wrong("has a . or .. segment")
  let path: string
  try {
    path = rawPath
      .replace(/%[0-9A-Fa-f]{2}/g, (hex) => {
        const char = String.fromCharCode(Number.parseInt(hex.slice(1), 16))
        if (PLAIN.test(char)) throw wrong(`percent-encodes ${JSON.stringify(char)}; write it as itself`)
        return hex.toUpperCase()
      })
      .replace(URL_ENCODED, (char) => encodeURIComponent(char))
  } catch (error) {
    if (error instanceof SourceError) throw error
    throw wrong("has characters a path cannot have")
  }
  if (/^\/graphql\/?$/i.test(path)) {
    throw invalid("GraphQL calls do not go through method and path", "Pass { graphql: { query, variables } } instead.")
  }
  const base = new URL(input.upload ? endpoints.uploads : endpoints.api)
  const basePath = base.pathname.replace(/\/$/, "")
  const url = new URL(`${base.origin}${basePath}${path}`)
  // The URL parser must send exactly the checked path; anything it would rewrite is refused.
  if (url.origin !== base.origin || url.pathname !== `${basePath}${path}`) throw wrong("is not sent as written")
  for (const [key, value] of new URLSearchParams(rawQuery)) url.searchParams.append(key, value)
  for (const [key, value] of Object.entries(input.query ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(key, String(item))
  }
  return { url, path }
}

/** Whether a URL is on the API origin and under its base path (on GitHub Enterprise Server the web shares the origin). */
function onApiBase(url: URL, endpoints: Endpoints): boolean {
  const base = new URL(endpoints.api)
  const basePath = base.pathname.replace(/\/$/, "")
  return url.origin === base.origin && (url.pathname === basePath || url.pathname.startsWith(`${basePath}/`))
}

/** A redirect's target as a REST target on the API base, or undefined when it leaves the API host or base path. */
function apiTarget(next: URL, method: HttpMethod, endpoints: Endpoints): RestTarget | undefined {
  if (!onApiBase(next, endpoints)) return undefined
  const basePath = new URL(endpoints.api).pathname.replace(/\/$/, "")
  return restTarget({ method, path: `${next.pathname.slice(basePath.length) || "/"}${next.search}` }, endpoints)
}

/** Refuse any path outside the repository ceiling before the provider sends it. */
function assertScopedPath(allowed: ReadonlySet<string> | undefined, path: string, what: string): void {
  if (allowed === undefined) return
  const bare = path.split("?", 1)[0] ?? "/"
  const repo = repositoryOfPath(bare)
  if (repo === undefined) {
    throw new SourceError({
      code: "PERMISSION_DENIED",
      what: `${what} is not scoped to one repository and cannot be restricted to the repositories ceiling`,
      next: "Call a path under /repos/OWNER/REPO for an allowed repository.",
    })
  }
  assertRepositoryAllowed(allowed, repo.slug, what)
}

/** The relative API or uploads path a URL addresses, or undefined when it is outside those exact origins. */
function pathOfUrl(url: URL, endpoints: Endpoints): string | undefined {
  for (const base of [new URL(endpoints.api), new URL(endpoints.uploads)]) {
    const basePath = base.pathname.replace(/\/$/, "")
    if (url.origin !== base.origin) continue
    if (basePath !== "" && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) continue
    if (basePath === "" && !url.pathname.startsWith("/")) continue
    return `${url.pathname.slice(basePath.length) || "/"}${url.search}`
  }
  return undefined
}

/** Refuse a hop before fetching it when its exact host or repository cannot be proven inside the ceiling. */
function assertScopedUrl(allowed: ReadonlySet<string> | undefined, url: URL, endpoints: Endpoints, what: string): void {
  if (allowed === undefined) return
  const path = pathOfUrl(url, endpoints)
  if (path === undefined) {
    throw new SourceError({
      code: "PERMISSION_DENIED",
      what: `${what} leaves the GitHub API for ${url.host} and cannot be verified inside the repositories ceiling`,
      next: "Use a repository-scoped API path, or ask the person to remove the repositories ceiling.",
    })
  }
  assertScopedPath(allowed, path, what)
}

/** Resolves a download or upload path inside the project, following symbolic links. */
async function projectPath(root: string, path: string): Promise<{ absolute: string; relative: string }> {
  const realRoot = await realpath(root)
  const absolute = resolve(realRoot, path)
  // The nearest folder that exists decides where the path really goes.
  let existing = absolute
  while (!(await stat(existing).then(() => true, () => false))) existing = dirname(existing)
  const real = join(await realpath(existing), relative(existing, absolute))
  const inside = relative(realRoot, real)
  if (inside === "" || inside.startsWith(`..${sep}`) || inside === ".." || isAbsolute(inside)) {
    throw invalid(`The file ${JSON.stringify(path)} is outside the project`, "Use a path inside the project folder.")
  }
  return { absolute: real, relative: inside.split(sep).join("/") }
}

/** What a call does, for the access table and the plugin's own `changed` nudge. */
export function describeCall(input: ApiInput, endpoints: Endpoints): { readonly kind: Kind } {
  if ("graphql" in input) return { kind: graphqlKind(input.graphql.query) }
  const target = restTarget(input, endpoints)
  return { kind: input.upload ? "write" : restKind(input.method, target.path) }
}

export async function callRest(input: RestInput, target: RestTarget, deps: CallDeps): Promise<ApiOutput> {
  // The ceiling is enforced before reading an upload file or making any provider request.
  assertScopedPath(deps.repositories, target.path, `The ${input.method} ${target.path} request`)
  const accept = ACCEPT[input.accept ?? (input.download ? "octet-stream" : "json")]
  let body: string | Uint8Array | undefined
  const headers: Record<string, string> = { Accept: accept }
  if (input.upload) {
    const file = await projectPath(deps.root, input.upload.path)
    const size = (await stat(file.absolute)).size
    if (size > MAX_UPLOAD_BYTES) {
      throw new SourceError({ code: "TOO_LARGE", what: `The file ${file.relative} is ${size} bytes`, next: `Upload files up to ${MAX_UPLOAD_BYTES} bytes.` })
    }
    body = new Uint8Array(await readFile(file.absolute))
    headers["Content-Type"] = input.upload.contentType
  } else if (input.body !== undefined) {
    body = JSON.stringify(input.body)
    headers["Content-Type"] = "application/json"
  }

  const write = input.upload !== undefined || restKind(input.method, target.path) === "write"
  if (input.download) {
    const overwrite = input.download.overwrite === true
    const file = await downloadTarget(deps.root, input.download.path, overwrite)
    const response = await send(target.url, { method: input.method, headers, body }, deps, { follow: "storage", what: `the request for ${target.path}` })
    if (!response.ok) return finish(response, await readBody(response, input.method, deps.maxReadBytes), deps, target.path)
    const saved = await save(response, file, { overwrite, maxBytes: MAX_DOWNLOAD_BYTES })
    return { ...base(response), download: saved, truncated: false, trust: TRUST }
  }

  const follow: Follow = deps.follow ?? (input.method === "GET" || input.method === "HEAD" ? "api" : "never")
  const response = await send(target.url, { method: input.method, headers, body }, deps, { follow, what: `${input.method} ${target.path}`, write })
  let first: Body
  try {
    first = await readBody(response, input.method, deps.maxReadBytes)
  } catch (error) {
    if (write) throw uncertainWrite(`${input.method} ${target.path}`)
    throw error
  }
  if (!input.paginate || input.method !== "GET" || !response.ok) return finish(response, first, deps, target.path)

  // Pages: join arrays, or the one array of a list object such as { total_count, items }.
  const maxPages = input.maxPages ?? DEFAULT_MAX_PAGES
  const maxItems = input.maxItems ?? DEFAULT_MAX_ITEMS
  let data = first.data
  let pages = 1
  let last = response
  let next = nextLink(response, deps.endpoints, target.path, deps.repositories)
  while (next && pages < maxPages && itemCount(data) < maxItems) {
    const page = await send(next.url, { method: "GET", headers }, deps, { follow: "api", what: `page ${pages + 1} of ${target.path}` })
    const read = await readBody(page, "GET", deps.maxReadBytes)
    if (!page.ok) return finish(page, read, deps, target.path)
    const joined = join_(data, read.data)
    if (joined === undefined) {
      throw new SourceError({
        code: "UNAVAILABLE",
        what: `GitHub answered page ${pages + 1} of ${target.path} with a different list shape than the first page`,
        next: "Call api again without paginate, or cancel pagination and check the result.",
      })
    }
    data = joined
    pages++
    last = page
    next = nextLink(page, deps.endpoints, target.path, deps.repositories)
  }
  const capped = capItems(data, maxItems)
  const output = finish(last, { ...first, data: capped.data }, deps, target.path)
  return { ...output, pagination: { pages, items: itemCount(capped.data), more: next !== undefined || capped.dropped } }
}

export async function callGraphql(input: GraphqlInput, deps: CallDeps): Promise<ApiOutput> {
  if (deps.repositories !== undefined) {
    throw new SourceError({
      code: "PERMISSION_DENIED",
      what: "a GraphQL document can span repositories and cannot be restricted to the repositories ceiling",
      next: "Use a repository-scoped REST path, or ask the person to remove the repositories ceiling.",
    })
  }
  const body = JSON.stringify({ query: input.graphql.query, ...(input.graphql.variables ? { variables: input.graphql.variables } : {}) })
  const write = graphqlKind(input.graphql.query) === "write"
  const response = await send(new URL(deps.endpoints.graphql), { method: "POST", headers: { Accept: ACCEPT.json, "Content-Type": "application/json" }, body }, deps, {
    follow: "never",
    what: "the GraphQL request",
    write,
  })
  let payload: Body
  try {
    payload = await readBody(response, "POST", deps.maxReadBytes)
  } catch (error) {
    if (write) throw uncertainWrite("the GraphQL mutation")
    throw error
  }
  const output = finish(response, payload, deps)
  const errors = (output.data as { errors?: unknown } | undefined)?.errors
  return Array.isArray(errors) && errors.length > 0 ? { ...output, ok: false } : output
}

/**
 * One request with redirects handled by hand (see the top of the file); Authorization goes only to the API and
 * uploads origins. `what` names the request in errors.
 */
async function send(
  url: URL,
  init: { method: string; headers: Record<string, string>; body?: string | Uint8Array | undefined },
  deps: CallDeps,
  policy: { follow: Follow; what: string; write?: boolean },
): Promise<Response> {
  const trusted = new Set([new URL(deps.endpoints.api).origin, new URL(deps.endpoints.uploads).origin, new URL(deps.endpoints.graphql).origin])
  let current = url
  const { method, body, headers } = init
  for (let hop = 0; ; hop++) {
    // Every hop, including the first, an upload target and a redirect target, is checked before fetch.
    assertScopedUrl(deps.repositories, current, deps.endpoints, policy.what)
    const auth: Record<string, string> = trusted.has(current.origin) ? { Authorization: `Bearer ${deps.token}`, "X-GitHub-Api-Version": API_VERSION } : {}
    let response: Response
    try {
      response = await deps.fetch(current.href, {
        method,
        headers: { "User-Agent": "github-plugin", ...headers, ...auth },
        ...(body !== undefined ? { body } : {}),
        redirect: "manual",
        ...(deps.signal ? { signal: deps.signal } : {}),
      })
    } catch {
      if (policy.write === true) throw uncertainWrite(policy.what)
      deps.signal?.throwIfAborted()
      throw new SourceError({ code: "UNAVAILABLE", what: `Could not reach ${current.host}`, next: "Check your network, then try again." })
    }
    const location = response.headers.get("location")
    if (!REDIRECTS.has(response.status) || !location) return response
    await response.body?.cancel().catch(() => undefined)
    const next = new URL(location, current)
    const onApiForRedirect = next.protocol === "https:" ? quietly(() => apiTarget(next, method as HttpMethod, deps.endpoints)) : undefined
    if (deps.repositories !== undefined && onApiForRedirect !== undefined) {
      assertScopedPath(deps.repositories, onApiForRedirect.path, `${policy.what} redirected to ${onApiForRedirect.path}`)
    }
    if (policy.follow === "never") throw redirected(policy.what, next, onApiForRedirect)
    const onApi = next.protocol === "https:" ? apiTarget(next, method as HttpMethod, deps.endpoints) : undefined
    if (hop >= MAX_REDIRECTS) throw new SourceError({ code: "UNAVAILABLE", what: `GitHub redirected more than ${MAX_REDIRECTS} times`, next: "Try again later." })
    if (next.protocol !== "https:") throw invalid("GitHub redirected to a non-HTTPS address", "Try again later.")
    if (onApi) {
      assertScopedPath(deps.repositories, onApi.path, `${policy.what} redirected to ${onApi.path}`)
      current = onApi.url
    } else if (policy.follow === "storage") current = next
    else {
      throw new SourceError({
        code: "PERMISSION_DENIED",
        what: `GitHub redirected the request outside its API, to ${next.host}, and this call follows redirects only within the API`,
        next: offHostStep(deps),
      })
    }
  }
}

/** Job logs have GitHub's get_job_logs; other files need a download. */
function offHostStep(deps: Pick<CallDeps, "enterprise">): string {
  return deps.enterprise
    ? "Pass download: { path } to save the response; a download follows GitHub's storage redirects, without the token."
    : "For job logs, call the get_job_logs method with return_content: true; for other files, pass download: { path }, which follows GitHub's storage redirects without the token."
}

const quietly = <T>(make: () => T): T | undefined => {
  try {
    return make()
  } catch {
    return undefined
  }
}

/** A change that GitHub redirected: not followed, so it can be sent again to the new path and checked there. */
function redirected(what: string, next: URL, onApi: RestTarget | undefined): SourceError {
  if (!onApi) {
    return invalid(`GitHub answered ${what} with a redirect outside its API, to ${next.host}, and a change never follows a redirect`, "Check the path; the api method sends changes only to GitHub's API.")
  }
  const path = `${onApi.path}${onApi.url.search}`
  return invalid(`GitHub answered ${what} with a redirect to ${path}, and a change never follows a redirect`, `Call api again with path ${path}, so the change is checked for that path.`)
}

type Body = { data?: unknown; contentType?: string; truncated: boolean; binary?: number }

async function readBody(response: Response, method: string, maxBytes?: number): Promise<Body> {
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() || undefined
  if (method === "HEAD" || response.status === 204 || !response.body) {
    await response.body?.cancel().catch(() => undefined)
    return { truncated: false, ...(contentType ? { contentType } : {}) }
  }
  const { bytes, truncated } = await readCapped(response, maxBytes ?? MAX_READ_BYTES)
  const text = () => new TextDecoder().decode(bytes)
  if (contentType && /json/i.test(contentType)) {
    try {
      return { data: JSON.parse(text()), contentType, truncated }
    } catch {
      return { data: text(), contentType, truncated: true }
    }
  }
  if (!contentType || /^text\/|diff|patch|xml|yaml/i.test(contentType)) return { data: text(), ...(contentType ? { contentType } : {}), truncated }
  return { contentType, truncated, binary: bytes.byteLength }
}

async function readCapped(response: Response, limit: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = response.body!.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let truncated = false
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.byteLength > limit) {
      chunks.push(value.subarray(0, limit - size))
      size = limit
      truncated = true
      await reader.cancel().catch(() => undefined)
      break
    }
    chunks.push(value)
    size += value.byteLength
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { bytes, truncated }
}

const fileExists = (file: { relative: string }) =>
  invalid(`The file ${file.relative} already exists`, "Choose another path, or pass download.overwrite: true.")

/** The download file inside the project; refused when it exists and overwrite is off. */
async function downloadTarget(root: string, path: string, overwrite: boolean): Promise<{ absolute: string; relative: string }> {
  const file = await projectPath(root, path)
  if (!overwrite && (await stat(file.absolute).then(() => true, () => false))) throw fileExists(file)
  return file
}

const tooLarge = (limit: number) => new SourceError({ code: "TOO_LARGE", what: `The download is over ${limit} bytes`, next: "Narrow the request, or download it outside OpenCode." })

/**
 * Streams the body to a temporary file beside the target, then publishes it: with a hard link
 * when overwrite is off, so a file that appeared meanwhile is never replaced, else with rename.
 */
async function save(
  response: Response,
  file: { absolute: string; relative: string },
  options: { overwrite: boolean; maxBytes: number },
): Promise<{ path: string; bytes: number; sha256: string }> {
  const declared = Number(response.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > options.maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw tooLarge(options.maxBytes)
  }
  await mkdir(dirname(file.absolute), { recursive: true })
  const temporary = join(dirname(file.absolute), `.${basename(file.absolute)}.${process.pid}.${Date.now()}.part`)
  const hash = createHash("sha256")
  const handle = await open(temporary, "wx")
  let bytes = 0
  try {
    if (response.body) {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.byteLength
        if (bytes > options.maxBytes) throw tooLarge(options.maxBytes)
        hash.update(chunk)
        await handle.write(chunk)
      }
    }
    await handle.close()
    if (options.overwrite) await rename(temporary, file.absolute)
    else {
      await link(temporary, file.absolute).catch((error: NodeJS.ErrnoException) => {
        throw error.code === "EEXIST" ? fileExists(file) : error
      })
      await rm(temporary, { force: true })
    }
  } catch (error) {
    await handle.close().catch(() => undefined)
    await rm(temporary, { force: true })
    throw error
  }
  return { path: file.relative, bytes, sha256: hash.digest("hex") }
}

function base(response: Response): Omit<ApiOutput, "truncated" | "trust"> {
  const limit = Number(response.headers.get("x-ratelimit-limit"))
  const remaining = Number(response.headers.get("x-ratelimit-remaining"))
  const reset = Number(response.headers.get("x-ratelimit-reset"))
  const rateLimit =
    response.headers.has("x-ratelimit-remaining") && Number.isFinite(limit) && Number.isFinite(remaining) && Number.isFinite(reset)
      ? { limit, remaining, resetAt: new Date(reset * 1000).toISOString() }
      : undefined
  return { ok: response.ok, status: response.status, ...(rateLimit ? { rateLimit } : {}) }
}

/** The output for a response: status, rate limit, a capped body, and a next step for failures. */
function finish(response: Response, body: Body, deps: CallDeps, path?: string): ApiOutput {
  const nowMs = deps.now?.() ?? Date.now()
  const rate = response.ok ? {} : rateLimitFrom(response, body.data, nowMs)
  const missingPermission = !response.ok && rate.rateLimited !== true && isMissingPermission(response, deps, body.data) ? { missingPermission: true } : {}
  const output: ApiOutput = { ...base(response), ...(body.contentType ? { contentType: body.contentType } : {}), truncated: body.truncated, trust: TRUST, ...rate, ...missingPermission }
  const nextStep = failureStep(response, deps, body.data, path, nowMs)
  if (body.binary !== undefined) {
    const save = "pass download: { path } to save it"
    return { ...output, truncated: false, nextStep: nextStep ?? `The response is ${body.binary} bytes of ${body.contentType}; ${save}.` }
  }
  if (body.data === undefined) return { ...output, ...(nextStep ? { nextStep } : {}) }
  const inline = deps.maxInlineBytes ?? MAX_INLINE_BYTES
  const capped = capInline(body.data, inline)
  const truncated = output.truncated || capped.truncated
  return {
    ...output,
    data: capped.data,
    truncated,
    ...(nextStep
      ? { nextStep }
      : truncated
        ? { nextStep: `The result was cut at ${inline === MAX_INLINE_BYTES ? "100,000" : inline.toLocaleString("en-US")} bytes. Narrow it with query parameters such as per_page${deps.enterprise ? "" : ", or read one file with mcp:get_file_contents"}.` }
        : {}),
  }
}

function failureStep(response: Response, deps: CallDeps, data: unknown, path: string | undefined, nowMs: number): string | undefined {
  if (response.ok) return undefined
  if (response.status === 401) return `GitHub rejected the saved sign-in. ${signInStep(deps.service)}`
  if (response.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(response.headers.get("x-ratelimit-reset"))
    return `The rate limit is used up. Try again after ${Number.isFinite(reset) ? new Date(reset * 1000).toISOString() : "the reset time"}.`
  }
  const message = (data as { message?: unknown } | undefined)?.message
  const said = (pattern: RegExp) => typeof message === "string" && pattern.test(message)
  // A rate limit: a 429, or a 403 with Retry-After or GitHub's rate-limit message.
  if (isRateLimitResponse(response.status, response.headers, data)) {
    const wait = parseRetryAfterSec(response.headers.get("retry-after"), nowMs)
    const secondary = said(/secondary rate limit|abuse detection/i) || (response.status === 403 && response.headers.get("x-ratelimit-remaining") !== "0")
    const label = secondary ? "GitHub's secondary rate limit stopped this call." : "GitHub rate-limited this call."
    return `${label} Wait ${wait !== undefined ? `${wait} seconds` : "a minute"}, then try again, and make fewer calls at once.`
  }
  // An organization's SAML single sign-on, which the sign-in has not passed yet.
  const sso = response.headers.get("x-github-sso")
  if (response.status === 403 && sso) {
    const url = ssoUrl(sso, deps.endpoints)
    return `The organization requires SAML single sign-on for this sign-in. ${url ? `Open ${url} to authorize it` : "Authorize it for the organization on GitHub"}, then try again.`
  }
  // A GitHub App user token: GitHub Apps have permissions and installations, not OAuth scopes. Its wording is only for
  // the 403s about them: GitHub's "not accessible by integration", or one that names the permission it accepts.
  const app = isAppToken(deps.token)
  const owner = ownerOf(path)
  if (response.status === 403 && (said(/not accessible by integration/i) || (app && response.headers.has("x-accepted-github-permissions")))) {
    const needed = acceptedPermissions(response.headers.get("x-accepted-github-permissions"))
    const what = needed.length > 0 ? `the permission ${needed.join(" or ")}` : "a permission this endpoint needs"
    return `The GitHub App you signed in with lacks ${what}, or is not installed on ${owner ?? "that account or organization"}. ${installStep(deps.endpoints, deps.appSlug)}, or ask its owner to add the permission.`
  }
  const accepted = scopes(response.headers.get("x-accepted-oauth-scopes"))
  const granted = scopes(response.headers.get("x-oauth-scopes"))
  if (response.status === 403 && !app && accepted.length > 0 && !accepted.some((scope) => granted.includes(scope))) {
    const scope = accepted.join(" or ")
    // The scopes option only shapes device sign-in; a pasted token carries the scopes it was created with.
    return deps.deviceSignIn
      ? `The sign-in lacks the scope ${scope}. Add it to the plugin option scopes, then sign in again. ${signInStep(deps.service)}`
      : `The token lacks the scope ${scope}. Create a token with it on GitHub (Settings, Developer settings, Personal access tokens), then replace it. ${signInStep(deps.service)}`
  }
  // A fine-grained token without the permission an endpoint needs. GitHub names it in X-Accepted-GitHub-Permissions.
  if (response.status === 403 && typeof message === "string" && /not accessible by personal access token/i.test(message)) {
    const needed = acceptedPermissions(response.headers.get("x-accepted-github-permissions"))
    const what = needed.length > 0 ? `the fine-grained permission ${needed.join(" or ")}` : "a fine-grained permission this endpoint needs"
    const instead = deps.deviceSignIn
      ? `, or sign in with GitHub instead of a token. ${signInStep(deps.service)}`
      : "."
    return `The token lacks ${what}. Add it to the token on GitHub (Settings, Developer settings, Personal access tokens)${instead}`
  }
  if (response.status === 404 && app) {
    return `GitHub answers 404 for a wrong path, for one the account cannot see, and for a repository the GitHub App you signed in with is not installed on. Check the path; if it is right, the App may not be installed on ${owner ?? "that account or organization"}: ${installStep(deps.endpoints, deps.appSlug).replace(/^I/, "i")}.`
  }
  if (response.status === 404) return `GitHub answers 404 for a wrong path and for one the account cannot see on ${new URL(deps.endpoints.api).host}. Check the path and the account's access.`
  return undefined
}

/** The SAML authorization link in X-GitHub-SSO ("required; url=…"), only when it is on GitHub's own web host. */
function ssoUrl(header: string, endpoints: Endpoints): string | undefined {
  const url = URL.parse(/url=(\S+)/.exec(header)?.[1] ?? "")
  return url && url.protocol === "https:" && url.host === new URL(endpoints.web).host ? url.href : undefined
}

/** "actions=read; contents=read" as ["Actions (read)", "Contents (read)"]. */
function acceptedPermissions(header: string | null): string[] {
  return (header ?? "")
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter((part) => /^[a-z_]+=[a-z]+$/.test(part))
    .map((part) => {
      const [key, level] = part.split("=") as [string, string]
      return `${permissionName(key)} (${level})`
    })
}

function scopes(header: string | null): string[] {
  return (header ?? "")
    .split(",")
    .map((scope) => scope.trim())
    .filter(Boolean)
}

/**
 * The next page, as a REST target on the API base. A malformed or off-base `next` link fails explicitly: a partial page
 * is never returned as if pagination had ended.
 */
function nextLink(
  response: Response,
  endpoints: Endpoints,
  path: string,
  allowed: ReadonlySet<string> | undefined,
): RestTarget | undefined {
  const link = response.headers.get("link")
  if (link === null) return undefined
  let candidate: string | undefined
  let sawNext = false
  for (const match of link.matchAll(/<([^>]*)>\s*;\s*([^,<]*)/g)) {
    const params = match[2] ?? ""
    let rel = false
    for (const relation of params.matchAll(/rel\s*=\s*(?:"([^"]*)"|([^\s;,]+))/gi)) {
      const values = (relation[1] ?? relation[2] ?? "").split(/\s+/)
      if (values.includes("next")) rel = true
    }
    if (!rel) continue
    sawNext = true
    candidate = match[1]
    break
  }
  if (!sawNext) {
    if (/rel\s*=\s*(?:"[^"]*\bnext\b[^"]*"|next\b)/i.test(link)) {
      throw new SourceError({
        code: "UNAVAILABLE",
        what: `GitHub answered ${path} with a malformed next-page Link header`,
        next: "Call api again without paginate, or read one page at a time.",
      })
    }
    return undefined
  }
  const rawCandidate = candidate ?? ""
  const rawPath = /^https:\/\/[^/?#]+([^?#]*)/.exec(rawCandidate)?.[1] ?? ""
  if (/%(?:2e|2f|5c)/i.test(rawPath) || rawPath.split("/").some((part) => part === "." || part === "..")) {
    throw new SourceError({
      code: "UNAVAILABLE",
      what: `GitHub answered ${path} with a next-page link that hides a dot segment or encoded separator`,
      next: "Call api again without paginate, or read one page at a time.",
    })
  }
  const url = URL.parse(rawCandidate)
  if (url === null || url.protocol !== "https:") {
    throw new SourceError({
      code: "UNAVAILABLE",
      what: `GitHub answered ${path} with an invalid next-page link`,
      next: "Call api again without paginate, or read one page at a time.",
    })
  }
  if (url.origin !== new URL(endpoints.api).origin || !onApiBase(url, endpoints)) {
    throw new SourceError({
      code: "PERMISSION_DENIED",
      what: `GitHub answered ${path} with a next-page link outside its API, to ${url.host}, and the plugin does not follow it`,
      next: "Call api again without paginate, or read one page at a time.",
    })
  }
  let target: RestTarget | undefined
  try {
    target = apiTarget(url, "GET", endpoints)
  } catch {
    target = undefined
  }
  if (target !== undefined) {
    assertScopedPath(allowed, target.path, `The next page of ${path}`)
    return target
  }
  throw new SourceError({
    code: "UNAVAILABLE",
    what: `GitHub answered ${path} with a next-page link the plugin will not send as written`,
    next: "Call api again without paginate, or read one page at a time.",
  })
}

/** The list inside a page: the page itself, or the only array field of a list object. */
function listOf(value: unknown): { key?: string; items: unknown[] } | undefined {
  if (Array.isArray(value)) return { items: value }
  if (value && typeof value === "object") {
    const arrays = Object.entries(value).filter(([, item]) => Array.isArray(item))
    if (arrays.length === 1) return { key: arrays[0]![0], items: arrays[0]![1] as unknown[] }
  }
  return undefined
}

function join_(previous: unknown, page: unknown): unknown {
  const left = listOf(previous)
  const right = listOf(page)
  if (!left || !right || left.key !== right.key) return undefined
  const items = [...left.items, ...right.items]
  return left.key === undefined ? items : { ...(previous as object), [left.key]: items }
}

function itemCount(value: unknown): number {
  return listOf(value)?.items.length ?? 0
}

function capItems(value: unknown, max: number): { data: unknown; dropped: boolean } {
  const list = listOf(value)
  if (!list || list.items.length <= max) return { data: value, dropped: false }
  const items = list.items.slice(0, max)
  return { data: list.key === undefined ? items : { ...(value as object), [list.key]: items }, dropped: true }
}

/** Keeps the inline result under `max`: whole list items where it can, else a cut text. */
function capInline(value: unknown, max: number): { data: unknown; truncated: boolean } {
  const size = (item: unknown) => Buffer.byteLength(typeof item === "string" ? item : (JSON.stringify(item) ?? ""))
  if (size(value) <= max) return { data: value, truncated: false }
  if (typeof value === "string") return { data: Buffer.from(value).subarray(0, max).toString("utf8"), truncated: true }
  const list = listOf(value)
  if (list) {
    const kept: unknown[] = []
    let used = list.key === undefined ? 2 : size({ ...(value as object), [list.key]: [] })
    for (const item of list.items) {
      used += size(item) + 1
      if (used > max) break
      kept.push(item)
    }
    return { data: list.key === undefined ? kept : { ...(value as object), [list.key]: kept }, truncated: true }
  }
  return { data: Buffer.from(JSON.stringify(value)).subarray(0, max).toString("utf8"), truncated: true }
}
