/**
 * Repository restrictions shared by every route that can name a repository.
 *
 * A restriction is a ceiling: the configured repositories option and a source grant's `scope.repositories` both
 * narrow what a call may touch, and a restriction can never widen the other. Raw `api` paths, GraphQL documents and
 * action inputs are checked before any provider request. Path segments are checked against the same grammar as the
 * snapshot source, so a value such as `..` or `owner/repo` never becomes another path.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"

const OWNER_PATTERN = "^[A-Za-z0-9][A-Za-z0-9-]{0,38}$"
const REPO_PATTERN = "^[A-Za-z0-9._-]{1,100}$"
export const REPOSITORY_PATTERN = "^[A-Za-z0-9][A-Za-z0-9-]{0,38}\\/[A-Za-z0-9._-]{1,100}$"

const OWNER = new RegExp(OWNER_PATTERN)
const REPO = new RegExp(REPO_PATTERN)
const REPOSITORY = new RegExp(REPOSITORY_PATTERN)

/** True for an `owner/repo` value the plugin can address, with no `.` or `..` repository segment. */
export function isRepository(value: unknown): value is string {
  if (typeof value !== "string" || !REPOSITORY.test(value)) return false
  const [owner, repo] = value.split("/")
  return owner !== undefined && repo !== undefined && OWNER.test(owner) && REPO.test(repo) && repo !== "." && repo !== ".."
}

/** Sorted, unique repository values from a nonempty list; throws on a malformed value. */
export function normalizeRepositories(values: readonly unknown[]): string[] {
  if (values.length === 0) throw new Error("repositories must be a non-empty list")
  const unique = new Set<string>()
  for (const value of values) {
    if (!isRepository(value)) throw new Error("repositories must hold owner/repo values such as example/work")
    unique.add(value)
  }
  return [...unique].sort()
}

/** The repositories a call's input scope restricts, or undefined when the input carries no scope. */
export function inputRepositories(input: Readonly<Record<string, unknown>>): ReadonlySet<string> | undefined {
  if (!Object.hasOwn(input, "scope")) return undefined
  const raw = input["scope"]
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("scope must be an object with a repositories list")
  const scope = raw as Record<string, unknown>
  const keys = Object.keys(scope)
  if (keys.length === 0) throw new Error("scope must not be empty")
  for (const key of keys) if (key !== "repositories") throw new Error(`scope.${key} is not a filter of this source; only repositories is declared`)
  const list = scope["repositories"]
  if (!Array.isArray(list) || list.length === 0) throw new Error("scope.repositories must be a non-empty list of owner/repo values")
  const allowed = new Set<string>()
  for (const value of list) {
    if (!isRepository(value)) throw new Error("scope.repositories must hold owner/repo values such as example/work")
    allowed.add(value)
  }
  return allowed
}

/** The union of a configured ceiling and an input scope, each narrowing the call. */
export function allowedRepositories(configured: readonly string[] | undefined, input: Readonly<Record<string, unknown>>): ReadonlySet<string> | undefined {
  const configuredSet = configured === undefined ? undefined : new Set(configured)
  const asked = inputRepositories(input)
  if (configuredSet === undefined) return asked
  if (asked === undefined) return configuredSet
  // A request may narrow the configured ceiling, never add a repository outside it.
  for (const value of asked) {
    if (!configuredSet.has(value)) {
      throw new SourceError({
        code: "PERMISSION_DENIED",
        what: `${value} is outside the configured repositories ceiling`,
        next: "Read a configured repository, or ask the person to widen the plugin's repositories option.",
      })
    }
  }
  return asked
}

/** The repository a REST path or upload path names under `/repos/owner/repo`, when it names one. */
export function repositoryOfPath(path: string): { readonly owner: string; readonly repo: string; readonly slug: string } | undefined {
  const match = /^\/repos\/([^/]+)\/([^/]+)(?:\/|$)/.exec(path)
  if (match === null) return undefined
  const owner = match[1]!
  const repo = match[2]!
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") return undefined
  return { owner, repo, slug: `${owner}/${repo}` }
}

/** Refuse a repository outside the allowed set. */
export function assertRepositoryAllowed(allowed: ReadonlySet<string> | undefined, slug: string, what: string): void {
  if (allowed === undefined || allowed.has(slug)) return
  throw new SourceError({
    code: "PERMISSION_DENIED",
    what: `${what} targets ${slug}, which is outside the granted repositories scope`,
    next: "Use a granted repository, or ask the person to widen the repositories scope.",
  })
}
