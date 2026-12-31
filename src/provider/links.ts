/**
 * Web links for GitHub notification subjects, bound to the configured host, repository and subject type. GitHub's
 * notification fields carry API paths; a web page is derived only when the API host, repository, kind and id all match
 * the configured host and the notification's own repository and type. A subject's `latest_comment_url` adds the exact
 * comment anchor when it is a comment on the same repository and item kind.
 */

/** A repository owner or name made of the characters GitHub uses as themselves in a web path. */
const NAME_RE = /^[A-Za-z0-9._-]+$/
const REPOSITORY_RE = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/
/** A commit id: lower-case hex, complete or abbreviated to at least seven characters. */
const COMMIT = /^[0-9a-f]{7,64}$/
/** An issue, pull request or discussion number. */
const NUMBER = /^[0-9]{1,12}$/
/** A comment id. */
const COMMENT_ID = /^[0-9]{1,20}$/
const URL_MAX = 2048

interface Configured {
  readonly webOrigin: string
  readonly apiOrigin: string
  readonly apiPrefix: string
}

interface Repository {
  readonly owner: string
  readonly name: string
  readonly full: string
}

interface Target {
  readonly kind: "issue" | "pull_request" | "commit" | "discussion"
  readonly path: string
}

function configured(web: string, api: string): Configured | undefined {
  try {
    const webUrl = new URL(web)
    const apiUrl = new URL(api)
    if (webUrl.protocol !== "https:" || apiUrl.protocol !== "https:") return undefined
    return {
      webOrigin: webUrl.origin,
      apiOrigin: apiUrl.origin,
      apiPrefix: apiUrl.pathname.replace(/\/$/, ""),
    }
  } catch {
    return undefined
  }
}

function repositoryOf(fullName: unknown): Repository | undefined {
  if (typeof fullName !== "string") return undefined
  const match = REPOSITORY_RE.exec(fullName)
  const owner = match?.[1]
  const name = match?.[2]
  if (owner === undefined || name === undefined || !NAME_RE.test(owner) || !NAME_RE.test(name)) return undefined
  return { owner, name, full: `${owner}/${name}` }
}

function httpsUrl(value: unknown): boolean {
  if (typeof value !== "string" || value === "" || value.length > URL_MAX) return false
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

/** The path under `/repos/` for one API URL on the configured API host, or undefined when host, prefix or shape differs. */
function repoPath(cfg: Configured, raw: unknown): string[] | undefined {
  if (typeof raw !== "string" || raw === "") return undefined
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return undefined
  }
  if (url.protocol !== "https:" || url.origin !== cfg.apiOrigin || url.search !== "" || url.hash !== "") return undefined
  const prefix = cfg.apiPrefix
  if (prefix !== "" && url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) return undefined
  const path = url.pathname.slice(prefix.length)
  if (!path.startsWith("/repos/")) return undefined
  const parts = path.split("/").filter((part) => part !== "")
  if (parts[0] !== "repos" || parts.length < 5) return undefined
  const owner = parts[1]
  const repo = parts[2]
  if (owner === undefined || repo === undefined || !NAME_RE.test(owner) || !NAME_RE.test(repo)) return undefined
  return parts
}

function sameRepository(parts: readonly string[], repo: Repository): boolean {
  return parts[1]?.toLowerCase() === repo.owner.toLowerCase() && parts[2]?.toLowerCase() === repo.name.toLowerCase()
}

const TYPE_KIND: Readonly<Record<string, Target["kind"]>> = {
  Issue: "issue",
  PullRequest: "pull_request",
  Commit: "commit",
  Discussion: "discussion",
}

function subjectTarget(cfg: Configured, repo: Repository, type: unknown, subjectUrl: unknown): Target | undefined {
  const kind = typeof type === "string" ? TYPE_KIND[type] : undefined
  if (kind === undefined) return undefined
  const parts = repoPath(cfg, subjectUrl)
  if (parts === undefined || !sameRepository(parts, repo)) return undefined
  const rawKind = parts[3]
  const id = parts[4]
  if (parts.length !== 5 || rawKind === undefined || id === undefined) return undefined
  if (kind === "issue") {
    if (rawKind !== "issues" || !NUMBER.test(id)) return undefined
    return { kind, path: `/issues/${id}` }
  }
  if (kind === "pull_request") {
    if (rawKind !== "pulls" || !NUMBER.test(id)) return undefined
    return { kind, path: `/pull/${id}` }
  }
  if (kind === "commit") {
    if (rawKind !== "commits" || !COMMIT.test(id)) return undefined
    return { kind, path: `/commit/${id}` }
  }
  if (rawKind !== "discussions" || !NUMBER.test(id)) return undefined
  return { kind, path: `/discussions/${id}` }
}

function commentAnchor(cfg: Configured, repo: Repository, target: Target, latestCommentUrl: unknown): string | undefined {
  const parts = repoPath(cfg, latestCommentUrl)
  if (parts === undefined || !sameRepository(parts, repo)) return undefined
  const rest = parts.slice(3)
  if (rest.length === 3 && rest[0] === "issues" && rest[1] === "comments" && COMMENT_ID.test(rest[2] ?? "")) {
    return target.kind === "issue" || target.kind === "pull_request" ? `#issuecomment-${rest[2]}` : undefined
  }
  if (rest.length === 3 && rest[0] === "pulls" && rest[1] === "comments" && COMMENT_ID.test(rest[2] ?? "")) {
    return target.kind === "pull_request" ? `#discussion_r${rest[2]}` : undefined
  }
  if (rest.length === 2 && rest[0] === "comments" && COMMENT_ID.test(rest[1] ?? "")) {
    return target.kind === "commit" ? `#commitcomment-${rest[1]}` : undefined
  }
  return undefined
}

/**
 * The exact web link for a notification subject on the configured web host, bound to the notification's repository
 * and subject type. A valid `latest_comment_url` on the same repository and item kind adds the comment anchor. When
 * the subject is absent, mismatched or unsupported, the configured repository page is used if GitHub supplied a valid
 * HTTPS repository page.
 */
export function notificationWebUrl(web: string, api: string, repository: unknown, subject: unknown): string | undefined {
  const cfg = configured(web, api)
  if (cfg === undefined) return undefined
  const held = typeof repository === "object" && repository !== null && !Array.isArray(repository) ? (repository as Record<string, unknown>) : undefined
  const repo = repositoryOf(held?.["full_name"])
  if (repo === undefined) return undefined
  const fields = typeof subject === "object" && subject !== null && !Array.isArray(subject) ? (subject as Record<string, unknown>) : undefined
  const target = fields === undefined ? undefined : subjectTarget(cfg, repo, fields["type"], fields["url"])
  if (target !== undefined) {
    const anchor = fields === undefined ? undefined : commentAnchor(cfg, repo, target, fields["latest_comment_url"])
    return `${cfg.webOrigin}/${repo.full}${target.path}${anchor ?? ""}`
  }
  if (!httpsUrl(held?.["html_url"])) return undefined
  return `${cfg.webOrigin}/${repo.full}`
}
