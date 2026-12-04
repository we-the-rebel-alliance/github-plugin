/**
 * `issues`: one repository's issues and pull requests as the contract's `table` output.
 *
 * One GraphQL read selects only the fields a dashboard shows, so a page of issues never carries every issue body. The
 * source answers a sample, newest update first, capped by the method's `limit`.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { ApiOutput } from "./api.ts"

export type IssuesState = "open" | "closed" | "all"
export type IssuesKind = "issues" | "pull_requests" | "both"

/** The method's input after the contract checked it; every field the source's params supply. */
export interface IssuesRequest {
  readonly owner: string
  readonly repo: string
  readonly state?: IssuesState
  readonly kind?: IssuesKind
  readonly limit?: number
}

/** The contract's `table` output. */
export interface IssuesTable {
  readonly columns: readonly { readonly key: string; readonly label: string }[]
  readonly rows: readonly Readonly<Record<string, string | number | boolean | null>>[]
}

/** What the provider answers; the handler adds the account. */
export interface IssuesSnapshot {
  readonly data: IssuesTable
  readonly asOf: string
  readonly trust: "untrusted"
}

/** One GraphQL call, as the provider client sends it. */
export type GraphqlCall = (query: string, variables: Readonly<Record<string, unknown>>) => Promise<ApiOutput>

/** As many rows as the table output allows. */
const MAX_ROWS = 100
/** A table cell holds at most 200 characters. */
const CELL_MAX = 200

const COLUMNS: IssuesTable["columns"] = [
  { key: "kind", label: "Kind" },
  { key: "number", label: "Number" },
  { key: "title", label: "Title" },
  { key: "state", label: "State" },
  { key: "labels", label: "Labels" },
  { key: "closed_at", label: "Closed" },
  { key: "updated_at", label: "Updated" },
  { key: "url", label: "URL" },
]

/** The fields both a repository issue and a pull request carry. */
const QUERY = `query Issues(
  $owner: String!
  $repo: String!
  $issueStates: [IssueState!]!
  $pullRequestStates: [PullRequestState!]!
  $first: Int!
  $withIssues: Boolean!
  $withPullRequests: Boolean!
) {
  repository(owner: $owner, name: $repo) {
    issues(first: $first, states: $issueStates, orderBy: { field: UPDATED_AT, direction: DESC }) @include(if: $withIssues) {
      nodes {
        number
        title
        state
        author { login }
        labels(first: 20) { nodes { name } }
        assignees(first: 20) { nodes { login } }
        comments { totalCount }
        createdAt
        updatedAt
        closedAt
        url
      }
    }
    pullRequests(first: $first, states: $pullRequestStates, orderBy: { field: UPDATED_AT, direction: DESC }) @include(if: $withPullRequests) {
      nodes {
        number
        title
        state
        isDraft
        author { login }
        labels(first: 20) { nodes { name } }
        assignees(first: 20) { nodes { login } }
        comments { totalCount }
        createdAt
        updatedAt
        closedAt
        mergedAt
        url
      }
    }
  }
}`

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** A string cell, cut to the table's limit; undefined becomes null. */
function cell(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return null
  return value.length <= CELL_MAX ? value : `${value.slice(0, CELL_MAX - 3)}...`
}

/** The nodes of a connection, or none when the field was left out. */
function nodes(value: unknown): Record<string, unknown>[] {
  if (!plain(value) || !Array.isArray(value.nodes)) return []
  return value.nodes.filter(plain)
}

/** The logins or names of a connection's nodes, comma-separated. */
function names(value: unknown, field: string): string | null {
  const found = nodes(value)
    .map((node) => node[field])
    .filter((name): name is string => typeof name === "string" && name !== "")
  return found.length === 0 ? null : found.join(", ")
}

/** One issue or pull request as a table row; the extra cells are there for a pick even when no column shows them. */
function row(kind: "issue" | "pull_request", node: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const author = plain(node.author) ? cell(node.author.login) : null
  const comments = plain(node.comments) && typeof node.comments.totalCount === "number" ? node.comments.totalCount : null
  const closed = cell(node.closedAt) ?? cell(node.mergedAt)
  return {
    kind,
    number: typeof node.number === "number" ? node.number : null,
    title: cell(node.title),
    state: cell(node.state)?.toLowerCase() ?? null,
    labels: cell(names(node.labels, "name")),
    closed_at: closed,
    updated_at: cell(node.updatedAt),
    url: cell(node.url),
    author,
    assignees: cell(names(node.assignees, "login")),
    comments,
    created_at: cell(node.createdAt),
    merged_at: cell(node.mergedAt),
    draft: typeof node.isDraft === "boolean" ? node.isDraft : null,
  }
}

/** Newest update first, then the larger number; a row without a time goes last. */
function byUpdated(left: Record<string, string | number | boolean | null>, right: Record<string, string | number | boolean | null>): number {
  const a = typeof left.updated_at === "string" ? left.updated_at : ""
  const b = typeof right.updated_at === "string" ? right.updated_at : ""
  if (a !== b) return b.localeCompare(a)
  const leftNumber = typeof left.number === "number" ? left.number : 0
  const rightNumber = typeof right.number === "number" ? right.number : 0
  return rightNumber - leftNumber
}

/** The first GraphQL error's message, cut to one line, or undefined when GitHub sent none. */
function graphqlError(value: unknown): string | undefined {
  if (!plain(value) || !Array.isArray(value.errors)) return undefined
  for (const error of value.errors) {
    if (!plain(error) || typeof error.message !== "string" || error.message.trim() === "") continue
    const message = error.message.replace(/\s+/g, " ").trim()
    return message.length <= CELL_MAX ? message : `${message.slice(0, CELL_MAX - 3)}...`
  }
  return undefined
}

/** A repository's issues and pull requests as the table output; throws a contract SourceError on a failed read. */
export async function issuesSnapshot(call: GraphqlCall, request: IssuesRequest, now: number): Promise<IssuesSnapshot> {
  const state = request.state ?? "open"
  const kind = request.kind ?? "both"
  const limit = Math.max(1, Math.min(MAX_ROWS, request.limit ?? 50))
  const issueStates = state === "open" ? ["OPEN"] : state === "closed" ? ["CLOSED"] : ["OPEN", "CLOSED"]
  const pullRequestStates = state === "open" ? ["OPEN"] : state === "closed" ? ["CLOSED", "MERGED"] : ["OPEN", "CLOSED", "MERGED"]
  const output = await call(QUERY, {
    owner: request.owner,
    repo: request.repo,
    issueStates,
    pullRequestStates,
    first: limit,
    withIssues: kind !== "pull_requests",
    withPullRequests: kind !== "issues",
  })
  if (!output.ok) {
    const code = output.status === 401 ? "NEEDS_SIGN_IN" : output.status === 429 ? "RATE_LIMITED" : "UNAVAILABLE"
    const error = graphqlError(output.data)
    throw new SourceError({
      code,
      what:
        error === undefined
          ? `GitHub answered the issues read for ${request.owner}/${request.repo} with ${output.status}`
          : `GitHub answered the issues read for ${request.owner}/${request.repo} with a GraphQL error: ${error}`,
      next: output.nextStep ?? "Check the owner and repository names, then try again.",
    })
  }
  if (output.truncated) {
    throw new SourceError({
      code: "TOO_LARGE",
      what: `GitHub's answer for ${request.owner}/${request.repo} was larger than the plugin reads whole`,
      next: "Ask for fewer rows with limit, or narrow state or kind.",
    })
  }
  const envelope = plain(output.data) ? output.data : undefined
  const data = envelope !== undefined && plain(envelope.data) ? envelope.data : envelope
  const repository = data !== undefined && plain(data.repository) ? data.repository : undefined
  if (repository === undefined) {
    throw new SourceError({
      code: "UNAVAILABLE",
      what: `GitHub returned no repository ${request.owner}/${request.repo}`,
      next: "Check the owner and repository names, and that the sign-in can read the repository.",
    })
  }
  const rows = [
    ...(kind === "pull_requests" ? [] : nodes(repository.issues).map((node) => row("issue", node))),
    ...(kind === "issues" ? [] : nodes(repository.pullRequests).map((node) => row("pull_request", node))),
  ]
  rows.sort(byUpdated)
  return { data: { columns: COLUMNS, rows: rows.slice(0, limit) }, asOf: new Date(now).toISOString(), trust: "untrusted" }
}
