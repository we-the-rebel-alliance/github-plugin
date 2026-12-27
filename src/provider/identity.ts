// GitHub's current user identity from GET /user. The login can change and is presentation only; the numeric id is the
// immutable provider subject. A caller that has only a login, a connection label or cached metadata has no verified
// identity and must not be treated as an account.
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Endpoints } from "./endpoints.ts"
import type { Fetch } from "./api.ts"

/** A user GitHub confirmed with the current credential: its immutable numeric id and current login. */
interface VerifiedUser {
  /** The decimal numeric GitHub user id, as a string. */
  readonly id: string
  /** The login GitHub currently reports, preserving its bytes and case. */
  readonly login: string
}

export const NUMERIC_ID = /^[1-9][0-9]{0,19}$/
export const LOGIN = /^[A-Za-z0-9-]{1,39}$/

/** The verified user in a GET /user answer. Both fields are required; a login alone is not an identity. */
export function verifiedUserOf(value: unknown): VerifiedUser | undefined {
  let data = value
  if (typeof data === "string") {
    try {
      data = JSON.parse(data)
    } catch {
      return undefined
    }
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined
  const record = data as Record<string, unknown>
  const rawId = record["id"]
  const id = typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId > 0 ? String(rawId) : undefined
  const login = typeof record["login"] === "string" && LOGIN.test(record["login"]) ? record["login"] : undefined
  if (id === undefined || login === undefined) return undefined
  return { id, login }
}

const TIMEOUT_MS = 10_000

/**
 * The next step for a sign-in, from its name: an MCP server such as `github-work` signs in from /mcps, and an
 * integration of the plugin's own, such as `GitHub (work)`, from /connect.
 */
export const signInStep = (service: string): string =>
  service.startsWith("github") ? `Open /mcps, choose ${service} and sign in, or run: opencode mcp auth ${service}.` : `Run /connect and choose ${service} to sign in.`

/**
 * Reads GET /user on the credential's exact host with redirects refused, and requires GitHub's numeric id and login.
 * A 401 is NEEDS_SIGN_IN; a timeout, transport failure, non-2xx or malformed answer is UNAVAILABLE. No caller value,
 * label or cached login is ever used as a fallback.
 */
export async function fetchVerifiedUser(input: {
  readonly token: string
  readonly endpoints: Endpoints
  readonly service: string
  readonly fetch: Fetch
  readonly signal?: AbortSignal | undefined
}): Promise<VerifiedUser> {
  const url = `${input.endpoints.api}/user`
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout
  let response: Response
  try {
    response = await input.fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "github-plugin",
      },
      redirect: "error",
      signal,
    })
  } catch {
    input.signal?.throwIfAborted()
    if (timeout.aborted) {
      throw new SourceError({ code: "UNAVAILABLE", what: "GitHub did not answer within 10 seconds while checking the sign-in", next: "Try again." })
    }
    throw new SourceError({
      code: "UNAVAILABLE",
      what: `Could not reach ${new URL(url).host} to verify the sign-in`,
      next: "Check your network, then try again.",
    })
  }
  if (response.status === 401) {
    await response.body?.cancel().catch(() => undefined)
    throw new SourceError({
      code: "NEEDS_SIGN_IN",
      what: "GitHub rejected the saved sign-in",
      next: signInStep(input.service),
    })
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new SourceError({
      code: "UNAVAILABLE",
      what: `GitHub answered /user with ${response.status} while checking the sign-in`,
      next: "Try again later, or read the plugin's status.",
    })
  }
  const data = await response.json().catch(() => undefined)
  const user = verifiedUserOf(data)
  if (user === undefined) {
    throw new SourceError({
      code: "UNAVAILABLE",
      what: "GitHub's answer to /user named no verified numeric account id and login",
      next: "Check that the sign-in is a GitHub user account, then try again.",
    })
  }
  return user
}

/** The identity fields a credential must carry before any provider request can use it. */
export function credentialIdentity(credential: {
  readonly id?: string | undefined
  readonly login: string
  readonly host?: string | undefined
  readonly issuer?: string | undefined
  readonly revision?: string | undefined
  readonly service?: string | undefined
}): { readonly id: string; readonly login: string; readonly host: string; readonly issuer: string; readonly revision: string } {
  const next = signInStep(credential.service ?? (credential.host === undefined ? "github" : "GitHub"))
  if (typeof credential.id !== "string" || !NUMERIC_ID.test(credential.id)) {
    throw new SourceError({
      code: "NEEDS_SIGN_IN",
      what: "The GitHub account has no verified numeric user id",
      next,
    })
  }
  if (!LOGIN.test(credential.login)) {
    throw new SourceError({
      code: "NEEDS_SIGN_IN",
      what: "The GitHub account has no verified login",
      next,
    })
  }
  const host = credential.host ?? "github.com"
  const issuer = credential.issuer ?? new URL(`https://${host}`).origin
  const expectedIssuer = new URL(`https://${host}`).origin
  if (issuer !== expectedIssuer) {
    throw new SourceError({
      code: "NEEDS_SIGN_IN",
      what: `The GitHub issuer ${issuer} does not match host ${host}`,
      next,
    })
  }
  const revision = credential.revision ?? `${host}|${issuer}|${credential.id}|${credential.login}`
  return { id: credential.id, login: credential.login, host, issuer, revision }
}
