// A deterministic fake of the GitHub endpoints the plugin calls. It answers the REST reads, the GraphQL endpoint and
// the device-flow token check, with two invented accounts. Nothing here is real: the people, repositories, issues and
// tokens are invented, and a token or account id that looks real is not.
import type { Credential } from "../../src/provider/client.ts"

/** The fixed clock every recorded answer is stamped with. */
export const NOW = Date.parse("2026-11-25T09:00:00.000Z")

/** The two invented accounts. The fake accepts these values as its bearer credentials. */
export const WORK_ACCESS = "fixture-work-access"
const PERSONAL_ACCESS = "fixture-personal-access"

export const ACCOUNTS: Readonly<Record<string, Credential>> = {
  work: {
    get token() {
      return WORK_ACCESS
    },
    id: "4242001",
    login: "ana-work",
    issuer: "https://github.com",
    revision: "fixture-work|github-token|4242001|ana-work|github.com|https://github.com",
  },
  personal: {
    get token() {
      return PERSONAL_ACCESS
    },
    id: "4242002",
    login: "ana-personal",
    issuer: "https://github.com",
    revision: "fixture-personal|github-token|4242002|ana-personal|github.com|https://github.com",
  },
}

const USER_IDS: Readonly<Record<string, number>> = { "ana-work": 4242001, "ana-personal": 4242002 }

interface RawIssue {
  readonly id: number
  readonly number: number
  readonly title: string
  readonly body: string
  readonly state: string
  readonly updated_at: string
  readonly html_url: string
  readonly repository_url: string
  readonly user: { readonly login: string }
  readonly labels: readonly { readonly name: string }[]
  readonly assignees: readonly { readonly login: string }[]
  readonly pull_request?: { readonly merged_at?: string }
}

interface RawCommit {
  readonly sha: string
  readonly html_url: string
  readonly repository: { readonly full_name: string }
  readonly commit: {
    readonly message: string
    readonly author: { readonly name: string; readonly email: string; readonly date: string }
    readonly committer: { readonly date: string }
  }
  readonly author: { readonly login: string }
}

interface RawNotification {
  readonly id: string
  readonly updated_at: string
  readonly reason: string
  readonly unread?: boolean
  readonly subject: { readonly type: string; readonly title: string; readonly url?: string }
  readonly repository: { readonly full_name: string; readonly html_url: string }
}

interface AccountData {
  readonly issues: readonly RawIssue[]
  readonly commits: readonly RawCommit[]
  readonly notifications: readonly RawNotification[]
}

const WORK: AccountData = {
  issues: [
    {
      id: 7001,
      number: 7,
      title: "Queue migration notes",
      body: "The queue migration is on for Thursday. The runbook is in the shared space.",
      state: "open",
      updated_at: "2026-11-20T10:00:00Z",
      html_url: "https://github.com/example/work/issues/7",
      repository_url: "https://api.github.com/repos/example/work",
      user: { login: "ana-work" },
      labels: [{ name: "ops" }],
      assignees: [],
    },
    {
      id: 8001,
      number: 8,
      title: "Retry the webhook delivery",
      body: "Adds retries and a dead-letter queue.",
      state: "closed",
      updated_at: "2026-11-21T12:00:00Z",
      html_url: "https://github.com/example/work/pull/8",
      repository_url: "https://api.github.com/repos/example/work",
      user: { login: "sam-work" },
      labels: [],
      assignees: [{ login: "ana-work" }],
      pull_request: { merged_at: "2026-11-21T12:00:00Z" },
    },
  ],
  commits: [
    {
      sha: "1a2b3c4d5e6f",
      html_url: "https://github.com/example/work/commit/1a2b3c4d5e6f",
      repository: { full_name: "example/work" },
      commit: {
        message: "Fix the queue worker\n\nThe worker now retries.",
        author: { name: "Ana Work", email: "ana@example.test", date: "2026-11-22T09:00:00Z" },
        committer: { date: "2026-11-22T09:00:00Z" },
      },
      author: { login: "ana-work" },
    },
  ],
  notifications: [
    {
      id: "101",
      updated_at: "2026-11-23T08:00:00Z",
      reason: "mention",
      unread: true,
      subject: { type: "Discussion", title: "Design review" },
      repository: { full_name: "example/work", html_url: "https://github.com/example/work" },
    },
    {
      id: "102",
      updated_at: "2026-11-22T08:00:00Z",
      reason: "subscribed",
      subject: { type: "Issue", title: "Queue migration notes", url: "https://api.github.com/repos/example/work/issues/7" },
      repository: { full_name: "example/work", html_url: "https://github.com/example/work" },
    },
  ],
}

const PERSONAL: AccountData = {
  issues: [
    {
      id: 3001,
      number: 3,
      title: "Weekend reading",
      body: "A link to read later.",
      state: "open",
      updated_at: "2026-11-19T09:00:00Z",
      html_url: "https://github.com/ana/personal/issues/3",
      repository_url: "https://api.github.com/repos/ana/personal",
      user: { login: "ana-personal" },
      labels: [],
      assignees: [],
    },
  ],
  commits: [
    {
      sha: "9f8e7d6c5b4a",
      html_url: "https://github.com/ana/personal/commit/9f8e7d6c5b4a",
      repository: { full_name: "ana/personal" },
      commit: {
        message: "Tidy the notes",
        author: { name: "Ana Personal", email: "ana@example.test", date: "2026-11-18T08:00:00Z" },
        committer: { date: "2026-11-18T08:00:00Z" },
      },
      author: { login: "ana-personal" },
    },
  ],
  notifications: [
    {
      id: "202",
      updated_at: "2026-11-17T07:00:00Z",
      reason: "subscribed",
      subject: { type: "Release", title: "v1.2.0" },
      repository: { full_name: "ana/personal", html_url: "https://github.com/ana/personal" },
    },
  ],
}

const DATA: Readonly<Record<string, AccountData>> = { "ana-work": WORK, "ana-personal": PERSONAL }

/** Fixture releases for the snapshot source. */
const RELEASES = [
  {
    id: 9001,
    tag_name: "v1.2.0",
    name: "Retry release",
    draft: false,
    prerelease: false,
    published_at: "2026-11-21T12:00:00Z",
    html_url: "https://github.com/example/work/releases/tag/v1.2.0",
    author: { login: "ana-work" },
  },
  {
    id: 9002,
    tag_name: "v1.3.0-rc.1",
    name: "Draft release",
    draft: true,
    prerelease: true,
    published_at: null,
    html_url: "https://github.com/example/work/releases/tag/v1.3.0-rc.1",
    author: { login: "ana-work" },
  },
]

/** Fixture Actions workflows for the snapshot sources. */
const WORKFLOWS = [
  {
    id: 101,
    name: "CI",
    path: ".github/workflows/ci.yml",
    state: "active",
    created_at: "2026-11-01T08:00:00Z",
    updated_at: "2026-11-20T08:00:00Z",
    html_url: "https://github.com/example/work/blob/main/.github/workflows/ci.yml",
  },
  {
    id: 102,
    name: "Release",
    path: ".github/workflows/release.yml",
    state: "active",
    created_at: "2026-11-02T08:00:00Z",
    updated_at: "2026-11-22T08:00:00Z",
    html_url: "https://github.com/example/work/blob/main/.github/workflows/release.yml",
  },
]

/** Fixture workflow runs for the runs source. */
const RUNS = [
  {
    id: 8001,
    name: "CI",
    display_title: "Retry the webhook delivery",
    head_branch: "queue-retry",
    status: "completed",
    conclusion: "success",
    event: "pull_request",
    created_at: "2026-11-24T09:00:00Z",
    updated_at: "2026-11-24T09:05:00Z",
    html_url: "https://github.com/example/work/actions/runs/8001",
  },
  {
    id: 8002,
    name: "Release",
    display_title: "Release v1.2.0",
    head_branch: "main",
    status: "in_progress",
    conclusion: null,
    event: "workflow_dispatch",
    created_at: "2026-11-25T08:00:00Z",
    updated_at: "2026-11-25T08:01:00Z",
    html_url: "https://github.com/example/work/actions/runs/8002",
  },
]

/** Fixture repositories for the signed-in user's repository list. */
const USER_REPOS = [
  {
    full_name: "example/work",
    owner: { login: "example" },
    private: true,
    archived: false,
    fork: false,
    language: "TypeScript",
    stargazers_count: 7,
    updated_at: "2026-11-24T10:00:00Z",
    html_url: "https://github.com/example/work",
  },
  {
    full_name: "ana/personal",
    owner: { login: "ana" },
    private: false,
    archived: false,
    fork: true,
    language: "Markdown",
    stargazers_count: 2,
    updated_at: "2026-11-19T09:00:00Z",
    html_url: "https://github.com/ana/personal",
  },
]

/** A title longer than one table cell, so the 200-character cut is visible. */
const LONG_TITLE = `A title that is too long for one table cell ${"and keeps going ".repeat(12)}`

/** Extra work issues for the issues source: a closed issue, a second open issue and a long open title. */
export const EXTRA_WORK_ISSUES: readonly RawIssue[] = [
  {
    id: 9001,
    number: 9,
    title: "Closed follow-up",
    body: "Closed after the queue migration.",
    state: "closed",
    updated_at: "2026-11-22T10:00:00Z",
    html_url: "https://github.com/example/work/issues/9",
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: "ana-work" },
    labels: [],
    assignees: [],
  },
  {
    id: 10001,
    number: 10,
    title: "Second open issue",
    body: "Another open issue.",
    state: "open",
    updated_at: "2026-11-23T10:00:00Z",
    html_url: "https://github.com/example/work/issues/10",
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: "ana-work" },
    labels: [{ name: "ops" }],
    assignees: [],
  },
  {
    id: 11001,
    number: 11,
    title: LONG_TITLE,
    body: "A title long enough to need the table's cut.",
    state: "open",
    updated_at: "2026-11-24T10:00:00Z",
    html_url: "https://github.com/example/work/issues/11",
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: "ana-work" },
    labels: [],
    assignees: [],
  },
]

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } })
}

function number(value: string | null, fallback: number): number {
  const parsed = value === null ? Number.NaN : Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function between(at: string, from: string | undefined, to: string | undefined): boolean {
  const time = Date.parse(at)
  return Number.isFinite(time) && (from === undefined || time >= Date.parse(from)) && (to === undefined || time <= Date.parse(to))
}

function range(query: string, key: string): { from?: string | undefined; to?: string | undefined } {
  const match = new RegExp(`${key}:(\\S+?)\\.\\.(\\S+?)(?:\\s|$)`).exec(query)
  return match ? { from: match[1], to: match[2] } : {}
}

function pageOf<T>(items: readonly T[], url: URL): { items: T[]; total: number } {
  const perPage = number(url.searchParams.get("per_page"), 30)
  const page = number(url.searchParams.get("page"), 1)
  return { items: items.slice((page - 1) * perPage, page * perPage), total: items.length }
}

/** The repository a fixture account belongs to, such as example/work. */
function repositoryOf(account: AccountData): string | undefined {
  return account.issues[0]?.repository_url.replace("https://api.github.com/repos/", "")
}

/** GitHub's pull request state, where a merged one is MERGED rather than CLOSED. */
function pullRequestState(issue: RawIssue): string {
  return issue.pull_request?.merged_at !== undefined ? "MERGED" : issue.state.toUpperCase()
}

/** One issue or pull request in the GraphQL shapes the `issues` method selects. */
function graphqlNode(issue: RawIssue, pullRequest: boolean): Record<string, unknown> {
  return {
    number: issue.number,
    title: issue.title,
    state: pullRequest ? pullRequestState(issue) : issue.state.toUpperCase(),
    isDraft: pullRequest ? false : undefined,
    author: { login: issue.user.login },
    labels: { nodes: issue.labels.map((label) => ({ name: label.name })) },
    assignees: { nodes: issue.assignees.map((assignee) => ({ login: assignee.login })) },
    comments: { totalCount: 0 },
    createdAt: issue.updated_at,
    updatedAt: issue.updated_at,
    closedAt: issue.state === "closed" ? (issue.pull_request?.merged_at ?? issue.updated_at) : undefined,
    mergedAt: issue.pull_request?.merged_at,
    url: issue.html_url,
  }
}

/** The repository the `issues` query names, with only the states, kind and limit the query asks for. */
function graphqlRepository(account: AccountData, variables: Record<string, unknown>): Record<string, unknown> | null {
  const owner = typeof variables["owner"] === "string" ? variables["owner"] : ""
  const repo = typeof variables["repo"] === "string" ? variables["repo"] : ""
  if (`${owner}/${repo}` !== repositoryOf(account)) return null
  const issueStates = Array.isArray(variables["issueStates"]) ? variables["issueStates"].map(String) : ["OPEN", "CLOSED"]
  const pullRequestStates = Array.isArray(variables["pullRequestStates"]) ? variables["pullRequestStates"].map(String) : ["OPEN", "CLOSED", "MERGED"]
  const first = typeof variables["first"] === "number" ? variables["first"] : 50
  const withIssues = variables["withIssues"] !== false
  const withPullRequests = variables["withPullRequests"] !== false
  const issues = withIssues
    ? account.issues
        .filter((issue) => issue.pull_request === undefined && issueStates.includes(issue.state.toUpperCase()))
        .toSorted((left, right) => right.updated_at.localeCompare(left.updated_at))
        .slice(0, first)
        .map((issue) => graphqlNode(issue, false))
    : []
  const pullRequests = withPullRequests
    ? account.issues
        .filter((issue) => issue.pull_request !== undefined && pullRequestStates.includes(pullRequestState(issue)))
        .toSorted((left, right) => right.updated_at.localeCompare(left.updated_at))
        .slice(0, first)
        .map((issue) => graphqlNode(issue, true))
    : []
  return { issues: { nodes: issues }, pullRequests: { nodes: pullRequests } }
}

/** What one test adds to the work account: extra issues at times it chooses. */
export interface FakeOptions {
  readonly extraWorkIssues?: readonly RawIssue[]
  /** API paths that answer 500 this time, to exercise a partial page. */
  readonly failPaths?: readonly string[]
  /** Refuse REST and GraphQL paths for a repository another account owns, as GitHub does. */
  readonly strictRepositories?: boolean
}

interface FakeGitHub {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>
  readonly calls: readonly string[]
  /** The variables of each issues GraphQL read, so a test can check the state, kind and limit it sent. */
  readonly graphqlRequests: readonly Readonly<Record<string, unknown>>[]
  /** A login with no credential: its reads answer 401, as a revoked token does. */
  revoke(login: string): void
}

/** A fresh fake GitHub. Every instance starts empty, so a test gets the same answers every run. */
export function createFakeGitHub(options: FakeOptions = {}): FakeGitHub {
  const calls: string[] = []
  const graphqlRequests: Record<string, unknown>[] = []
  const revoked = new Set<string>()
  const data: Readonly<Record<string, AccountData>> =
    options.extraWorkIssues === undefined ? DATA : { ...DATA, "ana-work": { ...WORK, issues: [...WORK.issues, ...options.extraWorkIssues] } }

  const loginFor = (init: RequestInit): string | undefined => {
    const headers = new Headers(init.headers)
    const authorization = headers.get("authorization")
    const token = authorization?.replace(/^Bearer\s+/i, "")
    return Object.values(ACCOUNTS).find((account) => account.token === token)?.login
  }

  const fetch = async (raw: string, init: RequestInit): Promise<Response> => {
    const url = new URL(raw)
    // A GitHub Enterprise server serves the REST API under /api/v3; take that prefix off, as the host does.
    const pathname = url.pathname.replace(/^\/api\/v3(?=\/)/, "")
    const method = init.method ?? "GET"
    calls.push(`${method} ${pathname}${url.search}`)
    const login = loginFor(init)
    if (login === undefined || revoked.has(login)) return json({ message: "Bad credentials" }, 401)
    const account = data[login]
    if (account === undefined) return json({ message: "Bad credentials" }, 401)

    if (options.failPaths?.includes(pathname)) return json({ message: "Server error" }, 500)
    if (options.strictRepositories) {
      const repositoryPath = /^\/repos\/([^/]+)\/([^/]+)(?:\/|$)/.exec(pathname)
      if (repositoryPath !== null && `${repositoryPath[1]}/${repositoryPath[2]}` !== repositoryOf(account)) {
        return json({ message: "Not Found" }, 404)
      }
    }
    if (pathname === "/user") return json({ id: USER_IDS[login], login })
    if (pathname === "/user/repos" && method === "GET") {
      return json(pageOf(USER_REPOS, url).items)
    }
    if (pathname === "/repos/example/work/releases" && method === "GET") {
      return json(pageOf(RELEASES, url).items)
    }
    if (pathname === "/repos/example/work/releases" && method === "POST") {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>
      const tag = String(body["tag_name"] ?? "v0.0.0")
      return json(
        {
          id: 9003,
          tag_name: tag,
          name: body["name"] ?? tag,
          draft: body["draft"] === true,
          prerelease: body["prerelease"] === true,
          html_url: `https://github.com/example/work/releases/tag/${tag}`,
        },
        201,
      )
    }
    if (pathname === "/repos/example/work/actions/workflows" && method === "GET") {
      return json({ total_count: WORKFLOWS.length, workflows: pageOf(WORKFLOWS, url).items })
    }
    if (pathname === "/repos/example/work/actions/runs" && method === "GET") {
      return json({ total_count: RUNS.length, workflow_runs: pageOf(RUNS, url).items })
    }
    const dispatchPath = /^\/repos\/example\/work\/actions\/workflows\/([^/]+)\/dispatches$/.exec(pathname)
    if (dispatchPath !== null && method === "POST") {
      return new Response(null, { status: 204 })
    }
    if (pathname === "/repos/example/work/git/refs" && method === "POST") {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>
      return json({ ref: body["ref"], object: { sha: body["sha"], type: "commit" } }, 201)
    }
    if (pathname === "/search/issues") {
      const query = url.searchParams.get("q") ?? ""
      const pullRequest = query.includes("is:pull-request")
      const excluded = /-involves:(\S+)/.exec(query)?.[1]
      const issues = account.issues
        .filter((issue) => (issue.pull_request !== undefined) === pullRequest)
        .filter((issue) => {
          if (excluded === undefined) return true
          return issue.user.login !== excluded && !issue.assignees.some((assignee) => assignee.login === excluded)
        })
        .filter((issue) => between(issue.updated_at, range(query, "updated").from, range(query, "updated").to))
        .sort((left, right) => left.updated_at.localeCompare(right.updated_at))
      const page = pageOf(issues, url)
      return json({ total_count: page.total, incomplete_results: false, items: page.items })
    }
    if (pathname === "/search/commits") {
      const query = url.searchParams.get("q") ?? ""
      const commits = account.commits
        .filter((commit) => between(commit.commit.committer.date, range(query, "committer-date").from, range(query, "committer-date").to))
        .sort((left, right) => left.commit.committer.date.localeCompare(right.commit.committer.date))
      const page = pageOf(commits, url)
      return json({ total_count: page.total, incomplete_results: false, items: page.items })
    }
    if (pathname === "/notifications") {
      const since = url.searchParams.get("since")
      const before = url.searchParams.get("before")
      const notifications = account.notifications
        .filter((notification) => between(notification.updated_at, since ?? undefined, before ?? undefined))
        .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
      return json(pageOf(notifications, url).items)
    }
    const threadRead = /^\/notifications\/threads\/([0-9]{1,20})$/.exec(pathname)
    if (threadRead !== null && method === "PATCH") {
      const held = account.notifications.find((notification) => notification.id === threadRead[1])
      if (held === undefined) return json({ message: "Not Found" }, 404)
      return new Response(null, { status: 205 })
    }
    if (pathname === "/repos/example/work" && method === "GET") return json({ full_name: "example/work", default_branch: "main" })
    if (pathname === "/repos/example/work/issues" && method === "GET") {
      const perPage = number(url.searchParams.get("per_page"), 30)
      const page = number(url.searchParams.get("page"), 1)
      const items = account.issues.slice((page - 1) * perPage, page * perPage)
      const next = page * perPage < account.issues.length ? { link: `<https://api.github.com/repos/example/work/issues?per_page=${perPage}&page=${page + 1}>; rel="next"` } : {}
      return json(items, 200, next)
    }
    if (pathname === "/repos/example/work/issues" && method === "POST") {
      return json({ number: 9, title: "Created by a test" }, 201)
    }
    const issuePath = /^\/repos\/example\/work\/issues\/([0-9]{1,10})(?:\/(comments|labels|assignees))?$/.exec(pathname)
    if (issuePath !== null) {
      const number = Number.parseInt(issuePath[1]!, 10)
      const kind = issuePath[2]
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>
      if (kind === "comments" && method === "POST") {
        return json({ id: 5001, body: body["body"], html_url: `https://github.com/example/work/issues/${number}#issuecomment-5001` }, 201)
      }
      if (kind === "labels" && method === "POST") {
        return json({ number, labels: body["labels"] ?? [] }, 200)
      }
      if (kind === "assignees" && method === "POST") {
        const logins = Array.isArray(body["assignees"]) ? body["assignees"].map((login) => ({ login })) : []
        return json({ number, assignees: logins, html_url: `https://github.com/example/work/issues/${number}` }, 201)
      }
      if (kind === "assignees" && method === "DELETE") {
        return json({ number, assignees: [], html_url: `https://github.com/example/work/issues/${number}` }, 200)
      }
      if (kind === undefined && method === "PATCH") {
        return json({ number, title: body["title"] ?? "Queue migration notes", state: body["state"] ?? "open", html_url: `https://github.com/example/work/issues/${number}` }, 200)
      }
    }
    const pullPath = /^\/repos\/example\/work\/pulls\/([0-9]{1,10})\/(reviews|merge|requested_reviewers)$/.exec(pathname)
    if (pullPath !== null) {
      const number = Number.parseInt(pullPath[1]!, 10)
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>
      if (pullPath[2] === "reviews" && method === "POST") {
        return json({ id: 6001, state: body["event"], html_url: `https://github.com/example/work/pull/${number}#pullrequestreview-6001` }, 200)
      }
      if (pullPath[2] === "merge" && method === "PUT") {
        return json({ sha: "4d5e6f7a8b9c", merged: true, message: "Pull Request successfully merged" }, 200)
      }
      if (pullPath[2] === "requested_reviewers" && method === "POST") {
        const reviewers = Array.isArray(body["reviewers"]) ? body["reviewers"].map((login) => ({ login })) : []
        const teams = Array.isArray(body["team_reviewers"]) ? body["team_reviewers"].map((slug) => ({ slug })) : []
        return json({ number, requested_reviewers: reviewers, requested_teams: teams }, 201)
      }
    }
    const pullUpdate = /^\/repos\/example\/work\/pulls\/([0-9]{1,10})$/.exec(pathname)
    if (pullUpdate !== null && (method === "GET" || method === "PATCH")) {
      const number = Number.parseInt(pullUpdate[1]!, 10)
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>
      if (method === "GET") {
        const nodeId = number === 999 ? "PR_fixture_no_automerge" : `PR_fixture_${number}`
        return json(
          {
            number,
            node_id: nodeId,
            state: "open",
            html_url: `https://github.com/example/work/pull/${number}`,
            base: { repo: { full_name: "example/work" } },
          },
          200,
        )
      }
      return json(
        {
          number,
          title: body["title"] ?? "Retry the webhook delivery",
          state: body["state"] ?? "open",
          base: { ref: body["base"] ?? "main" },
          html_url: `https://github.com/example/work/pull/${number}`,
        },
        200,
      )
    }
    if (pathname === "/repos/example/work/pulls" && method === "POST") {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>
      return json({ number: 12, title: body["title"], html_url: "https://github.com/example/work/pull/12" }, 201)
    }
    if (pathname === "/repos/example/work/releases/assets/1" && method === "GET") {
      return new Response("fixture bytes", { status: 200, headers: { "content-type": "application/octet-stream" } })
    }
    if (pathname === "/graphql" && method === "POST") {
      const body = JSON.parse(String(init.body)) as { query?: string; variables?: Record<string, unknown> }
      if (typeof body.query === "string" && /\benablePullRequestAutoMerge\s*\(/.test(body.query)) {
        const variables = body.variables ?? {}
        graphqlRequests.push(variables)
        if (variables["expectedHeadOid"] !== undefined && (typeof variables["expectedHeadOid"] !== "string" || !/^[0-9a-f]{40}$/.test(variables["expectedHeadOid"]))) {
          return json({
            data: null,
            errors: [{ message: "Variable $expectedHeadOid of type GitObjectID was provided invalid value" }],
          })
        }
        if (variables["pullRequestId"] === "PR_fixture_no_automerge") {
          return json({
            data: { enablePullRequestAutoMerge: null },
            errors: [{ message: "Auto merge is not allowed for this repository" }],
          })
        }
        const prNumber = Number.parseInt(String(variables["pullRequestId"] ?? "").replace(/^PR_fixture_/, ""), 10) || 8
        return json({
          data: {
            enablePullRequestAutoMerge: {
              pullRequest: {
                number: prNumber,
                url: `https://github.com/example/work/pull/${prNumber}`,
                autoMergeRequest: {
                  enabledAt: "2026-11-25T09:00:00Z",
                  mergeMethod: variables["mergeMethod"] ?? "MERGE",
                },
              },
            },
          },
        })
      }
      if (typeof body.query === "string" && /\bissues\s*\(/.test(body.query) && /\bpullRequests\s*\(/.test(body.query)) {
        const variables = body.variables ?? {}
        graphqlRequests.push(variables)
        if (variables["repo"] === "forbidden") {
          return json({
            data: { repository: null },
            errors: [{ message: "Could not resolve to a Repository with the name 'example/forbidden'." }],
          })
        }
        return json({ data: { repository: graphqlRepository(account, variables) } })
      }
      const read = typeof body.query === "string" && /^\s*(?:query\b|\{)/.test(body.query)
      return json(read ? { data: { viewer: { login } } } : { data: { addStar: { clientMutationId: null } } })
    }
    return json({ message: "Not Found" }, 404)
  }

  return {
    fetch,
    calls,
    graphqlRequests,
    revoke(login: string) {
      revoked.add(login)
    },
  }
}
