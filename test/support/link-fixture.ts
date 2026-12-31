/**
 * A synthetic GitHub stand-in for link-identity tests. Two accounts own separate repositories; two visible
 * repositories share issue and pull request numbers; a branch tip can move; and notifications cover issues, pull
 * requests, commits and discussions, enough to span more than one notification page. Every person, repository,
 * token and object here is invented. No network or user content is involved.
 */

/** The fixed clock the test pages are stamped with. */
export const LINK_NOW = Date.parse("2026-12-20T12:00:00.000Z")
/** The work account and its bearer token. */
export const LINK_WORK_ACCESS = "fixture-link-work-access"
/** The personal account and its bearer token. */
export const LINK_PERSONAL_ACCESS = "fixture-link-personal-access"
export const LINK_WORK_ID = "5242001"
export const LINK_PERSONAL_ID = "5242002"
export const LINK_WORK_LOGIN = "ana-work"
export const LINK_PERSONAL_LOGIN = "ana-personal"

/** The commit on the moving branch before it moves. */
export const LINK_SHA_BEFORE = "1111111111111111111111111111111111111111"
/** The commit the moving branch points at after it moves. */
export const LINK_SHA_AFTER = "2222222222222222222222222222222222222222"
/** A similar commit in the second repository. */
export const LINK_SHA_OTHER = "3333333333333333333333333333333333333333"

const WORK_COMMENT_ID = 5001
const OTHER_REVIEW_ID = 6002
const WORK_REVIEW_ID = 6001

interface FixtureItem {
  readonly id: number
  readonly owner: string
  readonly repo: string
  readonly number: number
  readonly title: string
  readonly body: string
  readonly state: "open" | "closed"
  readonly updated_at: string
  readonly user: string
  readonly labels: readonly { readonly name: string }[]
  readonly assignees: readonly { readonly login: string }[]
  readonly pull_request?: { readonly merged_at?: string }
}

const ITEMS: readonly FixtureItem[] = [
  {
    id: 7001,
    owner: "example",
    repo: "work",
    number: 7,
    title: "Queue migration notes",
    body: "The runbook is in the shared space.",
    state: "open",
    updated_at: "2026-12-10T10:00:00Z",
    user: LINK_WORK_LOGIN,
    labels: [{ name: "ops" }],
    assignees: [],
  },
  {
    id: 7002,
    owner: "example",
    repo: "other",
    number: 7,
    title: "Queue migration notes",
    body: "The same number in a second repository.",
    state: "open",
    updated_at: "2026-12-11T10:00:00Z",
    user: LINK_WORK_LOGIN,
    labels: [],
    assignees: [],
  },
  {
    id: 7003,
    owner: "example",
    repo: "private",
    number: 44,
    title: "Restricted migration plan",
    body: "Restricted work only.",
    state: "open",
    updated_at: "2026-12-12T10:00:00Z",
    user: LINK_WORK_LOGIN,
    labels: [],
    assignees: [],
  },
  {
    id: 7004,
    owner: "ana",
    repo: "personal",
    number: 7,
    title: "Personal queue notes",
    body: "Personal only.",
    state: "open",
    updated_at: "2026-12-13T10:00:00Z",
    user: LINK_PERSONAL_LOGIN,
    labels: [],
    assignees: [],
  },
  {
    id: 8001,
    owner: "example",
    repo: "work",
    number: 8,
    title: "Retry the webhook delivery",
    body: "Adds retries and a dead-letter queue.",
    state: "closed",
    updated_at: "2026-12-14T10:00:00Z",
    user: "sam-work",
    labels: [],
    assignees: [{ login: LINK_WORK_LOGIN }],
    pull_request: { merged_at: "2026-12-14T11:00:00Z" },
  },
  {
    id: 8002,
    owner: "example",
    repo: "other",
    number: 8,
    title: "Retry the webhook delivery",
    body: "A similar pull request in another repository.",
    state: "open",
    updated_at: "2026-12-14T12:00:00Z",
    user: LINK_WORK_LOGIN,
    labels: [],
    assignees: [],
    pull_request: {},
  },
  {
    id: 8003,
    owner: "example",
    repo: "private",
    number: 8,
    title: "Restricted rework",
    body: "Restricted pull request.",
    state: "open",
    updated_at: "2026-12-14T13:00:00Z",
    user: LINK_WORK_LOGIN,
    labels: [],
    assignees: [],
    pull_request: {},
  },
]

interface FixtureCommit {
  readonly sha: string
  readonly owner: string
  readonly repo: string
  readonly branch: string
  readonly message: string
  readonly date: string
}

const COMMITS: readonly FixtureCommit[] = [
  {
    sha: LINK_SHA_OTHER,
    owner: "example",
    repo: "other",
    branch: "other-tip",
    message: "Move the queue retry",
    date: "2026-12-15T09:00:00Z",
  },
  {
    sha: LINK_SHA_BEFORE,
    owner: "example",
    repo: "work",
    branch: "queue-tip",
    message: "Move the queue retry",
    date: "2026-12-15T10:00:00Z",
  },
]

interface FixtureNotification {
  readonly id: string
  readonly updated_at: string
  readonly reason: string
  readonly unread?: boolean
  readonly subject: { readonly type: string; readonly title: string; readonly url?: string }
  readonly repository: { readonly full_name: string; readonly html_url: string }
}

const WORK_NOTIFICATIONS: readonly FixtureNotification[] = [
  {
    id: "9001",
    updated_at: "2026-12-18T10:00:00Z",
    reason: "mention",
    unread: true,
    subject: { type: "Issue", title: "Queue migration notes", url: "https://api.github.com/repos/example/work/issues/7" },
    repository: { full_name: "example/work", html_url: "https://github.com/example/work" },
  },
  {
    id: "9002",
    updated_at: "2026-12-18T09:00:00Z",
    reason: "comment",
    subject: { type: "PullRequest", title: "Retry the webhook delivery", url: "https://api.github.com/repos/example/other/pulls/8" },
    repository: { full_name: "example/other", html_url: "https://github.com/example/other" },
  },
  {
    id: "9003",
    updated_at: "2026-12-18T08:00:00Z",
    reason: "subscribed",
    subject: { type: "Commit", title: "Move the queue retry", url: `https://api.github.com/repos/example/work/commits/${LINK_SHA_BEFORE}` },
    repository: { full_name: "example/work", html_url: "https://github.com/example/work" },
  },
  {
    id: "9004",
    updated_at: "2026-12-18T07:00:00Z",
    reason: "subscribed",
    subject: { type: "Discussion", title: "Queue design", url: "https://api.github.com/repos/example/work/discussions/5" },
    repository: { full_name: "example/work", html_url: "https://github.com/example/work" },
  },
  ...Array.from({ length: 54 }, (_, index): FixtureNotification => ({
    id: String(9005 + index),
    updated_at: new Date(Date.parse("2026-12-17T00:00:00Z") + index * 60_000).toISOString().replace(".000Z", "Z"),
    reason: "subscribed",
    subject: {
      type: "Discussion",
      title: `Queue topic ${index + 1}`,
      url: `https://api.github.com/repos/example/work/discussions/${100 + index}`,
    },
    repository: { full_name: "example/work", html_url: "https://github.com/example/work" },
  })),
]

const PERSONAL_NOTIFICATIONS: readonly FixtureNotification[] = [
  {
    id: "8001",
    updated_at: "2026-12-18T06:00:00Z",
    reason: "subscribed",
    unread: true,
    subject: { type: "Issue", title: "Personal queue notes", url: "https://api.github.com/repos/ana/personal/issues/7" },
    repository: { full_name: "ana/personal", html_url: "https://github.com/ana/personal" },
  },
]

const ACCOUNTS = [
  { login: LINK_WORK_LOGIN, id: LINK_WORK_ID, access: LINK_WORK_ACCESS, repositories: new Set(["example/work", "example/other", "example/private"]) },
  { login: LINK_PERSONAL_LOGIN, id: LINK_PERSONAL_ID, access: LINK_PERSONAL_ACCESS, repositories: new Set(["ana/personal"]) },
] as const

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } })
}

function pageOf<T>(items: readonly T[], url: URL): { items: T[]; total: number } {
  const rawPerPage = Number.parseInt(url.searchParams.get("per_page") ?? "30", 10)
  const rawPage = Number.parseInt(url.searchParams.get("page") ?? "1", 10)
  const perPage = Number.isFinite(rawPerPage) && rawPerPage > 0 ? rawPerPage : 30
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1
  return { items: items.slice((page - 1) * perPage, page * perPage), total: items.length }
}

function between(at: string, from: string | undefined, to: string | undefined): boolean {
  const time = Date.parse(at)
  return Number.isFinite(time) && (from === undefined || time >= Date.parse(from)) && (to === undefined || time <= Date.parse(to))
}

function range(query: string, key: string): { from?: string | undefined; to?: string | undefined } {
  const match = new RegExp(`${key}:(\\S+?)\\.\\.(\\S+?)(?:\\s|$)`).exec(query)
  return match ? { from: match[1], to: match[2] } : {}
}

function isPullRequest(item: FixtureItem): boolean {
  return item.pull_request !== undefined
}

function webUrl(item: FixtureItem): string {
  return `https://github.com/${item.owner}/${item.repo}/${isPullRequest(item) ? "pull" : "issues"}/${item.number}`
}

function graphqlNode(item: FixtureItem, pullRequest: boolean): Record<string, unknown> {
  return {
    number: item.number,
    title: item.title,
    state: pullRequest ? (item.pull_request?.merged_at !== undefined ? "MERGED" : item.state.toUpperCase()) : item.state.toUpperCase(),
    isDraft: pullRequest ? false : undefined,
    author: { login: item.user },
    labels: { nodes: item.labels },
    assignees: { nodes: item.assignees },
    comments: { totalCount: 0 },
    createdAt: item.updated_at,
    updatedAt: item.updated_at,
    closedAt: item.state === "closed" ? (item.pull_request?.merged_at ?? item.updated_at) : undefined,
    mergedAt: item.pull_request?.merged_at,
    url: webUrl(item),
  }
}

function searchItem(item: FixtureItem): Record<string, unknown> {
  return {
    id: item.id,
    number: item.number,
    title: item.title,
    body: item.body,
    state: item.state,
    updated_at: item.updated_at,
    html_url: webUrl(item),
    repository_url: `https://api.github.com/repos/${item.owner}/${item.repo}`,
    user: { login: item.user },
    labels: item.labels,
    assignees: item.assignees,
    ...(item.pull_request === undefined ? {} : { pull_request: item.pull_request }),
  }
}

function commitItem(commit: FixtureCommit): Record<string, unknown> {
  return {
    sha: commit.sha,
    // GitHub's search answers normally name the commit id; this fixture deliberately names the branch, whose tip moves,
    // so a client that echoes the URL rather than the commit id follows the branch to another commit.
    html_url: `https://github.com/${commit.owner}/${commit.repo}/commit/${commit.branch}`,
    repository: { full_name: `${commit.owner}/${commit.repo}` },
    commit: {
      message: commit.message,
      author: { name: "Ana Work", email: "ana@example.test", date: commit.date },
      committer: { date: commit.date },
    },
    author: { login: LINK_WORK_LOGIN },
  }
}

/** What the fixture recorded, and the branch-tip control the tests use to move a branch. */
export interface LinkFixture {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>
  readonly calls: readonly string[]
  readonly writes: { comments: number; reviews: number }
  moveBranch(owner: string, repo: string, branch: string, sha: string): void
  branchTip(owner: string, repo: string, branch: string): string | undefined
}

/** A fresh link fixture with its own state for one test. */
export function createLinkFixture(): LinkFixture {
  const calls: string[] = []
  const writes = { comments: 0, reviews: 0 }
  const branchTips = new Map<string, string>([
    ["example/work:queue-tip", LINK_SHA_BEFORE],
    ["example/other:other-tip", LINK_SHA_OTHER],
  ])

  const accountFor = (init: RequestInit): (typeof ACCOUNTS)[number] | undefined => {
    const authorization = new Headers(init.headers).get("authorization")
    const token = authorization?.replace(/^Bearer\s+/i, "")
    return ACCOUNTS.find((account) => account.access === token)
  }

  const visible = (account: (typeof ACCOUNTS)[number], owner: string, repo: string): boolean => account.repositories.has(`${owner}/${repo}`)

  const fetch = async (raw: string, init: RequestInit): Promise<Response> => {
    const url = new URL(raw)
    const pathname = url.pathname.replace(/^\/api\/v3(?=\/)/, "")
    const method = init.method ?? "GET"
    calls.push(`${method} ${pathname}${url.search}`)
    const account = accountFor(init)
    if (account === undefined) return json({ message: "Bad credentials" }, 401)

    if (pathname === "/user") return json({ id: Number(account.id), login: account.login })

    if (pathname === "/search/issues" && method === "GET") {
      const query = url.searchParams.get("q") ?? ""
      const pullRequest = query.includes("is:pull-request")
      const excluded = /-involves:(\S+)/.exec(query)?.[1]
      const involved = /involves:(\S+)/.exec(query)?.[1]
      if (query.includes("review-requested:") && excluded !== undefined) {
        return json({ total_count: 0, incomplete_results: false, items: [] })
      }
      const matched = ITEMS.filter((item) => isPullRequest(item) === pullRequest)
        .filter((item) => visible(account, item.owner, item.repo))
        .filter((item) => involved === undefined || item.user === involved || item.assignees.some((assignee) => assignee.login === involved))
        .filter((item) => between(item.updated_at, range(query, "updated").from, range(query, "updated").to))
        .sort((left, right) => left.updated_at.localeCompare(right.updated_at))
        .map(searchItem)
      const page = pageOf(matched, url)
      return json({ total_count: page.total, incomplete_results: false, items: page.items })
    }

    if (pathname === "/search/commits" && method === "GET") {
      const query = url.searchParams.get("q") ?? ""
      const matched = COMMITS.filter((commit) => visible(account, commit.owner, commit.repo))
        .filter((commit) => between(commit.date, range(query, "committer-date").from, range(query, "committer-date").to))
        .sort((left, right) => left.date.localeCompare(right.date))
        .map((commit) => commitItem(commit))
      const page = pageOf(matched, url)
      return json({ total_count: page.total, incomplete_results: false, items: page.items })
    }

    if (pathname === "/notifications" && method === "GET") {
      const source = account.login === LINK_WORK_LOGIN ? WORK_NOTIFICATIONS : PERSONAL_NOTIFICATIONS
      const since = url.searchParams.get("since") ?? undefined
      const before = url.searchParams.get("before") ?? undefined
      const matched = source
        .filter((notification) => between(notification.updated_at, since, before))
        .toSorted((left, right) => right.updated_at.localeCompare(left.updated_at))
      return json(pageOf(matched, url).items)
    }

    const repoMatch = /^\/repos\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(pathname)
    if (repoMatch !== null) {
      const owner = repoMatch[1]!
      const repo = repoMatch[2]!
      const rest = repoMatch[3] ?? ""
      if (!visible(account, owner, repo)) return json({ message: "Not Found" }, 404)

      if (rest === "" && method === "GET") return json({ full_name: `${owner}/${repo}`, default_branch: "main" })

      const commentPath = /^issues\/([0-9]{1,12})\/comments$/.exec(rest)
      if (commentPath !== null && method === "POST") {
        const number = Number.parseInt(commentPath[1]!, 10)
        const item = ITEMS.find((held) => held.owner === owner && held.repo === repo && held.number === number)
        if (item === undefined) return json({ message: "Not Found" }, 404)
        writes.comments++
        const id = owner === "example" && repo === "work" && number === 7 ? WORK_COMMENT_ID : 5002 + writes.comments
        const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>
        return json(
          {
            id,
            body: body["body"],
            html_url: `https://github.com/${owner}/${repo}/${isPullRequest(item) ? "pull" : "issues"}/${number}#issuecomment-${id}`,
          },
          201,
        )
      }

      const issuePath = /^issues\/([0-9]{1,12})$/.exec(rest)
      if (issuePath !== null && method === "GET") {
        const number = Number.parseInt(issuePath[1]!, 10)
        const item = ITEMS.find((held) => held.owner === owner && held.repo === repo && held.number === number)
        return item === undefined ? json({ message: "Not Found" }, 404) : json({ ...searchItem(item), html_url: webUrl(item) })
      }

      const reviewPath = /^pulls\/([0-9]{1,12})\/reviews$/.exec(rest)
      if (reviewPath !== null && method === "POST") {
        const number = Number.parseInt(reviewPath[1]!, 10)
        const item = ITEMS.find((held) => held.owner === owner && held.repo === repo && held.number === number && isPullRequest(held))
        if (item === undefined) return json({ message: "Not Found" }, 404)
        writes.reviews++
        const id =
          owner === "example" && repo === "work" && number === 8
            ? WORK_REVIEW_ID
            : owner === "example" && repo === "other" && number === 8
              ? OTHER_REVIEW_ID
              : OTHER_REVIEW_ID + 1 + writes.reviews
        const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>
        return json(
          {
            id,
            state: body["event"] ?? "COMMENT",
            html_url: `https://github.com/${owner}/${repo}/pull/${number}#pullrequestreview-${id}`,
          },
          200,
        )
      }
      return json({ message: "Not Found" }, 404)
    }

    if (pathname === "/graphql" && method === "POST") {
      const body = JSON.parse(String(init.body)) as { query?: string; variables?: Record<string, unknown> }
      if (typeof body.query === "string" && /\bissues\s*\(/.test(body.query) && /\bpullRequests\s*\(/.test(body.query)) {
        const variables = body.variables ?? {}
        const owner = typeof variables["owner"] === "string" ? variables["owner"] : ""
        const repo = typeof variables["repo"] === "string" ? variables["repo"] : ""
        if (!visible(account, owner, repo)) {
          return json({
            data: { repository: null },
            errors: [{ message: `Could not resolve to a Repository with the name '${owner}/${repo}'.` }],
          })
        }
        const issueStates = Array.isArray(variables["issueStates"]) ? variables["issueStates"].map(String) : ["OPEN", "CLOSED"]
        const pullRequestStates = Array.isArray(variables["pullRequestStates"]) ? variables["pullRequestStates"].map(String) : ["OPEN", "CLOSED", "MERGED"]
        const first = typeof variables["first"] === "number" ? variables["first"] : 50
        const withIssues = variables["withIssues"] !== false
        const withPullRequests = variables["withPullRequests"] !== false
        const issues = withIssues
          ? ITEMS.filter((item) => item.owner === owner && item.repo === repo && !isPullRequest(item))
              .filter((item) => issueStates.includes(item.state.toUpperCase()))
              .toSorted((left, right) => right.updated_at.localeCompare(left.updated_at))
              .slice(0, first)
              .map((item) => graphqlNode(item, false))
          : []
        const pullRequests = withPullRequests
          ? ITEMS.filter((item) => item.owner === owner && item.repo === repo && isPullRequest(item))
              .filter((item) => pullRequestStates.includes(item.pull_request?.merged_at === undefined ? item.state.toUpperCase() : "MERGED"))
              .toSorted((left, right) => right.updated_at.localeCompare(left.updated_at))
              .slice(0, first)
              .map((item) => graphqlNode(item, true))
          : []
        return json({ data: { repository: { issues: { nodes: issues }, pullRequests: { nodes: pullRequests } } } })
      }
      const read = typeof body.query === "string" && /^\s*(?:query\b|\{)/.test(body.query)
      return json(read ? { data: { viewer: { login: account.login } } } : { data: { addStar: { clientMutationId: null } } })
    }

    return json({ message: "Not Found" }, 404)
  }

  return {
    fetch,
    calls,
    writes,
    moveBranch(owner, repo, branch, sha) {
      branchTips.set(`${owner}/${repo}:${branch}`, sha)
    },
    branchTip(owner, repo, branch) {
      return branchTips.get(`${owner}/${repo}:${branch}`)
    },
  }
}
