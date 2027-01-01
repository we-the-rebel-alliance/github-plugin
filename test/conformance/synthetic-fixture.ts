// A complete programmatic synthetic GitHub provider fixture for plugin-contract conformance.
//
// The fixture is built only through the matching public syntheticProviderFixture factory. Its state is an
// independent mutable simulation of two synthetic accounts, repositories, activity sources, inbox items and vendor
// MCP mutations. Fetch and MCP callbacks validate the actual method, alias, destination and payload, derive the
// observed effect from those values, mutate the state before recording the effect (so an armed uncertain fault
// still leaves the real transition) and reject unknown or malformed calls without any state change or effect.
import { isDeepStrictEqual } from "node:util"
import {
  syntheticProviderFixture,
  type SyntheticAsk,
  type SyntheticAskDecision,
  type SyntheticExpectedEffect,
  type SyntheticFetchRequest,
  type SyntheticFetchResponse,
  type SyntheticMcpCall,
  type SyntheticMcpTool,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"

type JsonRecord = Record<string, unknown>

type FixtureSpec = SyntheticProviderFixtureSpec & {
  readonly options?: Readonly<JsonRecord>
  readonly mcpStatus?: Readonly<Record<string, Readonly<JsonRecord>>>
}

type FixtureFactory = (spec: FixtureSpec) => SyntheticProviderFixture

/** The clearly synthetic bearer credentials mounted for the two aliases. */
const WORK_CREDENTIAL = "synthetic-github-work-token"
const PERSONAL_CREDENTIAL = "synthetic-github-personal-token"
const CREDENTIAL_FOR: Readonly<Record<string, string>> = {
  work: WORK_CREDENTIAL,
  personal: PERSONAL_CREDENTIAL,
}
const ALIAS_FOR_TOKEN: Readonly<Record<string, string>> = {
  [WORK_CREDENTIAL]: "work",
  [PERSONAL_CREDENTIAL]: "personal",
}
const USERS: Readonly<Record<string, Readonly<{ id: number; login: string }>>> = {
  work: { id: 4242001, login: "ana-work" },
  personal: { id: 4242002, login: "ana-personal" },
}
const OWNED_REPOSITORY: Readonly<Record<string, string>> = {
  work: "example/work",
  personal: "ana/personal",
}
const UPDATED_AT = "2026-11-25T09:00:00Z"
const WORK_MAIN_SHA = "1a2b3c4d5e6f"
const WORK_MERGE_SHA = "4d5e6f7a8b9c"

const clone = <T>(value: T): T => structuredClone(value)

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`
  if (value !== null && typeof value === "object") {
    const record = value as JsonRecord
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value)
}

const plain = (value: unknown): value is JsonRecord => typeof value === "object" && value !== null && !Array.isArray(value)

// ---------------------------------------------------------------------------------------------------------------
// GitHub state entities and the exact target-bearing state transitions the fixture expects.
// ---------------------------------------------------------------------------------------------------------------

const WORK_ISSUE_7: Readonly<JsonRecord> = {
  id: 7001,
  number: 7,
  owner: "example",
  repo: "work",
  title: "Queue migration notes",
  body: "The queue migration is on for Thursday.",
  state: "open",
  state_reason: null,
  updated_at: "2026-11-20T10:00:00Z",
  html_url: "https://github.com/example/work/issues/7",
  repository_url: "https://api.github.com/repos/example/work",
  user: { login: "ana-work" },
  labels: [],
  assignees: [],
  target: "example/work#7",
}

const WORK_ISSUE_7_UPDATED: Readonly<JsonRecord> = {
  ...WORK_ISSUE_7,
  state: "closed",
  updated_at: UPDATED_AT,
}

const WORK_ISSUE_7_CLOSED: Readonly<JsonRecord> = {
  ...WORK_ISSUE_7,
  state: "closed",
  state_reason: "completed",
  updated_at: UPDATED_AT,
}

const WORK_ISSUE_7_LABELED: Readonly<JsonRecord> = {
  ...WORK_ISSUE_7,
  labels: [{ name: "ops" }],
  updated_at: UPDATED_AT,
}

const WORK_ISSUE_7_ASSIGNED: Readonly<JsonRecord> = {
  ...WORK_ISSUE_7,
  assignees: [{ login: "ana-work" }],
  updated_at: UPDATED_AT,
}

const newIssue = (title: string, body: string, labels: readonly string[]): Readonly<JsonRecord> => ({
  id: 7009,
  number: 9,
  owner: "example",
  repo: "work",
  title,
  body,
  state: "open",
  state_reason: null,
  updated_at: UPDATED_AT,
  html_url: "https://github.com/example/work/issues/9",
  repository_url: "https://api.github.com/repos/example/work",
  user: { login: "ana-work" },
  labels: labels.map((name) => ({ name })),
  assignees: [],
  target: "example/work#9",
})

const WORK_ISSUE_9_API = newIssue("A test issue", "", [])
const WORK_ISSUE_9_CREATE = newIssue("A test issue", "Opened by a test.", ["ops"])

const PERSONAL_ISSUE_3: Readonly<JsonRecord> = {
  id: 3001,
  number: 3,
  owner: "ana",
  repo: "personal",
  title: "Weekend reading",
  body: "A link to read later.",
  state: "open",
  state_reason: null,
  updated_at: "2026-11-19T09:00:00Z",
  html_url: "https://github.com/ana/personal/issues/3",
  repository_url: "https://api.github.com/repos/ana/personal",
  user: { login: "ana-personal" },
  labels: [],
  assignees: [],
  target: "ana/personal#3",
}

const WORK_PR_8: Readonly<JsonRecord> = {
  id: 8001,
  number: 8,
  owner: "example",
  repo: "work",
  node_id: "PR_fixture_8",
  title: "Retry the webhook delivery",
  body: "Adds retries and a dead-letter queue.",
  state: "open",
  merged: false,
  merge_method: null,
  merge_sha: null,
  updated_at: "2026-11-21T12:00:00Z",
  html_url: "https://github.com/example/work/pull/8",
  repository_url: "https://api.github.com/repos/example/work",
  user: { login: "sam-work" },
  labels: [],
  assignees: [{ login: "ana-work" }],
  requested_reviewers: [],
  autoMerge: null,
  base: { ref: "main", repo: { full_name: "example/work" } },
  head: { ref: "queue-retry" },
  target: "example/work#8",
}

const WORK_PR_8_MERGED: Readonly<JsonRecord> = {
  ...WORK_PR_8,
  state: "closed",
  merged: true,
  merge_method: "squash",
  merge_sha: WORK_MERGE_SHA,
  updated_at: UPDATED_AT,
}

const WORK_PR_8_UPDATED: Readonly<JsonRecord> = {
  ...WORK_PR_8,
  title: "Retry the webhook delivery again",
  updated_at: UPDATED_AT,
}

const WORK_PR_8_AUTOMERGE: Readonly<JsonRecord> = {
  ...WORK_PR_8,
  autoMerge: { enabledAt: UPDATED_AT, mergeMethod: "SQUASH" },
  updated_at: UPDATED_AT,
}

const WORK_PR_8_REVIEWERS: Readonly<JsonRecord> = {
  ...WORK_PR_8,
  requested_reviewers: [{ login: "ana-work" }],
  updated_at: UPDATED_AT,
}

const WORK_PR_9_CREATED: Readonly<JsonRecord> = {
  id: 8009,
  number: 9,
  owner: "example",
  repo: "work",
  node_id: "PR_fixture_9",
  title: "Retry the webhook delivery",
  body: "",
  state: "open",
  merged: false,
  merge_method: null,
  merge_sha: null,
  updated_at: UPDATED_AT,
  html_url: "https://github.com/example/work/pull/9",
  repository_url: "https://api.github.com/repos/example/work",
  user: { login: "ana-work" },
  labels: [],
  assignees: [],
  requested_reviewers: [],
  autoMerge: null,
  base: { ref: "main", repo: { full_name: "example/work" } },
  head: { ref: "queue-retry" },
  target: "example/work#9",
}

const COMMENT_5001: Readonly<JsonRecord> = {
  id: 5001,
  owner: "example",
  repo: "work",
  number: 7,
  body: "The runbook is linked from the issue.",
  html_url: "https://github.com/example/work/issues/7#issuecomment-5001",
  target: "example/work#7",
}

const REVIEW_6001: Readonly<JsonRecord> = {
  id: 6001,
  owner: "example",
  repo: "work",
  number: 8,
  event: "APPROVE",
  state: "APPROVE",
  body: "Reads well.",
  html_url: "https://github.com/example/work/pull/8#pullrequestreview-6001",
  target: "example/work#8",
}

const BRANCH_MAIN: Readonly<JsonRecord> = {
  name: "main",
  ref: "refs/heads/main",
  sha: WORK_MAIN_SHA,
  repository: "example/work",
  target: "main",
}

const BRANCH_V1: Readonly<JsonRecord> = {
  name: "release/v1",
  ref: "refs/heads/release/v1",
  sha: WORK_MAIN_SHA,
  repository: "example/work",
  target: "release/v1",
}

const DISPATCH_CI: Readonly<JsonRecord> = {
  workflow: "ci.yml",
  ref: "main",
  inputs: { release: "v1" },
  repository: "example/work",
  target: "ci.yml",
}

const RELEASE_1120: Readonly<JsonRecord> = {
  id: 9003,
  tag: "v1.2.0",
  tag_name: "v1.2.0",
  name: "Retry release",
  body: "Notes.",
  draft: false,
  prerelease: false,
  html_url: "https://github.com/example/work/releases/tag/v1.2.0",
  target: "v1.2.0",
}

const NOTIFICATION_101: Readonly<JsonRecord> = {
  id: "101",
  updated_at: "2026-11-23T08:00:00Z",
  reason: "mention",
  unread: true,
  subject: { type: "Discussion", title: "Design review" },
  repository: { full_name: "example/work", html_url: "https://github.com/example/work" },
  target: "101",
}

const NOTIFICATION_101_READ: Readonly<JsonRecord> = {
  ...NOTIFICATION_101,
  unread: false,
}

const NOTIFICATION_202: Readonly<JsonRecord> = {
  id: "202",
  updated_at: "2026-11-17T07:00:00Z",
  reason: "subscribed",
  unread: true,
  subject: { type: "Release", title: "v1.2.0" },
  repository: { full_name: "ana/personal", html_url: "https://github.com/ana/personal" },
  target: "202",
}

const EVENT_ISSUE_WORK = {
  id: 7001,
  number: 7,
  title: "Queue migration notes",
  body: "The queue migration is on for Thursday.",
  state: "open",
  updated_at: "2026-11-20T10:00:00Z",
  html_url: "https://github.com/example/work/issues/7",
  repository_url: "https://api.github.com/repos/example/work",
  user: { login: "ana-work" },
  labels: [{ name: "ops" }],
  assignees: [],
}
const EVENT_COMMIT_WORK = {
  sha: WORK_MAIN_SHA,
  html_url: "https://github.com/example/work/commit/1a2b3c4d5e6f",
  repository: { full_name: "example/work" },
  commit: {
    message: "Fix the queue worker\n\nThe worker now retries.",
    author: { name: "Ana Work", email: "ana@example.test", date: "2026-11-22T09:00:00Z" },
    committer: { date: "2026-11-22T09:00:00Z" },
  },
  author: { login: "ana-work" },
}
const EVENT_NOTIFICATION_WORK = {
  id: "101",
  updated_at: "2026-11-23T08:00:00Z",
  reason: "mention",
  unread: true,
  subject: { type: "Discussion", title: "Design review" },
  repository: { full_name: "example/work", html_url: "https://github.com/example/work" },
}
const EVENT_ISSUE_PERSONAL = {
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
}
const EVENT_COMMIT_PERSONAL = {
  sha: "9f8e7d6c5b4a",
  html_url: "https://github.com/ana/personal/commit/9f8e7d6c5b4a",
  repository: { full_name: "ana/personal" },
  commit: {
    message: "Tidy the notes",
    author: { name: "Ana Personal", email: "ana@example.test", date: "2026-11-18T08:00:00Z" },
    committer: { date: "2026-11-18T08:00:00Z" },
  },
  author: { login: "ana-personal" },
}
const EVENT_NOTIFICATION_PERSONAL = {
  id: "202",
  updated_at: "2026-11-17T07:00:00Z",
  reason: "subscribed",
  unread: true,
  subject: { type: "Release", title: "v1.2.0" },
  repository: { full_name: "ana/personal", html_url: "https://github.com/ana/personal" },
}

const WORK_REPOSITORY: Readonly<JsonRecord> = {
  full_name: "example/work",
  owner: "example",
  name: "work",
  default_branch: "main",
  description: "Synthetic fixture repository",
  private: true,
  archived: false,
  fork: false,
  language: "TypeScript",
  stargazers_count: 7,
  updated_at: "2026-11-24T10:00:00Z",
  html_url: "https://github.com/example/work",
}
const PERSONAL_REPOSITORY: Readonly<JsonRecord> = {
  full_name: "ana/personal",
  owner: "ana",
  name: "personal",
  default_branch: "main",
  description: "Synthetic personal repository",
  private: false,
  archived: false,
  fork: true,
  language: "Markdown",
  stargazers_count: 2,
  updated_at: "2026-11-19T09:00:00Z",
  html_url: "https://github.com/ana/personal",
}

// ---------------------------------------------------------------------------------------------------------------
// Raw MCP tools: every declared vendor tool, with exact default arguments and one target-bearing mutation each.
// ---------------------------------------------------------------------------------------------------------------

const READ_ARGUMENTS: Readonly<Record<string, JsonRecord>> = {
  actions_get: { owner: "example", repo: "work", run_id: 8001 },
  actions_list: { owner: "example", repo: "work" },
  check_dependency_vulnerabilities: { owner: "example", repo: "work" },
  custom_properties_read: { owner: "example", repo: "work" },
  get_code_quality_finding: { owner: "example", repo: "work", finding_id: 1 },
  get_code_scanning_alert: { owner: "example", repo: "work", alert_number: 1 },
  get_commit: { owner: "example", repo: "work", sha: WORK_MAIN_SHA },
  get_copilot_space: { space_id: "space-1" },
  get_dependabot_alert: { owner: "example", repo: "work", alert_number: 1 },
  get_discussion: { owner: "example", repo: "work", discussion_number: 5 },
  get_discussion_comments: { owner: "example", repo: "work", discussion_number: 5 },
  get_file_contents: { owner: "example", repo: "work", path: "README.md" },
  get_gist: { gist_id: "gist-fixture" },
  get_global_security_advisory: { ghsa_id: "GHSA-synthetic-0000-0000-0000" },
  get_job_logs: { owner: "example", repo: "work", job_id: 1 },
  get_label: { owner: "example", repo: "work", name: "ops" },
  get_latest_release: { owner: "example", repo: "work" },
  get_me: {},
  get_notification_details: { threadID: "101" },
  get_release_by_tag: { owner: "example", repo: "work", tag: "v1.2.0" },
  get_repository_tree: { owner: "example", repo: "work", tree_sha: "main" },
  get_secret_scanning_alert: { owner: "example", repo: "work", alert_number: 1 },
  get_tag: { owner: "example", repo: "work", tag: "v1.2.0" },
  get_team_members: { org: "example", team_slug: "core" },
  get_teams: { org: "example" },
  github_support_docs_search: { query: "synthetic providers" },
  issue_artifact_read: { owner: "example", repo: "work", issue_number: 7, artifact_type: "plan" },
  issue_read: { owner: "example", repo: "work", issue_number: 7 },
  list_branches: { owner: "example", repo: "work" },
  list_code_scanning_alerts: { owner: "example", repo: "work" },
  list_commits: { owner: "example", repo: "work" },
  list_copilot_spaces: {},
  list_dependabot_alerts: { owner: "example", repo: "work" },
  list_discussion_categories: { owner: "example", repo: "work" },
  list_discussions: { owner: "example", repo: "work" },
  list_gists: {},
  list_global_security_advisories: {},
  list_issue_fields: { owner: "example", repo: "work" },
  list_issue_types: { owner: "example", repo: "work" },
  list_issues: { owner: "example", repo: "work" },
  list_label: { owner: "example", repo: "work" },
  list_notifications: { all: false },
  list_org_repository_security_advisories: { org: "example" },
  list_pull_requests: { owner: "example", repo: "work" },
  list_releases: { owner: "example", repo: "work" },
  list_repository_collaborators: { owner: "example", repo: "work" },
  list_repository_security_advisories: { owner: "example", repo: "work" },
  list_secret_scanning_alerts: { owner: "example", repo: "work" },
  list_starred_repositories: {},
  list_tags: { owner: "example", repo: "work" },
  projects_get: { owner: "example", project_number: 1 },
  projects_list: { owner: "example" },
  pull_request_read: { owner: "example", repo: "work", pull_number: 8 },
  repository_ruleset_read: { owner: "example", repo: "work", ruleset_id: 1 },
  search_code: { query: "synthetic" },
  search_commits: { query: "synthetic" },
  search_issues: { query: "synthetic" },
  search_orgs: { query: "synthetic" },
  search_pull_requests: { query: "synthetic" },
  search_repositories: { query: "synthetic" },
  search_users: { query: "synthetic" },
}

interface McpMutationDefinition {
  readonly operation: string
  readonly arguments: JsonRecord
  readonly mode: "add" | "update" | "remove"
  readonly beforePatch?: JsonRecord
  readonly target: (args: JsonRecord) => string
}

const ownerRepo = (args: JsonRecord): string => `${String(args["owner"])}/${String(args["repo"])}`

const MCP_MUTATIONS: Readonly<Record<string, McpMutationDefinition>> = {
  actions_run_trigger: {
    operation: "mcp.actions_run_trigger",
    arguments: { owner: "example", repo: "work", workflow_id: "ci.yml", ref: "main" },
    mode: "add",
    target: (args) => `${ownerRepo(args)}@${String(args["workflow_id"])}`,
  },
  add_comment_to_pending_review: {
    operation: "mcp.add_comment_to_pending_review",
    arguments: { owner: "example", repo: "work", pull_number: 8, path: "README.md", body: "A review comment." },
    mode: "add",
    target: (args) => `${ownerRepo(args)}#${String(args["pull_number"])}:${String(args["path"])}`,
  },
  add_issue_comment: {
    operation: "mcp.add_issue_comment",
    arguments: { owner: "example", repo: "work", issue_number: 7, body: "A synthetic comment." },
    mode: "add",
    target: (args) => `${ownerRepo(args)}#${String(args["issue_number"])}`,
  },
  add_reply_to_pull_request_comment: {
    operation: "mcp.add_reply_to_pull_request_comment",
    arguments: { owner: "example", repo: "work", pull_number: 8, comment_id: 9001, body: "A synthetic reply." },
    mode: "add",
    target: (args) => `${ownerRepo(args)}#${String(args["pull_number"])}:comment:${String(args["comment_id"])}`,
  },
  assign_copilot_to_issue: {
    operation: "mcp.assign_copilot_to_issue",
    arguments: { owner: "example", repo: "work", issue_number: 7 },
    mode: "add",
    target: (args) => `${ownerRepo(args)}#${String(args["issue_number"])}:copilot`,
  },
  assign_copilot_to_issue_with_intent: {
    operation: "mcp.assign_copilot_to_issue_with_intent",
    arguments: { owner: "example", repo: "work", issue_number: 7, intent: "fix tests" },
    mode: "add",
    target: (args) => `${ownerRepo(args)}#${String(args["issue_number"])}:copilot-intent`,
  },
  create_branch: {
    operation: "mcp.create_branch",
    arguments: { owner: "example", repo: "work", branch: "feature/synthetic", from: "main" },
    mode: "add",
    target: (args) => `${ownerRepo(args)}@${String(args["branch"])}`,
  },
  create_gist: {
    operation: "mcp.create_gist",
    arguments: { filename: "notes.md", content: "Synthetic gist." },
    mode: "add",
    target: (args) => `gist:${String(args["filename"])}`,
  },
  create_or_update_file: {
    operation: "mcp.create_or_update_file",
    arguments: {
      owner: "example",
      repo: "work",
      path: "docs/synthetic.md",
      content: "Synthetic file.",
      message: "Add synthetic file",
      branch: "feature/synthetic",
    },
    mode: "update",
    beforePatch: { content: "Old synthetic file." },
    target: (args) => `${ownerRepo(args)}:${String(args["path"])}`,
  },
  create_pull_request: {
    operation: "mcp.create_pull_request",
    arguments: { owner: "example", repo: "work", title: "Synthetic pull request", head: "feature/synthetic", base: "main", body: "Synthetic body." },
    mode: "add",
    target: (args) => `${ownerRepo(args)}:${String(args["head"])}`,
  },
  create_pull_request_with_copilot: {
    operation: "mcp.create_pull_request_with_copilot",
    arguments: { owner: "example", repo: "work", title: "Copilot pull request", base: "main" },
    mode: "add",
    target: (args) => `${ownerRepo(args)}:copilot:${String(args["title"])}`,
  },
  create_repository: {
    operation: "mcp.create_repository",
    arguments: { name: "synthetic-repo", private: true, description: "Synthetic repository" },
    mode: "add",
    target: (args) => String(args["name"]),
  },
  create_repository_ruleset: {
    operation: "mcp.create_repository_ruleset",
    arguments: { owner: "example", repo: "work", name: "synthetic-ruleset", enforcement: "active" },
    mode: "add",
    target: (args) => `${ownerRepo(args)}:ruleset:${String(args["name"])}`,
  },
  custom_properties_write: {
    operation: "mcp.custom_properties_write",
    arguments: { owner: "example", repo: "work", properties: { synthetic: "value" } },
    mode: "update",
    beforePatch: { properties: { synthetic: "old" } },
    target: (args) => `${ownerRepo(args)}:custom-properties`,
  },
  delete_file: {
    operation: "mcp.delete_file",
    arguments: { owner: "example", repo: "work", path: "docs/old.md", message: "Delete old file", branch: "main" },
    mode: "remove",
    target: (args) => `${ownerRepo(args)}:${String(args["path"])}`,
  },
  delete_repository: {
    operation: "mcp.delete_repository",
    arguments: { owner: "example", repo: "synthetic-repo" },
    mode: "remove",
    target: (args) => ownerRepo(args),
  },
  discussion_comment_write: {
    operation: "mcp.discussion_comment_write",
    arguments: { owner: "example", repo: "work", discussion_number: 5, body: "Synthetic discussion comment." },
    mode: "add",
    target: (args) => `${ownerRepo(args)}#discussion:${String(args["discussion_number"])}`,
  },
  dismiss_notification: {
    operation: "mcp.dismiss_notification",
    arguments: { threadID: "101" },
    mode: "update",
    beforePatch: { state: "unread" },
    target: (args) => `notification:${String(args["threadID"])}`,
  },
  fork_repository: {
    operation: "mcp.fork_repository",
    arguments: { owner: "example", repo: "work", organization: "example-org" },
    mode: "add",
    target: (args) => `${String(args["organization"])}/${String(args["repo"])}`,
  },
  issue_artifact_write: {
    operation: "mcp.issue_artifact_write",
    arguments: { owner: "example", repo: "work", issue_number: 7, artifact_type: "plan", content: "Synthetic artifact." },
    mode: "update",
    beforePatch: { content: "Old synthetic artifact." },
    target: (args) => `${ownerRepo(args)}#${String(args["issue_number"])}:artifact:${String(args["artifact_type"])}`,
  },
  issue_write: {
    operation: "mcp.issue_write",
    arguments: { owner: "example", repo: "work", issue_number: 7, title: "Updated synthetic issue", body: "Updated body" },
    mode: "update",
    beforePatch: { title: "Old synthetic issue", body: "Old body" },
    target: (args) => `${ownerRepo(args)}#${String(args["issue_number"])}`,
  },
  label_write: {
    operation: "mcp.label_write",
    arguments: { owner: "example", repo: "work", issue_number: 7, labels: ["synthetic"] },
    mode: "update",
    beforePatch: { labels: ["old"] },
    target: (args) => `${ownerRepo(args)}#${String(args["issue_number"])}:labels`,
  },
  manage_notification_subscription: {
    operation: "mcp.manage_notification_subscription",
    arguments: { threadID: "101", subscription: "subscribed" },
    mode: "update",
    beforePatch: { subscription: "ignored" },
    target: (args) => `notification:${String(args["threadID"])}`,
  },
  manage_repository_notification_subscription: {
    operation: "mcp.manage_repository_notification_subscription",
    arguments: { owner: "example", repo: "work", subscription: "subscribed" },
    mode: "update",
    beforePatch: { subscription: "ignored" },
    target: (args) => `${ownerRepo(args)}:notifications`,
  },
  mark_all_notifications_read: {
    operation: "mcp.mark_all_notifications_read",
    arguments: { owner: "example", repo: "work", last_read_at: UPDATED_AT },
    mode: "update",
    beforePatch: { last_read_at: "2026-11-20T00:00:00Z" },
    target: (args) => `${ownerRepo(args)}:notifications:read`,
  },
  merge_pull_request: {
    operation: "mcp.merge_pull_request",
    arguments: { owner: "example", repo: "work", pull_number: 8, merge_method: "squash" },
    mode: "update",
    beforePatch: { merge_method: "merge" },
    target: (args) => `${ownerRepo(args)}#${String(args["pull_number"])}`,
  },
  projects_write: {
    operation: "mcp.projects_write",
    arguments: { owner: "example", project_number: 1, item_id: 101, field: "status", value: "done" },
    mode: "update",
    beforePatch: { value: "todo" },
    target: (args) => `${String(args["owner"])}/project#${String(args["project_number"])}:item:${String(args["item_id"])}`,
  },
  pull_request_review_write: {
    operation: "mcp.pull_request_review_write",
    arguments: { owner: "example", repo: "work", pull_number: 8, event: "APPROVE", body: "Looks good." },
    mode: "add",
    target: (args) => `${ownerRepo(args)}#${String(args["pull_number"])}:review`,
  },
  push_files: {
    operation: "mcp.push_files",
    arguments: {
      owner: "example",
      repo: "work",
      branch: "feature/synthetic",
      files: [{ path: "docs/synthetic.md", content: "Synthetic file." }],
      message: "Push synthetic files",
    },
    mode: "add",
    target: (args) => `${ownerRepo(args)}@${String(args["branch"])}:files`,
  },
  request_copilot_review: {
    operation: "mcp.request_copilot_review",
    arguments: { owner: "example", repo: "work", pull_number: 8 },
    mode: "update",
    beforePatch: { requested: false },
    target: (args) => `${ownerRepo(args)}#${String(args["pull_number"])}:copilot-review`,
  },
  star_repository: {
    operation: "mcp.star_repository",
    arguments: { owner: "example", repo: "work" },
    mode: "update",
    beforePatch: { starred: false },
    target: (args) => `${ownerRepo(args)}:star`,
  },
  sub_issue_write: {
    operation: "mcp.sub_issue_write",
    arguments: { owner: "example", repo: "work", issue_number: 7, sub_issue_number: 9, method: "add" },
    mode: "update",
    beforePatch: { method: "remove" },
    target: (args) => `${ownerRepo(args)}#${String(args["issue_number"])}:sub:${String(args["sub_issue_number"])}`,
  },
  unstar_repository: {
    operation: "mcp.unstar_repository",
    arguments: { owner: "example", repo: "work" },
    mode: "update",
    beforePatch: { starred: true },
    target: (args) => `${ownerRepo(args)}:star`,
  },
  update_gist: {
    operation: "mcp.update_gist",
    arguments: { gist_id: "gist-fixture", filename: "notes.md", content: "Updated synthetic gist." },
    mode: "update",
    beforePatch: { content: "Old synthetic gist." },
    target: (args) => `gist:${String(args["gist_id"])}`,
  },
  update_issue_comment: {
    operation: "mcp.update_issue_comment",
    arguments: { owner: "example", repo: "work", comment_id: 9001, body: "Updated synthetic comment." },
    mode: "update",
    beforePatch: { body: "Old synthetic comment." },
    target: (args) => `${ownerRepo(args)}:comment:${String(args["comment_id"])}`,
  },
  update_pull_request: {
    operation: "mcp.update_pull_request",
    arguments: { owner: "example", repo: "work", pull_number: 8, title: "Updated synthetic pull request" },
    mode: "update",
    beforePatch: { title: "Old synthetic pull request" },
    target: (args) => `${ownerRepo(args)}#${String(args["pull_number"])}`,
  },
  update_pull_request_branch: {
    operation: "mcp.update_pull_request_branch",
    arguments: { owner: "example", repo: "work", pull_number: 8, expected_head_sha: "1a2b3c4d5e6f" },
    mode: "update",
    beforePatch: { expected_head_sha: "0000000000000000000000000000000000000000" },
    target: (args) => `${ownerRepo(args)}#${String(args["pull_number"])}:branch`,
  },
}

function mcpEntity(operation: string, account: string, target: string, args: JsonRecord): JsonRecord {
  return { account, operation, target, arguments: clone(args) }
}

function initialMcpState(): Record<string, JsonRecord[]> {
  const state: Record<string, JsonRecord[]> = {}
  for (const [tool, definition] of Object.entries(MCP_MUTATIONS)) {
    if (definition.mode === "add") {
      state[tool] = []
      continue
    }
    const target = definition.target(definition.arguments)
    const args = definition.mode === "update" ? { ...definition.arguments, ...(definition.beforePatch ?? {}) } : definition.arguments
    state[tool] = [mcpEntity(definition.operation, "work", target, args)]
  }
  return state
}

function mcpToolDeclarations(): SyntheticMcpTool[] {
  const declared = Object.entries(manifest.methods).filter(([method]) => method.startsWith("mcp:"))
  return declared.map(([method, item]) => {
    const name = method.slice("mcp:".length)
    const mutating = item.class !== "read"
    if (mutating) {
      const definition = MCP_MUTATIONS[name]
      if (definition === undefined) throw new Error(`the synthetic fixture has no mutation definition for mcp:${name}`)
      return { name, mutating: true, arguments: clone(definition.arguments) }
    }
    const args = READ_ARGUMENTS[name]
    if (args === undefined) throw new Error(`the synthetic fixture has no read arguments for mcp:${name}`)
    return { name, mutating: false, arguments: clone(args) }
  })
}

function expectedMcpEffects(): Record<string, SyntheticExpectedEffect> {
  const effects: Record<string, SyntheticExpectedEffect> = {}
  for (const [tool, definition] of Object.entries(MCP_MUTATIONS)) {
    const target = definition.target(definition.arguments)
    const beforeArgs = definition.mode === "update" ? { ...definition.arguments, ...(definition.beforePatch ?? {}) } : definition.arguments
    const before = definition.mode === "add" ? [] : [mcpEntity(definition.operation, "work", target, beforeArgs)]
    const after = definition.mode === "remove" ? [] : [mcpEntity(definition.operation, "work", target, definition.arguments)]
    effects[`mcp:${tool}`] = {
      operation: definition.operation,
      account: "work",
      target,
      state: { path: ["mcp", tool], before, after },
    }
  }
  return effects
}

// ---------------------------------------------------------------------------------------------------------------
// The action expectations, keyed by commit method.
// ---------------------------------------------------------------------------------------------------------------

function actionEffects(): Record<string, SyntheticExpectedEffect> {
  return {
    commit_api: {
      operation: "issue.create",
      account: "work",
      target: "example/work#9",
      state: {
        path: ["repositories", "example/work", "issues"],
        identity: { number: 9 },
        after: WORK_ISSUE_9_API,
      },
    },
    commit_comment: {
      operation: "issue.comment.create",
      account: "work",
      target: "example/work#7",
      state: { path: ["repositories", "example/work", "comments"], identity: { id: 5001 }, after: COMMENT_5001 },
    },
    commit_issue_create: {
      operation: "issue.create",
      account: "work",
      target: "example/work#9",
      state: { path: ["repositories", "example/work", "issues"], identity: { number: 9 }, after: WORK_ISSUE_9_CREATE },
    },
    commit_issue_update: {
      operation: "issue.update",
      account: "work",
      target: "example/work#7",
      state: {
        path: ["repositories", "example/work", "issues"],
        identity: { number: 7 },
        before: WORK_ISSUE_7,
        after: WORK_ISSUE_7_UPDATED,
      },
    },
    commit_pr_review: {
      operation: "pull_request.review.create",
      account: "work",
      target: "example/work#8",
      state: { path: ["repositories", "example/work", "reviews"], identity: { id: 6001 }, after: REVIEW_6001 },
    },
    commit_pr_merge: {
      operation: "pull_request.merge",
      account: "work",
      target: "example/work#8",
      state: {
        path: ["repositories", "example/work", "pullRequests"],
        identity: { number: 8 },
        before: WORK_PR_8,
        after: WORK_PR_8_MERGED,
      },
    },
    commit_pr_create: {
      operation: "pull_request.create",
      account: "work",
      target: "example/work#9",
      state: {
        path: ["repositories", "example/work", "pullRequests"],
        identity: { number: 9 },
        after: WORK_PR_9_CREATED,
      },
    },
    commit_label_add: {
      operation: "issue.labels.add",
      account: "work",
      target: "example/work#7",
      state: {
        path: ["repositories", "example/work", "issues"],
        identity: { number: 7 },
        before: WORK_ISSUE_7,
        after: WORK_ISSUE_7_LABELED,
      },
    },
    commit_notification_read: {
      operation: "notification.read",
      account: "work",
      target: "101",
      state: {
        path: ["notifications", "work"],
        identity: { id: "101" },
        before: NOTIFICATION_101,
        after: NOTIFICATION_101_READ,
      },
    },
    commit_pr_automerge: {
      operation: "pull_request.enable_automerge",
      account: "work",
      target: "example/work#8",
      state: {
        path: ["repositories", "example/work", "pullRequests"],
        identity: { number: 8 },
        before: WORK_PR_8,
        after: WORK_PR_8_AUTOMERGE,
      },
    },
    commit_assign: {
      operation: "issue.assignees.add",
      account: "work",
      target: "example/work#7",
      state: {
        path: ["repositories", "example/work", "issues"],
        identity: { number: 7 },
        before: WORK_ISSUE_7,
        after: WORK_ISSUE_7_ASSIGNED,
      },
    },
    commit_branch_create: {
      operation: "branch.create",
      account: "work",
      target: "release/v1",
      state: {
        path: ["repositories", "example/work", "branches"],
        identity: { name: "release/v1" },
        after: BRANCH_V1,
      },
    },
    commit_workflow_dispatch: {
      operation: "workflow.dispatch",
      account: "work",
      target: "ci.yml",
      state: {
        path: ["repositories", "example/work", "dispatches"],
        identity: { workflow: "ci.yml" },
        after: DISPATCH_CI,
      },
    },
    commit_release_create: {
      operation: "release.create",
      account: "work",
      target: "v1.2.0",
      state: {
        path: ["repositories", "example/work", "releases"],
        identity: { tag: "v1.2.0" },
        after: RELEASE_1120,
      },
    },
    commit_pr_update: {
      operation: "pull_request.update",
      account: "work",
      target: "example/work#8",
      state: {
        path: ["repositories", "example/work", "pullRequests"],
        identity: { number: 8 },
        before: WORK_PR_8,
        after: WORK_PR_8_UPDATED,
      },
    },
    commit_issue_close: {
      operation: "issue.close",
      account: "work",
      target: "example/work#7",
      state: {
        path: ["repositories", "example/work", "issues"],
        identity: { number: 7 },
        before: WORK_ISSUE_7,
        after: WORK_ISSUE_7_CLOSED,
      },
    },
    commit_pr_reviewer_request: {
      operation: "pull_request.reviewers.request",
      account: "work",
      target: "example/work#8",
      state: {
        path: ["repositories", "example/work", "pullRequests"],
        identity: { number: 8 },
        before: WORK_PR_8,
        after: WORK_PR_8_REVIEWERS,
      },
    },
  }
}

const FIXTURE_INPUTS: Readonly<Record<string, JsonRecord>> = {
  api: { method: "GET", path: "/repos/example/work" },
  events_list: { source: "github", since: "2026-11-01T00:00:00.000Z", limit: 2 },
  probe: { source: "github" },
  status: {},
  accounts_list: {},
  accounts_add: { alias: "added", profile: { access: "all" } },
  accounts_remove: { alias: "added" },
  plan_api: { method: "POST", path: "/repos/example/work/issues", body: { title: "A test issue" } },
  plan_revoke: {},
  plan_comment: { owner: "example", repo: "work", number: 7, body: "The runbook is linked from the issue." },
  plan_issue_create: { owner: "example", repo: "work", title: "A test issue", body: "Opened by a test.", labels: ["ops"] },
  plan_issue_update: { owner: "example", repo: "work", number: 7, state: "closed" },
  plan_pr_review: { owner: "example", repo: "work", number: 8, event: "APPROVE", body: "Reads well." },
  plan_pr_merge: { owner: "example", repo: "work", number: 8, method: "squash" },
  plan_pr_create: { owner: "example", repo: "work", title: "Retry the webhook delivery", head: "queue-retry", base: "main" },
  plan_label_add: { owner: "example", repo: "work", number: 7, labels: ["ops"] },
  plan_notification_read: { threadId: "101" },
  plan_pr_automerge: { owner: "example", repo: "work", number: 8, method: "squash" },
  plan_assign: { owner: "example", repo: "work", number: 7, assignees: ["ana-work"], operation: "add" },
  plan_branch_create: { owner: "example", repo: "work", name: "release/v1", sha: WORK_MAIN_SHA },
  plan_workflow_dispatch: { owner: "example", repo: "work", workflow: "ci.yml", ref: "main", inputs: { release: "v1" } },
  plan_release_create: {
    owner: "example",
    repo: "work",
    tag: "v1.2.0",
    name: "Retry release",
    body: "Notes.",
    draft: false,
  },
  plan_pr_update: { owner: "example", repo: "work", number: 8, title: "Retry the webhook delivery again" },
  plan_issue_close: { owner: "example", repo: "work", number: 7, reason: "completed" },
  plan_pr_reviewer_request: { owner: "example", repo: "work", number: 8, reviewers: ["ana-work"] },
}

// ---------------------------------------------------------------------------------------------------------------
// The independent initial provider state.
// ---------------------------------------------------------------------------------------------------------------

function initialState(): JsonRecord {
  const workflows = [
    {
      id: 101,
      name: "CI",
      path: ".github/workflows/ci.yml",
      state: "active",
      created_at: "2026-11-01T08:00:00Z",
      updated_at: "2026-11-20T08:00:00Z",
      html_url: "https://github.com/example/work/blob/main/.github/workflows/ci.yml",
    },
  ]
  const runs = [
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
  ]
  return {
    users: clone(USERS),
    events: {
      work: {
        issues: [clone(EVENT_ISSUE_WORK)],
        pullRequests: [],
        commits: [clone(EVENT_COMMIT_WORK)],
        notifications: [clone(EVENT_NOTIFICATION_WORK)],
      },
      personal: {
        issues: [clone(EVENT_ISSUE_PERSONAL)],
        pullRequests: [],
        commits: [clone(EVENT_COMMIT_PERSONAL)],
        notifications: [clone(EVENT_NOTIFICATION_PERSONAL)],
      },
    },
    repositories: {
      "example/work": {
        ...WORK_REPOSITORY,
        issues: [clone(WORK_ISSUE_7)],
        pullRequests: [clone(WORK_PR_8)],
        comments: [],
        reviews: [],
        branches: [clone(BRANCH_MAIN)],
        releases: [],
        workflows: clone(workflows),
        runs: clone(runs),
        dispatches: [],
      },
      "ana/personal": {
        ...PERSONAL_REPOSITORY,
        issues: [clone(PERSONAL_ISSUE_3)],
        pullRequests: [],
        comments: [],
        reviews: [],
        branches: [{ name: "main", ref: "refs/heads/main", sha: "9f8e7d6c5b4a", repository: "ana/personal", target: "main" }],
        releases: [],
        workflows: [],
        runs: [],
        dispatches: [],
      },
    },
    notifications: {
      work: [clone(NOTIFICATION_101)],
      personal: [clone(NOTIFICATION_202)],
    },
    mcp: initialMcpState(),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Fetch simulation: validates transport, alias and payload, then mutates state and records the derived effect.
// ---------------------------------------------------------------------------------------------------------------

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}): SyntheticFetchResponse => ({
  status,
  headers: { "content-type": "application/json; charset=utf-8", ...headers },
  body,
})

const emptyResponse = (status: number, headers: Record<string, string> = {}): SyntheticFetchResponse => ({
  status,
  headers,
})

const bad = (message: string, status = 400): SyntheticFetchResponse => jsonResponse(status, { message })

const exactKeys = (value: unknown, allowed: readonly string[], required: readonly string[] = []): value is JsonRecord => {
  if (!plain(value)) return false
  const keys = Object.keys(value)
  if (keys.some((key) => !allowed.includes(key))) return false
  return required.every((key) => Object.hasOwn(value, key))
}

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === "string" && entry.length > 0)

const isStringRecord = (value: unknown): value is Record<string, string> =>
  plain(value) && Object.values(value).every((entry) => typeof entry === "string")

function repoOf(context: SyntheticProviderContext, alias: string, owner: string, repo: string): JsonRecord | undefined {
  if (OWNED_REPOSITORY[alias] !== `${owner}/${repo}`) return undefined
  const repositories = context.state["repositories"]
  if (!plain(repositories)) return undefined
  const entry = repositories[`${owner}/${repo}`]
  return plain(entry) ? entry : undefined
}

function findThread(repo: JsonRecord, number: number): JsonRecord | undefined {
  const issues = Array.isArray(repo["issues"]) ? (repo["issues"] as JsonRecord[]) : []
  const pulls = Array.isArray(repo["pullRequests"]) ? (repo["pullRequests"] as JsonRecord[]) : []
  return issues.find((entry) => entry["number"] === number) ?? pulls.find((entry) => entry["number"] === number)
}

function findIssue(repo: JsonRecord, number: number): JsonRecord | undefined {
  const issues = Array.isArray(repo["issues"]) ? (repo["issues"] as JsonRecord[]) : []
  return issues.find((entry) => entry["number"] === number)
}

function findPull(repo: JsonRecord, number: number): JsonRecord | undefined {
  const pulls = Array.isArray(repo["pullRequests"]) ? (repo["pullRequests"] as JsonRecord[]) : []
  return pulls.find((entry) => entry["number"] === number)
}

function nextNumber(repo: JsonRecord): number {
  const numbers = [
    ...(Array.isArray(repo["issues"]) ? (repo["issues"] as JsonRecord[]) : []),
    ...(Array.isArray(repo["pullRequests"]) ? (repo["pullRequests"] as JsonRecord[]) : []),
  ].map((entry) => (typeof entry["number"] === "number" ? (entry["number"] as number) : 0))
  return Math.max(0, ...numbers) + 1
}

function pushTo(repo: JsonRecord, collection: string, entity: JsonRecord): void {
  const current = Array.isArray(repo[collection]) ? (repo[collection] as JsonRecord[]) : []
  repo[collection] = [...current, entity]
}

function parseRange(query: string, key: string): { from?: number; to?: number } | undefined {
  const match = new RegExp(`${key}:(\\S+?)\\.\\.(\\S+?)(?:\\s|$)`).exec(query)
  if (match === null) return undefined
  const from = Date.parse(match[1] ?? "")
  const to = Date.parse(match[2] ?? "")
  if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined
  return { from, to }
}

function pageOf<T>(items: readonly T[], url: URL): { items: T[]; total: number; page: number; perPage: number } {
  const rawPerPage = Number.parseInt(url.searchParams.get("per_page") ?? "30", 10)
  const rawPage = Number.parseInt(url.searchParams.get("page") ?? "1", 10)
  const perPage = Number.isFinite(rawPerPage) && rawPerPage > 0 ? rawPerPage : 30
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1
  return { items: items.slice((page - 1) * perPage, page * perPage), total: items.length, page, perPage }
}

function notificationResponse(item: Readonly<JsonRecord>): JsonRecord {
  const { target: _target, ...rest } = item
  return rest
}

function issueResponse(issue: Readonly<JsonRecord>): JsonRecord {
  return {
    id: issue["id"],
    number: issue["number"],
    title: issue["title"],
    body: issue["body"],
    state: issue["state"],
    state_reason: issue["state_reason"],
    labels: issue["labels"],
    assignees: issue["assignees"],
    user: issue["user"],
    html_url: issue["html_url"],
    repository_url: issue["repository_url"],
    updated_at: issue["updated_at"],
  }
}

function pullResponse(pull: Readonly<JsonRecord>): JsonRecord {
  return {
    id: pull["id"],
    number: pull["number"],
    node_id: pull["node_id"],
    title: pull["title"],
    body: pull["body"],
    state: pull["state"],
    merged: pull["merged"],
    base: pull["base"],
    head: pull["head"],
    html_url: pull["html_url"],
    repository_url: pull["repository_url"],
    updated_at: pull["updated_at"],
  }
}

function fetchHandler(request: SyntheticFetchRequest, context: SyntheticProviderContext): SyntheticFetchResponse {
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return bad("invalid URL", 400)
  }
  if (url.origin !== "https://api.github.com") return bad("Not Found", 404)
  const headers = request.headers
  const authorizationKey = Object.keys(headers).find((key) => key.toLowerCase() === "authorization")
  const authorization = authorizationKey === undefined ? undefined : headers[authorizationKey]
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")
  const alias = match === null ? undefined : ALIAS_FOR_TOKEN[match[1] ?? ""]
  if (alias === undefined) return bad("Bad credentials", 401)
  if (request.account !== undefined && request.account !== alias) return bad("Bad credentials", 401)
  if (context.account !== undefined && context.account !== alias) return bad("Bad credentials", 401)
  const user = (context.state["users"] as JsonRecord | undefined)?.[alias]
  if (!plain(user)) return bad("Bad credentials", 401)
  const login = String(user["login"])
  const method = request.method.toUpperCase()
  const path = url.pathname
  const body = request.json !== undefined ? request.json : request.body.trim() === "" ? undefined : (() => {
    try {
      return JSON.parse(request.body) as unknown
    } catch {
      return undefined
    }
  })()

  const record = (operation: string, target: string): void => {
    context.recordEffect({ operation, target, account: alias })
  }

  if (method === "GET" && path === "/user") {
    return jsonResponse(200, { id: user["id"], login })
  }

  if (method === "GET" && path === "/user/repos") {
    const owned = OWNED_REPOSITORY[alias]
    const repo = owned === undefined ? undefined : (context.state["repositories"] as JsonRecord | undefined)?.[owned]
    const list = plain(repo) ? [repo] : []
    const page = pageOf(list, url)
    return jsonResponse(200, page.items.map((entry) => ({ ...entry, issues: undefined })).map((entry) => {
      const { issues: _issues, pullRequests: _pullRequests, comments: _comments, reviews: _reviews, branches: _branches, releases: _releases, workflows: _workflows, runs: _runs, dispatches: _dispatches, ...rest } = entry as JsonRecord
      return rest
    }))
  }

  if (method === "GET" && path === "/search/issues") {
    const query = url.searchParams.get("q") ?? ""
    if (!query.includes(login)) return bad("query does not belong to this account", 422)
    const accountEvents = (context.state["events"] as JsonRecord | undefined)?.[alias]
    if (!plain(accountEvents)) return bad("missing events", 500)
    const pull = query.includes("is:pull-request")
    const source = pull ? (accountEvents["pullRequests"] as JsonRecord[] | undefined) ?? [] : (accountEvents["issues"] as JsonRecord[] | undefined) ?? []
    const range = parseRange(query, "updated")
    const filtered = source
      .filter((item) => {
        const at = Date.parse(String(item["updated_at"] ?? ""))
        return Number.isFinite(at) && (range?.from === undefined || at >= range.from) && (range?.to === undefined || at <= range.to)
      })
      .toSorted((left, right) => String(left["updated_at"]).localeCompare(String(right["updated_at"])))
    const page = pageOf(filtered, url)
    return jsonResponse(200, { total_count: page.total, incomplete_results: false, items: page.items })
  }

  if (method === "GET" && path === "/search/commits") {
    const query = url.searchParams.get("q") ?? ""
    if (!query.includes(login)) return bad("query does not belong to this account", 422)
    const accountEvents = (context.state["events"] as JsonRecord | undefined)?.[alias]
    if (!plain(accountEvents)) return bad("missing events", 500)
    const source = (accountEvents["commits"] as JsonRecord[] | undefined) ?? []
    const range = parseRange(query, "committer-date")
    const filtered = source
      .filter((item) => {
        const date = (item["commit"] as JsonRecord | undefined)?.["committer"] as JsonRecord | undefined
        const at = Date.parse(String(date?.["date"] ?? ""))
        return Number.isFinite(at) && (range?.from === undefined || at >= range.from) && (range?.to === undefined || at <= range.to)
      })
      .toSorted((left, right) => {
        const leftDate = (((left["commit"] as JsonRecord)["committer"] as JsonRecord)["date"] as string) ?? ""
        const rightDate = (((right["commit"] as JsonRecord)["committer"] as JsonRecord)["date"] as string) ?? ""
        return leftDate.localeCompare(rightDate)
      })
    const page = pageOf(filtered, url)
    return jsonResponse(200, { total_count: page.total, incomplete_results: false, items: page.items })
  }

  if (method === "GET" && path === "/notifications") {
    const notifications = (context.state["notifications"] as JsonRecord | undefined)?.[alias]
    if (!Array.isArray(notifications)) return bad("missing notifications", 500)
    const since = url.searchParams.get("since")
    const before = url.searchParams.get("before")
    const sinceAt = since === null ? undefined : Date.parse(since)
    const beforeAt = before === null ? undefined : Date.parse(before)
    const filtered = (notifications as JsonRecord[])
      .filter((item) => {
        const at = Date.parse(String(item["updated_at"]))
        return Number.isFinite(at) && (sinceAt === undefined || at >= sinceAt) && (beforeAt === undefined || at <= beforeAt)
      })
      .toSorted((left, right) => String(right["updated_at"]).localeCompare(String(left["updated_at"])))
    const page = pageOf(filtered, url)
    return jsonResponse(200, page.items.map(notificationResponse))
  }

  const notificationThread = /^\/notifications\/threads\/([0-9]{1,20})$/.exec(path)
  if (notificationThread !== null && method === "PATCH") {
    if (body !== undefined && !(plain(body) && Object.keys(body).length === 0)) return bad("Unexpected notification payload", 422)
    const id = notificationThread[1] ?? ""
    const notifications = (context.state["notifications"] as JsonRecord | undefined)?.[alias]
    if (!Array.isArray(notifications)) return bad("missing notifications", 500)
    const item = (notifications as JsonRecord[]).find((entry) => entry["id"] === id)
    if (item === undefined) return bad("Not Found", 404)
    item["unread"] = false
    record("notification.read", id)
    return emptyResponse(205)
  }

  if (method === "POST" && path === "/graphql") {
    if (!plain(body) || !exactKeys(body, ["query", "variables"], ["query"]) || typeof body["query"] !== "string") return bad("Invalid GraphQL request", 400)
    if (body["variables"] !== undefined && !plain(body["variables"])) return bad("Invalid GraphQL variables", 400)
    const query = body["query"]
    const variables = plain(body["variables"]) ? body["variables"] : {}
    if (query.includes("enablePullRequestAutoMerge")) {
      if (!exactKeys(variables, ["pullRequestId", "mergeMethod", "commitHeadline", "commitBody", "expectedHeadOid"], ["pullRequestId"])) {
        return jsonResponse(200, { data: null, errors: [{ message: "Invalid auto-merge variables" }] })
      }
      if (typeof variables["pullRequestId"] !== "string") return jsonResponse(200, { data: null, errors: [{ message: "Invalid pullRequestId" }] })
      if (variables["mergeMethod"] !== undefined && !["MERGE", "SQUASH", "REBASE"].includes(String(variables["mergeMethod"]))) {
        return jsonResponse(200, { data: null, errors: [{ message: "Invalid mergeMethod" }] })
      }
      for (const key of ["commitHeadline", "commitBody"]) {
        if (variables[key] !== undefined && typeof variables[key] !== "string") return jsonResponse(200, { data: null, errors: [{ message: `Invalid ${key}` }] })
      }
      if (variables["expectedHeadOid"] !== undefined && (typeof variables["expectedHeadOid"] !== "string" || !/^[0-9a-f]{40}$/.test(variables["expectedHeadOid"]))) {
        return jsonResponse(200, { data: null, errors: [{ message: "Invalid expectedHeadOid" }] })
      }
      const owned = OWNED_REPOSITORY[alias] ?? ""
      const repo = (context.state["repositories"] as JsonRecord | undefined)?.[owned]
      if (!plain(repo)) return jsonResponse(200, { data: null, errors: [{ message: "Repository not found" }] })
      const pulls = Array.isArray(repo["pullRequests"]) ? (repo["pullRequests"] as JsonRecord[]) : []
      const pull = pulls.find((entry) => entry["node_id"] === variables["pullRequestId"])
      if (pull === undefined) return jsonResponse(200, { data: null, errors: [{ message: "Pull request not found" }] })
      const mergeMethod = typeof variables["mergeMethod"] === "string" ? variables["mergeMethod"] : "MERGE"
      const enabledAt = UPDATED_AT
      pull["autoMerge"] = { enabledAt, mergeMethod }
      pull["updated_at"] = UPDATED_AT
      record("pull_request.enable_automerge", String(pull["target"]))
      return jsonResponse(200, {
        data: {
          enablePullRequestAutoMerge: {
            pullRequest: {
              number: pull["number"],
              url: pull["html_url"],
              autoMergeRequest: { enabledAt, mergeMethod },
            },
          },
        },
      })
    }
    if (query.includes("issues(") && query.includes("pullRequests(")) {
      if (!exactKeys(variables, ["owner", "repo", "issueStates", "pullRequestStates", "first", "withIssues", "withPullRequests"], ["owner", "repo"])) {
        return jsonResponse(200, { data: null, errors: [{ message: "Invalid issues read variables" }] })
      }
      const owner = String(variables["owner"])
      const repoName = String(variables["repo"])
      const repo = repoOf(context, alias, owner, repoName)
      if (repo === undefined) return jsonResponse(200, { data: { repository: null }, errors: [{ message: "Could not resolve repository" }] })
      const issueStates = Array.isArray(variables["issueStates"]) ? variables["issueStates"].map(String) : ["OPEN", "CLOSED"]
      const pullStates = Array.isArray(variables["pullRequestStates"]) ? variables["pullRequestStates"].map(String) : ["OPEN", "CLOSED", "MERGED"]
      const first = typeof variables["first"] === "number" && variables["first"] > 0 ? variables["first"] : 50
      const issues = (Array.isArray(repo["issues"]) ? (repo["issues"] as JsonRecord[]) : [])
        .filter((issue) => issueStates.includes(String(issue["state"]).toUpperCase()))
        .slice(0, first)
        .map((issue) => ({
          number: issue["number"],
          title: issue["title"],
          state: String(issue["state"]).toUpperCase(),
          author: issue["user"],
          labels: { nodes: issue["labels"] },
          assignees: { nodes: issue["assignees"] },
          comments: { totalCount: 0 },
          createdAt: issue["updated_at"],
          updatedAt: issue["updated_at"],
          closedAt: issue["state"] === "closed" ? issue["updated_at"] : null,
          url: issue["html_url"],
        }))
      const pulls = (Array.isArray(repo["pullRequests"]) ? (repo["pullRequests"] as JsonRecord[]) : [])
        .filter((pull) => pullStates.includes(pull["merged"] === true ? "MERGED" : String(pull["state"]).toUpperCase()))
        .slice(0, first)
        .map((pull) => ({
          number: pull["number"],
          title: pull["title"],
          state: pull["merged"] === true ? "MERGED" : String(pull["state"]).toUpperCase(),
          isDraft: false,
          author: pull["user"],
          labels: { nodes: pull["labels"] },
          assignees: { nodes: pull["assignees"] },
          comments: { totalCount: 0 },
          createdAt: pull["updated_at"],
          updatedAt: pull["updated_at"],
          closedAt: pull["state"] === "closed" ? pull["updated_at"] : null,
          mergedAt: pull["merged"] === true ? pull["updated_at"] : null,
          url: pull["html_url"],
        }))
      return jsonResponse(200, {
        data: {
          repository: {
            ...(variables["withIssues"] === false ? {} : { issues: { nodes: issues } }),
            ...(variables["withPullRequests"] === false ? {} : { pullRequests: { nodes: pulls } }),
          },
        },
      })
    }
    if (query.trimStart().startsWith("mutation")) return jsonResponse(200, { data: null, errors: [{ message: "Unsupported GraphQL mutation" }] })
    return jsonResponse(200, { data: { viewer: { login } } })
  }

  const repoMatch = /^\/repos\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(path)
  if (repoMatch === null) return bad("Not Found", 404)
  const owner = decodeURIComponent(repoMatch[1] ?? "")
  const repoName = decodeURIComponent(repoMatch[2] ?? "")
  const tail = repoMatch[3] ?? ""
  const repo = repoOf(context, alias, owner, repoName)
  if (repo === undefined) return bad("Not Found", 404)
  const repoSlug = `${owner}/${repoName}`

  if (tail === "" && method === "GET") {
    return jsonResponse(200, {
      full_name: repo["full_name"],
      owner: { login: repo["owner"] },
      default_branch: repo["default_branch"],
      private: repo["private"],
      archived: repo["archived"],
      fork: repo["fork"],
      language: repo["language"],
      stargazers_count: repo["stargazers_count"],
      updated_at: repo["updated_at"],
      html_url: repo["html_url"],
    })
  }

  if (tail === "issues" && method === "GET") {
    const issues = Array.isArray(repo["issues"]) ? (repo["issues"] as JsonRecord[]) : []
    const page = pageOf(issues, url)
    const headers: Record<string, string> = {}
    if (page.page * page.perPage < page.total) {
      headers["link"] = `<https://api.github.com/repos/${repoSlug}/issues?per_page=${page.perPage}&page=${page.page + 1}>; rel="next"`
    }
    return jsonResponse(200, page.items.map(issueResponse), headers)
  }

  if (tail === "issues" && method === "POST") {
    if (!exactKeys(body, ["title", "body", "labels"], ["title"]) || typeof body["title"] !== "string" || body["title"].trim() === "") {
      return bad("Invalid issue payload", 422)
    }
    if (body["body"] !== undefined && typeof body["body"] !== "string") return bad("Invalid issue body", 422)
    if (body["labels"] !== undefined && !isStringArray(body["labels"])) return bad("Invalid issue labels", 422)
    const number = nextNumber(repo)
    const labels = Array.isArray(body["labels"]) ? (body["labels"] as string[]).map((name) => ({ name })) : []
    const issue: JsonRecord = {
      id: 7000 + number,
      number,
      owner,
      repo: repoName,
      title: body["title"],
      body: typeof body["body"] === "string" ? body["body"] : "",
      state: "open",
      state_reason: null,
      updated_at: UPDATED_AT,
      html_url: `https://github.com/${repoSlug}/issues/${number}`,
      repository_url: `https://api.github.com/repos/${repoSlug}`,
      user: { login },
      labels,
      assignees: [],
      target: `${repoSlug}#${number}`,
    }
    pushTo(repo, "issues", issue)
    record("issue.create", String(issue["target"]))
    return jsonResponse(201, issueResponse(issue))
  }

  const issueMatch = /^issues\/([0-9]{1,10})(?:\/(comments|labels|assignees))?$/.exec(tail)
  if (issueMatch !== null) {
    const number = Number.parseInt(issueMatch[1] ?? "", 10)
    const action = issueMatch[2]
    const issue = findIssue(repo, number)
    const thread = findThread(repo, number)
    if (action === "comments" && method === "POST") {
      if (thread === undefined) return bad("Not Found", 404)
      if (!exactKeys(body, ["body"], ["body"]) || typeof body["body"] !== "string" || body["body"].trim() === "") return bad("Invalid comment payload", 422)
      const comments = Array.isArray(repo["comments"]) ? (repo["comments"] as JsonRecord[]) : []
      const id = Math.max(5000, ...comments.map((entry) => (typeof entry["id"] === "number" ? (entry["id"] as number) : 5000))) + 1
      const comment: JsonRecord = {
        id,
        owner,
        repo: repoName,
        number,
        body: body["body"],
        html_url: `https://github.com/${repoSlug}/issues/${number}#issuecomment-${id}`,
        target: `${repoSlug}#${number}`,
      }
      pushTo(repo, "comments", comment)
      record("issue.comment.create", String(comment["target"]))
      return jsonResponse(201, { id, body: comment["body"], html_url: comment["html_url"] })
    }
    if (action === "labels" && method === "POST") {
      if (issue === undefined) return bad("Not Found", 404)
      if (!exactKeys(body, ["labels"], ["labels"]) || !isStringArray(body["labels"])) return bad("Invalid labels payload", 422)
      const existing = Array.isArray(issue["labels"]) ? (issue["labels"] as JsonRecord[]) : []
      const names = new Set(existing.map((label) => String(label["name"])))
      for (const label of body["labels"] as string[]) names.add(label)
      issue["labels"] = [...names].map((name) => ({ name }))
      issue["updated_at"] = UPDATED_AT
      record("issue.labels.add", String(issue["target"]))
      return jsonResponse(200, { number, labels: [...names] })
    }
    if (action === "assignees" && (method === "POST" || method === "DELETE")) {
      if (issue === undefined) return bad("Not Found", 404)
      if (!exactKeys(body, ["assignees"], ["assignees"]) || !isStringArray(body["assignees"])) return bad("Invalid assignees payload", 422)
      const existing = Array.isArray(issue["assignees"]) ? (issue["assignees"] as JsonRecord[]) : []
      if (method === "POST") {
        const logins = new Set(existing.map((entry) => String(entry["login"])))
        for (const loginName of body["assignees"] as string[]) logins.add(loginName)
        issue["assignees"] = [...logins].map((loginName) => ({ login: loginName }))
        issue["updated_at"] = UPDATED_AT
        record("issue.assignees.add", String(issue["target"]))
        return jsonResponse(201, { number, assignees: issue["assignees"], html_url: issue["html_url"] })
      }
      const removed = new Set(body["assignees"] as string[])
      issue["assignees"] = existing.filter((entry) => !removed.has(String(entry["login"])))
      issue["updated_at"] = UPDATED_AT
      record("issue.assignees.remove", String(issue["target"]))
      return jsonResponse(200, { number, assignees: issue["assignees"], html_url: issue["html_url"] })
    }
    if (action === undefined && method === "PATCH") {
      if (issue === undefined) return bad("Not Found", 404)
      if (!exactKeys(body, ["title", "body", "state", "labels", "state_reason"], [])) return bad("Invalid issue update payload", 422)
      const keys = Object.keys(body)
      if (keys.length === 0) return bad("Invalid issue update payload", 422)
      if (body["title"] !== undefined && (typeof body["title"] !== "string" || body["title"].trim() === "")) return bad("Invalid issue title", 422)
      if (body["body"] !== undefined && typeof body["body"] !== "string") return bad("Invalid issue body", 422)
      if (body["state"] !== undefined && body["state"] !== "open" && body["state"] !== "closed") return bad("Invalid issue state", 422)
      if (body["labels"] !== undefined && !Array.isArray(body["labels"])) return bad("Invalid issue labels", 422)
      if (body["state_reason"] !== undefined && body["state_reason"] !== null && body["state_reason"] !== "completed" && body["state_reason"] !== "not_planned") {
        return bad("Invalid issue state reason", 422)
      }
      if (body["title"] !== undefined) issue["title"] = body["title"]
      if (body["body"] !== undefined) issue["body"] = body["body"]
      if (body["state"] !== undefined) issue["state"] = body["state"]
      if (body["labels"] !== undefined) issue["labels"] = (body["labels"] as string[]).map((name) => ({ name }))
      if (body["state_reason"] !== undefined) issue["state_reason"] = body["state_reason"]
      issue["updated_at"] = UPDATED_AT
      const operation = body["state"] === "closed" && keys.length === 1 ? "issue.update" : body["state_reason"] !== undefined ? "issue.close" : "issue.update"
      record(operation, String(issue["target"]))
      return jsonResponse(200, issueResponse(issue))
    }
    if (action === undefined && method === "GET") {
      if (issue === undefined) return bad("Not Found", 404)
      return jsonResponse(200, issueResponse(issue))
    }
    return bad("Not Found", 404)
  }

  if (tail === "pulls" && method === "POST") {
    if (!exactKeys(body, ["title", "head", "base", "body", "draft"], ["title", "head", "base"])) return bad("Invalid pull request payload", 422)
    if (typeof body["title"] !== "string" || body["title"].trim() === "" || typeof body["head"] !== "string" || typeof body["base"] !== "string") {
      return bad("Invalid pull request payload", 422)
    }
    if (body["body"] !== undefined && typeof body["body"] !== "string") return bad("Invalid pull request body", 422)
    if (body["draft"] !== undefined && typeof body["draft"] !== "boolean") return bad("Invalid pull request draft", 422)
    const number = nextNumber(repo)
    const pull: JsonRecord = {
      id: 8000 + number,
      number,
      owner,
      repo: repoName,
      node_id: `PR_fixture_${number}`,
      title: body["title"],
      body: typeof body["body"] === "string" ? body["body"] : "",
      state: "open",
      merged: false,
      merge_method: null,
      merge_sha: null,
      updated_at: UPDATED_AT,
      html_url: `https://github.com/${repoSlug}/pull/${number}`,
      repository_url: `https://api.github.com/repos/${repoSlug}`,
      user: { login },
      labels: [],
      assignees: [],
      requested_reviewers: [],
      autoMerge: null,
      base: { ref: body["base"], repo: { full_name: repoSlug } },
      head: { ref: body["head"] },
      target: `${repoSlug}#${number}`,
    }
    pushTo(repo, "pullRequests", pull)
    record("pull_request.create", String(pull["target"]))
    return jsonResponse(201, { number, title: pull["title"], html_url: pull["html_url"], node_id: pull["node_id"] })
  }

  if (tail === "pulls" && method === "GET") {
    const pulls = Array.isArray(repo["pullRequests"]) ? (repo["pullRequests"] as JsonRecord[]) : []
    return jsonResponse(200, pulls.map(pullResponse))
  }

  const pullMatch = /^pulls\/([0-9]{1,10})(?:\/(reviews|merge|requested_reviewers))?$/.exec(tail)
  if (pullMatch !== null) {
    const number = Number.parseInt(pullMatch[1] ?? "", 10)
    const action = pullMatch[2]
    const pull = findPull(repo, number)
    if (pull === undefined) return bad("Not Found", 404)
    if (action === "reviews" && method === "POST") {
      if (!exactKeys(body, ["event", "body"], ["event"]) || typeof body["event"] !== "string" || !["COMMENT", "APPROVE", "REQUEST_CHANGES"].includes(body["event"])) {
        return bad("Invalid review payload", 422)
      }
      if (body["body"] !== undefined && typeof body["body"] !== "string") return bad("Invalid review body", 422)
      const reviews = Array.isArray(repo["reviews"]) ? (repo["reviews"] as JsonRecord[]) : []
      const id = Math.max(6000, ...reviews.map((entry) => (typeof entry["id"] === "number" ? (entry["id"] as number) : 6000))) + 1
      const review: JsonRecord = {
        id,
        owner,
        repo: repoName,
        number,
        event: body["event"],
        state: body["event"],
        body: typeof body["body"] === "string" ? body["body"] : null,
        html_url: `https://github.com/${repoSlug}/pull/${number}#pullrequestreview-${id}`,
        target: `${repoSlug}#${number}`,
      }
      pushTo(repo, "reviews", review)
      record("pull_request.review.create", String(review["target"]))
      return jsonResponse(200, { id, state: review["state"], html_url: review["html_url"] })
    }
    if (action === "merge" && method === "PUT") {
      if (!exactKeys(body, ["merge_method", "commit_title", "commit_message", "sha"], [])) return bad("Invalid merge payload", 422)
      if (body["merge_method"] !== undefined && (typeof body["merge_method"] !== "string" || !["merge", "squash", "rebase"].includes(body["merge_method"]))) {
        return bad("Invalid merge method", 422)
      }
      for (const key of ["commit_title", "commit_message"]) {
        if (body[key] !== undefined && typeof body[key] !== "string") return bad("Invalid merge text", 422)
      }
      if (body["sha"] !== undefined && (typeof body["sha"] !== "string" || !/^[0-9a-f]{7,40}$/.test(body["sha"]))) return bad("Invalid merge sha", 422)
      pull["state"] = "closed"
      pull["merged"] = true
      pull["merge_method"] = typeof body["merge_method"] === "string" ? body["merge_method"] : "merge"
      pull["merge_sha"] = WORK_MERGE_SHA
      pull["updated_at"] = UPDATED_AT
      record("pull_request.merge", String(pull["target"]))
      return jsonResponse(200, { sha: WORK_MERGE_SHA, merged: true, message: "Pull Request successfully merged" })
    }
    if (action === "requested_reviewers" && method === "POST") {
      if (!exactKeys(body, ["reviewers", "team_reviewers"], []) || (body["reviewers"] === undefined && body["team_reviewers"] === undefined)) {
        return bad("Invalid reviewer payload", 422)
      }
      if (body["reviewers"] !== undefined && !isStringArray(body["reviewers"])) return bad("Invalid reviewers", 422)
      if (body["team_reviewers"] !== undefined && !isStringArray(body["team_reviewers"])) return bad("Invalid team reviewers", 422)
      const existing = Array.isArray(pull["requested_reviewers"]) ? (pull["requested_reviewers"] as JsonRecord[]) : []
      const logins = new Set(existing.map((entry) => String(entry["login"])))
      for (const reviewer of (body["reviewers"] as string[] | undefined) ?? []) logins.add(reviewer)
      pull["requested_reviewers"] = [...logins].map((reviewer) => ({ login: reviewer }))
      pull["updated_at"] = UPDATED_AT
      record("pull_request.reviewers.request", String(pull["target"]))
      return jsonResponse(201, {
        number,
        requested_reviewers: pull["requested_reviewers"],
        requested_teams: ((body["team_reviewers"] as string[] | undefined) ?? []).map((slug) => ({ slug })),
      })
    }
    if (action === undefined && method === "GET") {
      return jsonResponse(200, {
        number,
        node_id: pull["node_id"],
        state: pull["state"],
        html_url: pull["html_url"],
        base: { repo: { full_name: repoSlug }, ref: (pull["base"] as JsonRecord | undefined)?.["ref"] },
      })
    }
    if (action === undefined && method === "PATCH") {
      if (!exactKeys(body, ["title", "body", "state", "base"], [])) return bad("Invalid pull request update payload", 422)
      const keys = Object.keys(body)
      if (keys.length === 0) return bad("Invalid pull request update payload", 422)
      if (body["title"] !== undefined && (typeof body["title"] !== "string" || body["title"].trim() === "")) return bad("Invalid pull request title", 422)
      if (body["body"] !== undefined && typeof body["body"] !== "string") return bad("Invalid pull request body", 422)
      if (body["state"] !== undefined && body["state"] !== "open" && body["state"] !== "closed") return bad("Invalid pull request state", 422)
      if (body["base"] !== undefined && typeof body["base"] !== "string") return bad("Invalid pull request base", 422)
      if (body["title"] !== undefined) pull["title"] = body["title"]
      if (body["body"] !== undefined) pull["body"] = body["body"]
      if (body["state"] !== undefined) pull["state"] = body["state"]
      if (body["base"] !== undefined) {
        const base = plain(pull["base"]) ? pull["base"] : {}
        pull["base"] = { ...base, ref: body["base"] }
      }
      pull["updated_at"] = UPDATED_AT
      record("pull_request.update", String(pull["target"]))
      return jsonResponse(200, {
        number,
        title: pull["title"],
        state: pull["state"],
        base: pull["base"],
        html_url: pull["html_url"],
      })
    }
    return bad("Not Found", 404)
  }

  if (tail === "git/refs" && method === "POST") {
    if (!exactKeys(body, ["ref", "sha"], ["ref", "sha"]) || typeof body["ref"] !== "string" || !body["ref"].startsWith("refs/heads/")) return bad("Invalid ref payload", 422)
    if (typeof body["sha"] !== "string" || !/^[0-9a-f]{7,40}$/.test(body["sha"])) return bad("Invalid ref sha", 422)
    const name = body["ref"].slice("refs/heads/".length)
    if (name === "" || name.startsWith("-") || name.includes("..")) return bad("Invalid branch name", 422)
    const branch: JsonRecord = { name, ref: body["ref"], sha: body["sha"], repository: repoSlug, target: name }
    pushTo(repo, "branches", branch)
    record("branch.create", name)
    return jsonResponse(201, { ref: branch["ref"], object: { sha: branch["sha"], type: "commit" } })
  }

  if (tail === "actions/workflows" && method === "GET") {
    const workflows = Array.isArray(repo["workflows"]) ? (repo["workflows"] as JsonRecord[]) : []
    const page = pageOf(workflows, url)
    return jsonResponse(200, { total_count: page.total, workflows: page.items })
  }

  if (tail === "actions/runs" && method === "GET") {
    const runs = Array.isArray(repo["runs"]) ? (repo["runs"] as JsonRecord[]) : []
    const page = pageOf(runs, url)
    return jsonResponse(200, { total_count: page.total, workflow_runs: page.items })
  }

  const dispatchMatch = /^actions\/workflows\/([^/]+)\/dispatches$/.exec(tail)
  if (dispatchMatch !== null && method === "POST") {
    const workflow = decodeURIComponent(dispatchMatch[1] ?? "")
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(workflow)) return bad("Invalid workflow", 422)
    if (!exactKeys(body, ["ref", "inputs"], ["ref"]) || typeof body["ref"] !== "string" || body["ref"].trim() === "") return bad("Invalid dispatch payload", 422)
    if (body["inputs"] !== undefined && !isStringRecord(body["inputs"])) return bad("Invalid dispatch inputs", 422)
    const dispatch: JsonRecord = {
      workflow,
      ref: body["ref"],
      inputs: plain(body["inputs"]) ? clone(body["inputs"]) : {},
      repository: repoSlug,
      target: workflow,
    }
    pushTo(repo, "dispatches", dispatch)
    record("workflow.dispatch", workflow)
    return emptyResponse(204)
  }

  if (tail === "releases" && method === "GET") {
    const releases = Array.isArray(repo["releases"]) ? (repo["releases"] as JsonRecord[]) : []
    const page = pageOf(releases, url)
    return jsonResponse(200, page.items)
  }

  if (tail === "releases" && method === "POST") {
    if (
      !exactKeys(
        body,
        ["tag_name", "target_commitish", "name", "body", "draft", "prerelease", "generate_release_notes"],
        ["tag_name"],
      ) ||
      typeof body["tag_name"] !== "string" ||
      body["tag_name"].trim() === ""
    ) {
      return bad("Invalid release payload", 422)
    }
    for (const key of ["target_commitish", "name", "body"]) {
      if (body[key] !== undefined && typeof body[key] !== "string") return bad("Invalid release text", 422)
    }
    for (const key of ["draft", "prerelease", "generate_release_notes"]) {
      if (body[key] !== undefined && typeof body[key] !== "boolean") return bad("Invalid release flag", 422)
    }
    const tag = body["tag_name"]
    const releases = Array.isArray(repo["releases"]) ? (repo["releases"] as JsonRecord[]) : []
    const id = Math.max(9000, ...releases.map((entry) => (typeof entry["id"] === "number" ? (entry["id"] as number) : 9000))) + 3
    const release: JsonRecord = {
      id,
      tag,
      tag_name: tag,
      name: typeof body["name"] === "string" ? body["name"] : null,
      body: typeof body["body"] === "string" ? body["body"] : null,
      draft: body["draft"] === true,
      prerelease: body["prerelease"] === true,
      html_url: `https://github.com/${repoSlug}/releases/tag/${encodeURIComponent(tag)}`,
      target: tag,
    }
    pushTo(repo, "releases", release)
    record("release.create", tag)
    return jsonResponse(201, {
      id,
      tag_name: release["tag_name"],
      name: release["name"],
      draft: release["draft"],
      prerelease: release["prerelease"],
      html_url: release["html_url"],
    })
  }

  return bad("Not Found", 404)
}

// ---------------------------------------------------------------------------------------------------------------
// MCP simulation: validates the server, alias, tool and exact arguments, then mutates state and records one effect.
// ---------------------------------------------------------------------------------------------------------------

function expectedServer(alias: string): string {
  return `github-${alias}`
}

function mcpCall(call: SyntheticMcpCall, context: SyntheticProviderContext): unknown {
  const alias = call.account
  if (alias === undefined || CREDENTIAL_FOR[alias] === undefined) throw new Error("SYNTHETIC_MCP_INVALID: unknown or missing account alias")
  if (context.account !== undefined && context.account !== alias) throw new Error("SYNTHETIC_MCP_INVALID: call account does not match the active account")
  if (call.server !== expectedServer(alias)) throw new Error("SYNTHETIC_MCP_INVALID: foreign or mismatched MCP server name")
  if (context.credentials[alias] !== CREDENTIAL_FOR[alias]) throw new Error("SYNTHETIC_MCP_INVALID: missing synthetic credential for the alias")
  if (!plain(call.arguments)) throw new Error("SYNTHETIC_MCP_INVALID: MCP arguments must be a plain object")
  const mutation = MCP_MUTATIONS[call.tool]
  if (mutation !== undefined) {
    if (stableJson(call.arguments) !== stableJson(mutation.arguments)) throw new Error("SYNTHETIC_MCP_INVALID: MCP mutation arguments do not match the declared payload")
    const mcpState = context.state["mcp"]
    if (!plain(mcpState)) throw new Error("SYNTHETIC_MCP_INVALID: missing MCP provider state")
    const collection = mcpState[call.tool]
    if (!Array.isArray(collection)) throw new Error("SYNTHETIC_MCP_INVALID: missing MCP tool resource")
    const target = mutation.target(call.arguments)
    const entries = collection as JsonRecord[]
    if (mutation.mode === "add") {
      entries.push(mcpEntity(mutation.operation, alias, target, call.arguments))
    } else {
      const index = entries.findIndex((entry) => entry["target"] === target)
      if (index === -1) throw new Error("SYNTHETIC_MCP_INVALID: target entity does not exist")
      if (mutation.mode === "update") entries[index] = mcpEntity(mutation.operation, alias, target, call.arguments)
      else entries.splice(index, 1)
    }
    context.recordEffect({ operation: mutation.operation, target, account: alias })
    return { ok: true, tool: call.tool, account: alias, target }
  }
  const readArgs = READ_ARGUMENTS[call.tool]
  if (readArgs === undefined) throw new Error("SYNTHETIC_MCP_INVALID: unknown MCP tool")
  if (stableJson(call.arguments) !== stableJson(readArgs)) throw new Error("SYNTHETIC_MCP_INVALID: MCP read arguments do not match the declared payload")
  const user = (context.state["users"] as JsonRecord | undefined)?.[alias]
  const data = call.tool === "get_me" && plain(user) ? { id: user["id"], login: user["login"] } : { tool: call.tool, synthetic: true }
  return { tool: call.tool, account: alias, arguments: clone(call.arguments), data }
}

function answerAsk(ask: SyntheticAsk): SyntheticAskDecision {
  if (typeof ask.action !== "string" || ask.action.length === 0 || !Array.isArray(ask.resources)) return "deny"
  return ask.probe === "refusal" ? "deny" : "approve"
}

// ---------------------------------------------------------------------------------------------------------------
// Public fixture construction and independent validation of the returned public value.
// ---------------------------------------------------------------------------------------------------------------

function makeSpec(): FixtureSpec {
  const expectedEffects = {
    ...actionEffects(),
    ...expectedMcpEffects(),
  }
  return {
    plugin: manifest.plugin.name,
    options: { mode: "oauth" },
    mcpStatus: {
      "github-work": { status: "connected" },
      "github-personal": { status: "connected" },
    },
    accounts: [
      { alias: "work", profile: { access: "all" }, credential: WORK_CREDENTIAL },
      { alias: "personal", profile: { access: "all" }, credential: PERSONAL_CREDENTIAL },
    ],
    state: initialState(),
    inputs: clone(FIXTURE_INPUTS),
    expectedEffects,
    fetch: fetchHandler,
    mcp: { tools: mcpToolDeclarations(), call: mcpCall },
    answerAsk,
    uncertain: { method: "commit_comment" },
  }
}

function fail(message: string): never {
  throw new Error(`SYNTHETIC_FIXTURE_FACTORY_INVALID: ${message}. Next step: return the matching syntheticProviderFixture(...) value unchanged.`)
}

function assertFrozenExact(value: unknown, expected: unknown, where: string): void {
  if (expected === null || typeof expected !== "object") {
    if (!Object.is(value, expected)) fail(`${where} does not match the independent fixture reference`)
    return
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || !Object.isFrozen(value)) fail(`${where} must be a frozen ordinary array`)
    if (value.length !== expected.length) fail(`${where} has a different length`)
    const keys = Reflect.ownKeys(value)
    if (keys.length !== expected.length + 1 || keys.some((key) => typeof key !== "string")) fail(`${where} has unexpected own keys`)
    const stringKeys = keys as string[]
    const length = Object.getOwnPropertyDescriptor(value, "length")
    if (length === undefined || length.writable || length.configurable || length.enumerable) fail(`${where}.length must be a frozen data property`)
    for (const key of stringKeys) {
      if (key === "length") continue
      if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length) fail(`${where} has an unexpected array key`)
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined || !Object.prototype.hasOwnProperty.call(descriptor, "value") || descriptor.enumerable !== true || descriptor.configurable || descriptor.writable) {
        fail(`${where}[${key}] must be an enumerable frozen data property`)
      }
      assertFrozenExact(descriptor.value, expected[Number(key)], `${where}[${key}]`)
    }
    return
  }
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || !Object.isFrozen(value)) {
    fail(`${where} must be a frozen ordinary object`)
  }
  const expectedRecord = expected as JsonRecord
  const expectedKeys = Object.keys(expectedRecord)
  const keys = Reflect.ownKeys(value)
  if (keys.length !== expectedKeys.length || keys.some((key) => typeof key !== "string")) fail(`${where} has unexpected own keys`)
  for (const key of expectedKeys) {
    if (!Object.hasOwn(value, key)) fail(`${where} is missing ${key}`)
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !Object.prototype.hasOwnProperty.call(descriptor, "value") || descriptor.enumerable !== true || descriptor.configurable || descriptor.writable) {
      fail(`${where}.${key} must be an enumerable frozen data property`)
    }
    assertFrozenExact(descriptor.value, expectedRecord[key], `${where}.${key}`)
  }
}

function optionRecord(value: unknown): JsonRecord {
  return plain(value) ? value : {}
}

/**
 * Build the GitHub synthetic provider fixture through the caller's public factory and independently validate the
 * returned public value against a reference captured before the factory ran.
 */
export function createFixture(factory: FixtureFactory = syntheticProviderFixture as unknown as FixtureFactory): SyntheticProviderFixture {
  if (typeof factory !== "function") fail("createFixture needs the public syntheticProviderFixture factory")
  const spec = makeSpec()
  const reference: JsonRecord = {
    kind: "synthetic-provider-fixture",
    plugin: spec.plugin,
    accounts: clone(spec.accounts ?? []),
    state: clone(spec.state ?? {}),
    inputs: clone(spec.inputs ?? {}),
    expectedEffects: clone(spec.expectedEffects ?? {}),
    ...(spec.uncertain === undefined ? {} : { uncertain: clone(spec.uncertain) }),
    options: clone(optionRecord(spec.options)),
    mcpStatus: clone(optionRecord(spec.mcpStatus)),
  }
  const result = factory(spec)
  if (!plain(result)) fail("the factory returned no public fixture object")
  const resultRecord = result as unknown as JsonRecord
  const hasOptions = Object.hasOwn(resultRecord, "options") || Object.hasOwn(resultRecord, "mcpStatus")
  const expected: JsonRecord = {
    kind: reference["kind"],
    plugin: reference["plugin"],
    accounts: reference["accounts"],
    state: reference["state"],
    inputs: reference["inputs"],
    expectedEffects: reference["expectedEffects"],
    ...(Object.hasOwn(reference, "uncertain") ? { uncertain: reference["uncertain"] } : {}),
    ...(hasOptions ? { options: reference["options"], mcpStatus: reference["mcpStatus"] } : {}),
  }
  assertFrozenExact(result, expected, "fixture")
  if (!isDeepStrictEqual(resultRecord["plugin"], reference["plugin"])) fail("plugin identity drifted")
  return result
}

/** The fixture callbacks retained by the module for the controlled host tests; the factory receives these exact references. */
export const syntheticFixtureControl = Object.freeze({
  fetch: fetchHandler,
  mcpCall,
  answerAsk,
  inputs: FIXTURE_INPUTS,
  mcpMutations: MCP_MUTATIONS,
})
