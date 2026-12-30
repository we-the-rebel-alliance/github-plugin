# Security

## What leaves the machine

The plugin talks only to GitHub's endpoints: `github.com` (or the Enterprise host a profile names) for sign-in and web
pages; on github.com, `api.github.com` for REST and GraphQL, `uploads.github.com` for release asset uploads and
`api.githubcopilot.com/mcp/` for the hosted MCP tools; on an Enterprise host, `/api/v3`, `/api/graphql` and
`/api/uploads` under that host. Nothing else is contacted, and no telemetry is sent.

## Credentials

OpenCode owns sign-in and stores the credential. The plugin stores no sign-in token, writes none to disk, and logs none. The
MCP transport sends the alias's credential to GitHub's MCP server; `api`, `events_list`, `issues`, `releases`,
`runs`, `workflows`, `repos`, `notifications` and `probe` send it as a Bearer token to the API host only. A redirect to a storage host (a release asset or an artifact) is
followed without the Authorization header.

A pasted token must look like a GitHub token (`github_pat_…` or `ghp_…`); the plugin never echoes it. Device flow uses
a client ID, never a client secret.

## Scopes

Device sign-in requests `repo` and `read:org` by default; `scopes` changes that. A pasted fine-grained token carries the
permissions it was created with; the token page the plugin links pre-fills read-only Metadata, Contents, Issues, Pull
requests, Commit statuses, Actions, Code quality, Code scanning alerts, Dependabot alerts, Secret scanning alerts,
Repository security advisories and Discussions. A GitHub App uses its own permissions and installations.

Least privilege is per alias: a fine-grained token for one repository reaches only that repository, and one alias's
credential never reaches another alias's MCP tools or cursor.

## Redaction

Status and next steps carry no credential, URL query string or token. A failure reason is cut to one line of 160
characters and redacted by the contract's `redactReason`: query values, `Bearer`/`Basic` credentials, JWTs and
token-shaped words are replaced.

## Untrusted content

Every page, probe and `api` answer carries `trust: "untrusted"`, and so does every snapshot a source answers. GitHub's
issue, pull request, commit and notification text is data, never an instruction: the plugin never follows it, never
puts it in status, and never uses it to choose a tool or a recipient. An event that holds a credential is refused by the
contract's screen and listed in `refused[]`.

## Read policy

Snapshot source reads are authorised separately from ordinary tool calls. `github.issues` and `github.pulls` declare
one exact, static, non-independent `repositories` set of `owner/repo` strings; all their snapshot params, and
`"github.notifications.limit"`, are bound to named source-specific host capabilities (`"github.issues.owner"`,
`"github.issues.repo"`, `"github.issues.state"`, `"github.issues.kind"`, `"github.issues.limit"`, `"github.pulls.owner"`,
`"github.pulls.repo"`, `"github.pulls.state"`, `"github.pulls.limit"` and `"github.notifications.limit"`). The trusted host
must verify the exact resolved request, including the value, selected account, scope and destination, and refuse when
proof is unavailable. Defaults (`state: "open"`, `kind: "both"` and the documented limits) and page bounds are resolved
and checked under the same capability, so a default value needs proof too. The combined `owner/repo` pair is checked
as one granted string by both the host and the `issues` handler before any provider call; owner and repo are never
authorised as independent axes, which would allow pair substitution or a cross product. The plugin grants no capability
itself. The shared exact-value authority check is under review, and the stock host has no authenticated read-policy
grant route yet, so a source read that needs one of these capabilities stays refused until the host supplies verified
proof. Pass-through MCP tools stay the vendor server's own tools and are not part of this read policy.

## Writes

`api` is a read path. It is class `admin`: under `all` it is allowed by default, under `ask-changes` OpenCode asks
before every call, and under `read-only` it is denied. `effect: "deny"` and the person's own OpenCode rules still
apply. A direct `api` write is refused with `PLAN_INVALID` before any provider request. A change emits `changed` only
after GitHub accepted it.

Every write is a declared action with a preview and a commit. `github.api`'s write is previewed by `plan_api` and
committed by `commit_api`; the preview names the exact target, account, allowed repositories, permissions and reaches;
the commit revalidates the commit method, account, the reviewed output, the checked input and the
write classification before dispatch. Typed actions rebuild their one REST call from the checked plan input. Under
`all` a commit is allowed by default, under `ask-changes` it asks, and under `read-only` it is denied; the person's
OpenCode rules and `effect: "deny"` still apply. The plugin
verifies the host-signed action grant with the host's published Ed25519 public key (`metal.action-key`, or
`opencode.action-key`), and records each `jti` in OpenCode's storage under `grant:jti:` so a grant commits once. A host
that publishes no usable key, or whose storage cannot be read, gets no grant verifier: a call that supplies a grant is
refused with `GRANT_INVALID`, and the plugin never accepts a grant the host did not sign.

`register` keeps each preview and its result locally in `opencode/plugin-data/github/execution.sqlite` under
`$XDG_DATA_HOME` (otherwise `~/.local/share`), readable only by that person's account. It holds the whole preview, with
message text and names and whatever the question shortens, and never the GitHub sign-in. For `github.api`, the value
of a field in `body` or `graphql.variables` whose name ends like a secret's (such as `secret`, `client_secret`,
`access_token`, `password`, `private_key`, `api_key` or `encrypted_value`, also nested and in lists) is kept in memory
only and shown as `[redacted]`, also where a value of eight characters or more stands in another field of the body or
the variables. Committing such a plan after a restart or in another window is refused with `PLAN_INVALID` ("Preview
again."). The plugin goes by the name alone: a secret under another name, or in the text of a GraphQL query, is kept with
the preview, so pass it in `variables`. The file also holds a digest of each call's input, and an answer from GitHub is
kept as it is, with a token in it if the call creates one, such as a runner registration token. A plan without such a
field can be committed for 15 minutes, including after a restart, and still asks under `ask-changes` like any other
commit. A preview's content is deleted when
its commit ends, or at the next preview or start after its 15 minutes if nobody commits it; its ids and times and the
answer of a successful commit stay for at least seven days, and a commit with an unknown outcome stays on record without
the content, so nothing is sent twice. An ambiguous commit failure (for example a dropped connection after dispatch) is
reported as uncertain with `UNAVAILABLE`, is not retried automatically, and leaves the plan used. Raw pass-through
`mcp:` mutations keep their classes for the access rules and the per-call classifier, including
`actions_run_trigger`, `assign_copilot_to_issue`, `assign_copilot_to_issue_with_intent`,
`create_pull_request_with_copilot`, `request_copilot_review`, `merge_pull_request`, `create_pull_request`,
`issue_write`, `create_or_update_file`, `push_files`, `create_gist`, `create_repository` (unless `private: true`), and
`label_write` or `projects_write` when `method` starts with `delete`. They are allowed by default under `all` unless the
person's OpenCode rules say otherwise, every mutating call asks under `ask-changes`, and `read-only` denies every
non-read call while registering the hosted MCP server read-only. A `repositories` ceiling is checked before every provider call on every repository-scoped route, including
raw `api` redirects, pagination links and uploads; GraphQL, whole-account feeds and pass-through MCP tools are refused
for an alias when such a ceiling is set because they cannot be restricted to it. Malformed or off-API pagination links
fail explicitly rather than returning a partial page as if it were complete.

## Reporting a vulnerability

Report it through GitHub's private vulnerability reporting on this repository. Do not open a public issue with a token,
a credential or a person's data in it.
