/**
 * Web links for GitHub notification subjects, built from the identity fields GitHub sends rather than from an
 * arbitrary response URL. GitHub's notification `subject.url` is an API path; the web page is derived from its
 * owner, repository, kind and number or commit id on the configured web host.
 */

/** A repository owner or name made of the characters GitHub uses as themselves in a web path. */
const NAME = "[A-Za-z0-9._-]+"
/** A commit id: lower-case hex, complete or abbreviated to at least seven characters. */
const COMMIT = /^[0-9a-f]{7,64}$/
/** An issue, pull request or discussion number. */
const NUMBER = /^[0-9]{1,12}$/
/** One notification subject's API path on github.com or an Enterprise server. */
const SUBJECT = new RegExp(`^https://[^/]+(?:/api/v3)?/repos/(${NAME})/(${NAME})/(issues|pulls|commits|discussions)/([A-Za-z0-9._-]+)$`)

/** The web path for one notification subject's API path, or undefined when it is not a supported repository item. */
export function subjectPath(apiPath: unknown): string | undefined {
  const match = typeof apiPath === "string" ? SUBJECT.exec(apiPath) : null
  if (match === null) return undefined
  const [, owner, repo, kind, id] = match
  if (owner === undefined || repo === undefined || kind === undefined || id === undefined) return undefined
  if (kind === "commits") return COMMIT.test(id) ? `/${owner}/${repo}/commit/${id}` : undefined
  if (!NUMBER.test(id)) return undefined
  const segment = kind === "pulls" ? "pull" : kind === "issues" ? "issues" : "discussions"
  return `/${owner}/${repo}/${segment}/${id}`
}

/** The web page for one notification subject on the configured web host, or undefined when it cannot be derived. */
export function subjectWebUrl(web: string, apiPath: unknown): string | undefined {
  const path = subjectPath(apiPath)
  return path === undefined ? undefined : `${web}${path}`
}
