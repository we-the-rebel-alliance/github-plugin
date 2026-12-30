/**
 * The table snapshot reads beyond issues: releases, workflow runs, workflow definitions and the signed-in user's
 * repositories. Each turns one REST answer into the contract's `table` output, newest first, at most `limit` rows.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { ApiOutput } from "./api.ts"
import type { Get } from "./events.ts"
import { signInStep } from "./identity.ts"

/** The repository list request a snapshot accepts; every field has been checked against the source's schema. */
export interface RepoListRequest {
  readonly owner: string
  readonly repo: string
  readonly limit?: number
}

/** The whole-account repository list request. */
export interface ReposRequest {
  readonly limit?: number
}

/** The contract's `table` output. */
interface Table {
  readonly columns: readonly { readonly key: string; readonly label: string }[]
  readonly rows: readonly Readonly<Record<string, string | number | boolean | null>>[]
}

/** What the provider answers for one table snapshot; the handler adds the account. */
export interface TableSnapshot {
  readonly data: Table
  readonly asOf: string
  readonly trust: "untrusted"
}

/** As many rows as the table output allows. */
const MAX_ROWS = 100
/** A table cell holds at most 200 characters unless the column asks for more. */
const CELL_MAX = 200

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** One string cell, its whitespace collapsed and cut to `max`; anything else becomes null. */
function cell(value: unknown, max = CELL_MAX): string | null {
  if (typeof value !== "string") return null
  const text = value.replace(/\s+/g, " ").trim()
  if (text === "") return null
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`
}

function numberCell(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function boolCell(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null
}

/** A readable failure for one REST list read. */
function failed(output: ApiOutput, what: string, service: string, next: string): never {
  if (output.status === 401) {
    throw new SourceError({ code: "NEEDS_SIGN_IN", what: `GitHub answered the ${what} read with 401`, next: signInStep(service) })
  }
  const code = output.status === 403 ? "PERMISSION_DENIED" : output.status === 429 ? "RATE_LIMITED" : "UNAVAILABLE"
  throw new SourceError({ code, what: `GitHub answered the ${what} read with ${output.status}`, next: output.nextStep ?? next })
}

function tooLarge(what: string): never {
  throw new SourceError({
    code: "TOO_LARGE",
    what: `GitHub's answer for ${what} was larger than the plugin reads whole`,
    next: "Ask for fewer rows with limit, then try again.",
  })
}

function noList(what: string): never {
  throw new SourceError({
    code: "UNAVAILABLE",
    what: `GitHub answered the ${what} read without a list`,
    next: `Read the ${what} again; if it keeps failing, read the plugin's status.`,
  })
}

const RELEASES_COLUMNS: Table["columns"] = [
  { key: "tag", label: "Tag" },
  { key: "name", label: "Name" },
  { key: "draft", label: "Draft" },
  { key: "prerelease", label: "Prerelease" },
  { key: "published_at", label: "Published" },
  { key: "author", label: "Author" },
  { key: "url", label: "URL" },
]

/** One repository's releases, newest first, as a table snapshot. */
export async function releasesSnapshot(get: Get, request: RepoListRequest, now: number, service = "github"): Promise<TableSnapshot> {
  const limit = Math.max(1, Math.min(MAX_ROWS, request.limit ?? 50))
  const output = await get(`/repos/${request.owner}/${request.repo}/releases`, { per_page: limit }, 900_000)
  if (!output.ok) failed(output, "releases", service, "Check the owner and repository names, then try again.")
  if (output.truncated) tooLarge(`${request.owner}/${request.repo} releases`)
  if (!Array.isArray(output.data)) noList("releases")
  const rows = output.data
    .filter(plain)
    .map((release) => ({
      tag: cell(release["tag_name"]),
      name: cell(release["name"]),
      draft: boolCell(release["draft"]),
      prerelease: boolCell(release["prerelease"]),
      published_at: cell(release["published_at"]),
      author: plain(release["author"]) ? cell(release["author"]["login"]) : null,
      url: cell(release["html_url"], 2048),
    }))
  return { data: { columns: RELEASES_COLUMNS, rows: rows.slice(0, limit) }, asOf: new Date(now).toISOString(), trust: "untrusted" }
}

const RUNS_COLUMNS: Table["columns"] = [
  { key: "id", label: "Run" },
  { key: "name", label: "Name" },
  { key: "workflow", label: "Workflow" },
  { key: "branch", label: "Branch" },
  { key: "status", label: "Status" },
  { key: "conclusion", label: "Conclusion" },
  { key: "event", label: "Event" },
  { key: "created_at", label: "Created" },
  { key: "updated_at", label: "Updated" },
  { key: "url", label: "URL" },
]

/** One repository's Actions workflow runs, newest first, as a table snapshot. */
export async function runsSnapshot(get: Get, request: RepoListRequest, now: number, service = "github"): Promise<TableSnapshot> {
  const limit = Math.max(1, Math.min(MAX_ROWS, request.limit ?? 50))
  const output = await get(`/repos/${request.owner}/${request.repo}/actions/runs`, { per_page: limit }, 900_000)
  if (!output.ok) failed(output, "workflow runs", service, "Check the owner and repository names and the token's Actions access, then try again.")
  if (output.truncated) tooLarge(`${request.owner}/${request.repo} workflow runs`)
  const envelope = plain(output.data) ? output.data : undefined
  if (envelope === undefined || !Array.isArray(envelope["workflow_runs"])) noList("workflow runs")
  const rows = (envelope["workflow_runs"] as unknown[])
    .filter(plain)
    .map((run) => ({
      id: numberCell(run["id"]),
      name: cell(run["display_title"]) ?? cell(run["name"]),
      workflow: cell(run["name"]),
      branch: cell(run["head_branch"]),
      status: cell(run["status"]),
      conclusion: cell(run["conclusion"]),
      event: cell(run["event"]),
      created_at: cell(run["created_at"]),
      updated_at: cell(run["updated_at"]),
      url: cell(run["html_url"], 2048),
    }))
  return { data: { columns: RUNS_COLUMNS, rows: rows.slice(0, limit) }, asOf: new Date(now).toISOString(), trust: "untrusted" }
}

const WORKFLOWS_COLUMNS: Table["columns"] = [
  { key: "id", label: "Workflow" },
  { key: "name", label: "Name" },
  { key: "path", label: "Path" },
  { key: "state", label: "State" },
  { key: "created_at", label: "Created" },
  { key: "updated_at", label: "Updated" },
  { key: "url", label: "URL" },
]

/** One repository's Actions workflow definitions as a table snapshot. */
export async function workflowsSnapshot(get: Get, request: RepoListRequest, now: number, service = "github"): Promise<TableSnapshot> {
  const limit = Math.max(1, Math.min(MAX_ROWS, request.limit ?? 50))
  const output = await get(`/repos/${request.owner}/${request.repo}/actions/workflows`, { per_page: limit }, 900_000)
  if (!output.ok) failed(output, "workflows", service, "Check the owner and repository names and the token's Actions access, then try again.")
  if (output.truncated) tooLarge(`${request.owner}/${request.repo} workflows`)
  const envelope = plain(output.data) ? output.data : undefined
  if (envelope === undefined || !Array.isArray(envelope["workflows"])) noList("workflows")
  const rows = (envelope["workflows"] as unknown[])
    .filter(plain)
    .map((workflow) => ({
      id: numberCell(workflow["id"]),
      name: cell(workflow["name"]),
      path: cell(workflow["path"]),
      state: cell(workflow["state"]),
      created_at: cell(workflow["created_at"]),
      updated_at: cell(workflow["updated_at"]),
      url: cell(workflow["html_url"], 2048),
    }))
  return { data: { columns: WORKFLOWS_COLUMNS, rows: rows.slice(0, limit) }, asOf: new Date(now).toISOString(), trust: "untrusted" }
}

const REPOS_COLUMNS: Table["columns"] = [
  { key: "full_name", label: "Repository" },
  { key: "owner", label: "Owner" },
  { key: "private", label: "Private" },
  { key: "archived", label: "Archived" },
  { key: "fork", label: "Fork" },
  { key: "language", label: "Language" },
  { key: "stars", label: "Stars" },
  { key: "updated_at", label: "Updated" },
  { key: "url", label: "URL" },
]

/** The signed-in user's repositories, most recently updated first, as a table snapshot. */
export async function reposSnapshot(get: Get, request: ReposRequest, now: number, service = "github"): Promise<TableSnapshot> {
  const limit = Math.max(1, Math.min(MAX_ROWS, request.limit ?? 50))
  const output = await get("/user/repos", { per_page: limit, sort: "updated", direction: "desc" }, 900_000)
  if (!output.ok) failed(output, "repositories", service, "Check the token's repository access, then try again.")
  if (output.truncated) tooLarge("the signed-in user's repositories")
  if (!Array.isArray(output.data)) noList("repositories")
  const rows = output.data
    .filter(plain)
    .map((repo) => ({
      full_name: cell(repo["full_name"]),
      owner: plain(repo["owner"]) ? cell(repo["owner"]["login"]) : null,
      private: boolCell(repo["private"]),
      archived: boolCell(repo["archived"]),
      fork: boolCell(repo["fork"]),
      language: cell(repo["language"]),
      stars: numberCell(repo["stargazers_count"]),
      updated_at: cell(repo["updated_at"]),
      url: cell(repo["html_url"], 2048),
    }))
  return { data: { columns: REPOS_COLUMNS, rows: rows.slice(0, limit) }, asOf: new Date(now).toISOString(), trust: "untrusted" }
}
