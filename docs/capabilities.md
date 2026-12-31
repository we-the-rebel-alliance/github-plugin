# Capabilities

Every method, source, action and bus event the manifest declares.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `api` | admin | optional | `rest.read`, `graphql.query`, `download` |
| `events_list` | read | optional | `search.issues`, `search.commits`, `notifications.list` |
| `issues` | read | optional | `issues.list`, `pull_requests.list` |
| `notifications` | read | optional | `notifications.list` |
| `probe` | read | optional | `users.get` |
| `status` | read | none | none |
| `accounts_list` | read | none | `users.get` |
| `accounts_add` | admin | none | `accounts.add` |
| `accounts_remove` | admin | none | `accounts.remove` |
| `plan_revoke` | read | optional | none |
| `commit_revoke` | write | none | none |
| `releases` | read | optional | `releases.list` |
| `runs` | read | optional | `actions.runs.list` |
| `workflows` | read | optional | `actions.workflows.list` |
| `repos` | read | optional | `repos.list` |
| `mcp:actions_get` | read | optional | `actions_get` |
| `mcp:actions_list` | read | optional | `actions_list` |
| `mcp:check_dependency_vulnerabilities` | read | optional | `check_dependency_vulnerabilities` |
| `mcp:custom_properties_read` | read | optional | `custom_properties_read` |
| `mcp:get_code_quality_finding` | read | optional | `get_code_quality_finding` |
| `mcp:get_code_scanning_alert` | read | optional | `get_code_scanning_alert` |
| `mcp:get_commit` | read | optional | `get_commit` |
| `mcp:get_copilot_space` | read | optional | `get_copilot_space` |
| `mcp:get_dependabot_alert` | read | optional | `get_dependabot_alert` |
| `mcp:get_discussion` | read | optional | `get_discussion` |
| `mcp:get_discussion_comments` | read | optional | `get_discussion_comments` |
| `mcp:get_file_contents` | read | optional | `get_file_contents` |
| `mcp:get_gist` | read | optional | `get_gist` |
| `mcp:get_global_security_advisory` | read | optional | `get_global_security_advisory` |
| `mcp:get_job_logs` | read | optional | `get_job_logs` |
| `mcp:get_label` | read | optional | `get_label` |
| `mcp:get_latest_release` | read | optional | `get_latest_release` |
| `mcp:get_me` | read | optional | `get_me` |
| `mcp:get_notification_details` | read | optional | `get_notification_details` |
| `mcp:get_release_by_tag` | read | optional | `get_release_by_tag` |
| `mcp:get_repository_tree` | read | optional | `get_repository_tree` |
| `mcp:get_secret_scanning_alert` | read | optional | `get_secret_scanning_alert` |
| `mcp:get_tag` | read | optional | `get_tag` |
| `mcp:get_team_members` | read | optional | `get_team_members` |
| `mcp:get_teams` | read | optional | `get_teams` |
| `mcp:github_support_docs_search` | read | optional | `github_support_docs_search` |
| `mcp:issue_artifact_read` | read | optional | `issue_artifact_read` |
| `mcp:issue_read` | read | optional | `issue_read` |
| `mcp:list_branches` | read | optional | `list_branches` |
| `mcp:list_code_scanning_alerts` | read | optional | `list_code_scanning_alerts` |
| `mcp:list_commits` | read | optional | `list_commits` |
| `mcp:list_copilot_spaces` | read | optional | `list_copilot_spaces` |
| `mcp:list_dependabot_alerts` | read | optional | `list_dependabot_alerts` |
| `mcp:list_discussion_categories` | read | optional | `list_discussion_categories` |
| `mcp:list_discussions` | read | optional | `list_discussions` |
| `mcp:list_gists` | read | optional | `list_gists` |
| `mcp:list_global_security_advisories` | read | optional | `list_global_security_advisories` |
| `mcp:list_issue_fields` | read | optional | `list_issue_fields` |
| `mcp:list_issue_types` | read | optional | `list_issue_types` |
| `mcp:list_issues` | read | optional | `list_issues` |
| `mcp:list_label` | read | optional | `list_label` |
| `mcp:list_notifications` | read | optional | `list_notifications` |
| `mcp:list_org_repository_security_advisories` | read | optional | `list_org_repository_security_advisories` |
| `mcp:list_pull_requests` | read | optional | `list_pull_requests` |
| `mcp:list_releases` | read | optional | `list_releases` |
| `mcp:list_repository_collaborators` | read | optional | `list_repository_collaborators` |
| `mcp:list_repository_security_advisories` | read | optional | `list_repository_security_advisories` |
| `mcp:list_secret_scanning_alerts` | read | optional | `list_secret_scanning_alerts` |
| `mcp:list_starred_repositories` | read | optional | `list_starred_repositories` |
| `mcp:list_tags` | read | optional | `list_tags` |
| `mcp:projects_get` | read | optional | `projects_get` |
| `mcp:projects_list` | read | optional | `projects_list` |
| `mcp:pull_request_read` | read | optional | `pull_request_read` |
| `mcp:repository_ruleset_read` | read | optional | `repository_ruleset_read` |
| `mcp:search_code` | read | optional | `search_code` |
| `mcp:search_commits` | read | optional | `search_commits` |
| `mcp:search_issues` | read | optional | `search_issues` |
| `mcp:search_orgs` | read | optional | `search_orgs` |
| `mcp:search_pull_requests` | read | optional | `search_pull_requests` |
| `mcp:search_repositories` | read | optional | `search_repositories` |
| `mcp:search_users` | read | optional | `search_users` |
| `mcp:actions_run_trigger` | write | optional | `actions_run_trigger` |
| `mcp:add_comment_to_pending_review` | write | optional | `add_comment_to_pending_review` |
| `mcp:add_issue_comment` | send | optional | `add_issue_comment` |
| `mcp:add_reply_to_pull_request_comment` | send | optional | `add_reply_to_pull_request_comment` |
| `mcp:assign_copilot_to_issue` | write | optional | `assign_copilot_to_issue` |
| `mcp:assign_copilot_to_issue_with_intent` | write | optional | `assign_copilot_to_issue_with_intent` |
| `mcp:create_branch` | write | optional | `create_branch` |
| `mcp:create_gist` | write | optional | `create_gist` |
| `mcp:create_or_update_file` | write | optional | `create_or_update_file` |
| `mcp:create_pull_request` | write | optional | `create_pull_request` |
| `mcp:create_pull_request_with_copilot` | write | optional | `create_pull_request_with_copilot` |
| `mcp:create_repository` | write | optional | `create_repository` |
| `mcp:create_repository_ruleset` | admin | optional | `create_repository_ruleset` |
| `mcp:custom_properties_write` | admin | optional | `custom_properties_write` |
| `mcp:delete_file` | delete | optional | `delete_file` |
| `mcp:delete_repository` | delete | optional | `delete_repository` |
| `mcp:discussion_comment_write` | send | optional | `discussion_comment_write` |
| `mcp:dismiss_notification` | write | optional | `dismiss_notification` |
| `mcp:fork_repository` | write | optional | `fork_repository` |
| `mcp:issue_artifact_write` | write | optional | `issue_artifact_write` |
| `mcp:issue_write` | write | optional | `issue_write` |
| `mcp:label_write` | write | optional | `label_write` |
| `mcp:manage_notification_subscription` | write | optional | `manage_notification_subscription` |
| `mcp:manage_repository_notification_subscription` | write | optional | `manage_repository_notification_subscription` |
| `mcp:mark_all_notifications_read` | write | optional | `mark_all_notifications_read` |
| `mcp:merge_pull_request` | write | optional | `merge_pull_request` |
| `mcp:projects_write` | write | optional | `projects_write` |
| `mcp:pull_request_review_write` | send | optional | `pull_request_review_write` |
| `mcp:push_files` | write | optional | `push_files` |
| `mcp:request_copilot_review` | write | optional | `request_copilot_review` |
| `mcp:star_repository` | write | optional | `star_repository` |
| `mcp:sub_issue_write` | write | optional | `sub_issue_write` |
| `mcp:unstar_repository` | write | optional | `unstar_repository` |
| `mcp:update_gist` | write | optional | `update_gist` |
| `mcp:update_issue_comment` | send | optional | `update_issue_comment` |
| `mcp:update_pull_request` | write | optional | `update_pull_request` |
| `mcp:update_pull_request_branch` | write | optional | `update_pull_request_branch` |
| `plan_api` | read | optional | `actions.plan` |
| `commit_api` | admin | none | `rest.write`, `graphql.mutation`, `upload` |
| `plan_comment` | read | optional | `actions.plan` |
| `commit_comment` | send | none | `actions.commit` |
| `plan_issue_create` | read | optional | `actions.plan` |
| `commit_issue_create` | write | none | `actions.commit` |
| `plan_issue_update` | read | optional | `actions.plan` |
| `commit_issue_update` | write | none | `actions.commit` |
| `plan_pr_review` | read | optional | `actions.plan` |
| `commit_pr_review` | send | none | `actions.commit` |
| `plan_pr_merge` | read | optional | `actions.plan` |
| `commit_pr_merge` | write | none | `actions.commit` |
| `plan_pr_create` | read | optional | `actions.plan` |
| `commit_pr_create` | write | none | `actions.commit` |
| `plan_label_add` | read | optional | `actions.plan` |
| `commit_label_add` | write | none | `actions.commit` |
| `plan_notification_read` | read | optional | `actions.plan` |
| `commit_notification_read` | write | none | `actions.commit` |
| `plan_pr_automerge` | read | optional | `actions.plan` |
| `commit_pr_automerge` | write | none | `actions.commit` |
| `plan_assign` | read | optional | `actions.plan` |
| `commit_assign` | write | none | `actions.commit` |
| `plan_branch_create` | read | optional | `actions.plan` |
| `commit_branch_create` | write | none | `actions.commit` |
| `plan_workflow_dispatch` | read | optional | `actions.plan` |
| `commit_workflow_dispatch` | write | none | `actions.commit` |
| `plan_release_create` | read | optional | `actions.plan` |
| `commit_release_create` | write | none | `actions.commit` |
| `plan_pr_update` | read | optional | `actions.plan` |
| `commit_pr_update` | write | none | `actions.commit` |
| `plan_issue_close` | read | optional | `actions.plan` |
| `commit_issue_close` | write | none | `actions.commit` |
| `plan_pr_reviewer_request` | read | optional | `actions.plan` |
| `commit_pr_reviewer_request` | write | none | `actions.commit` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|
| `github.activity` | events | `event` | `events_list` | code | true | `search.issues`, `search.commits`, `notifications.list` | free |
| `github.issues` | snapshot | `table` | `issues` | code | true | `issues.list`, `pull_requests.list` | free |
| `github.pulls` | snapshot | `table` | `issues` | code | true | `issues.list`, `pull_requests.list` | free |
| `github.notifications` | snapshot | `inbox` | `notifications` | code | true | `notifications.list` | free |
| `github.releases` | snapshot | `table` | `releases` | code | true | `releases.list` | free |
| `github.runs` | snapshot | `table` | `runs` | code | true | `actions.runs.list` | free |
| `github.workflows` | snapshot | `table` | `workflows` | code | true | `actions.workflows.list` | free |
| `github.repos` | snapshot | `table` | `repos` | code | true | `repos.list` | free |

### Actions

| Action | Effects | Preview | Commit |
|---|---|---|---|
| `github.api` | notify, irreversible | `plan_api` | `commit_api` |
| `github.revoke` | local | `plan_revoke` | `commit_revoke` |
| `github.comment` | notify | `plan_comment` | `commit_comment` |
| `github.issue-create` | notify | `plan_issue_create` | `commit_issue_create` |
| `github.issue-update` | notify | `plan_issue_update` | `commit_issue_update` |
| `github.pr-review` | notify | `plan_pr_review` | `commit_pr_review` |
| `github.pr-merge` | notify, irreversible | `plan_pr_merge` | `commit_pr_merge` |
| `github.pr-create` | notify | `plan_pr_create` | `commit_pr_create` |
| `github.label-add` | notify | `plan_label_add` | `commit_label_add` |
| `github.notification-read` | local | `plan_notification_read` | `commit_notification_read` |
| `github.pr-automerge` | notify, irreversible | `plan_pr_automerge` | `commit_pr_automerge` |
| `github.assign` | notify | `plan_assign` | `commit_assign` |
| `github.branch-create` | notify | `plan_branch_create` | `commit_branch_create` |
| `github.workflow-dispatch` | notify | `plan_workflow_dispatch` | `commit_workflow_dispatch` |
| `github.release-create` | notify | `plan_release_create` | `commit_release_create` |
| `github.pr-update` | notify | `plan_pr_update` | `commit_pr_update` |
| `github.issue-close` | notify | `plan_issue_close` | `commit_issue_close` |
| `github.pr-reviewer-request` | notify | `plan_pr_reviewer_request` | `commit_pr_reviewer_request` |

### Bus events

`rpc.github.changed`, `rpc.github.status`, `rpc.github.account`
<!-- /generated:capabilities -->

## Methods

`status` takes no account and reads no GitHub content. It reports the plugin's version, the OpenCode range, every alias
with its state and owner, the agents whose rules miss the generated ones, and one next step.

`probe` reads the signed-in owner for one alias, with one `GET /user` to confirm the token and the immutable numeric
user id. It reads no content.

`events_list` is the activity source's read: issue and pull request changes the user is involved in, commits they
authored, and notifications the sign-in may read, merged oldest first with a cursor. Each issue, pull request and commit
links to its exact item on the configured web host; a commit link names its commit id, never a moving branch. A
notification link is bound to the configured host, the notification's repository and its subject type, and a matching
`latest_comment_url` adds the exact issue, review or commit comment anchor; a mismatched or unsupported subject falls
back to the repository page on the configured host. The cursor is bound to the plugin, source, alias, verified numeric
user id, current login, exact host, issuer, manifest consent, host-asserted grant revision and account revision, so a
changed one is `CURSOR_INVALID`. An alias with a `repositories` ceiling refuses this whole-account feed because it
cannot be restricted to the ceiling.

`issues` lists one repository's issues and pull requests, newest update first, as a `table` snapshot: each row carries
`kind`, `number`, `title`, `state`, `labels`, `closed_at`, `updated_at` and `url`, plus `author`, `assignees`, `comments`,
`created_at`, `merged_at` and `draft` for a pick. It takes `owner` and `repo`, and may narrow with `state` (`open`,
`closed` or `all`), `kind` (`issues`, `pull_requests` or `both`) and `limit` (1 to 100, default 50). The answer is the
snapshot envelope `{ account, data, asOf, trust }`: one level of structured data, with no second `output` and no text
copy of the table. It is a sample, not a total.

`releases` lists one repository's releases as a `table` snapshot behind `github.releases`. It takes `owner`, `repo` and
an optional `limit` (1 to 100, default 50), and each row carries `tag`, `name`, `draft`, `prerelease`, `published_at`,
`author` and `url`. `runs` lists one repository's Actions workflow runs behind `github.runs`, with `id`, `name`,
`workflow`, `branch`, `status`, `conclusion`, `event`, `created_at`, `updated_at` and `url`. `workflows` lists one
repository's Actions workflow definitions behind `github.workflows`, with `id`, `name`, `path`, `state`, `created_at`,
`updated_at` and `url`. All three accept the same `owner`, `repo`, `limit` and repository `scope` as `issues` and
refuse a repository outside the granted scope before any provider call.

`repos` lists the signed-in user's repositories, most recently updated first, behind `github.repos`, with `full_name`,
`owner`, `private`, `archived`, `fork`, `language`, `stars`, `updated_at` and `url`. It takes an optional `limit` (1 to
100, default 50) and no repository scope: an alias with a configured `repositories` ceiling refuses this whole-account
read.

`notifications` reads the signed-in user's newest GitHub notifications, read and unread, newest first, as an `inbox`
snapshot: each item carries `id`, `title`, `from` (the repository), `at`, `url` and a `preview` of the subject's type and
reason, and an unread thread is marked `important`. It takes an optional `limit` of 1 to 30, default 20. An item's `url`
is bound to the configured host, the notification's repository and its subject type for issues, pull requests, commits
and discussions; a matching `latest_comment_url` adds the issue, review or commit comment anchor, and a mismatched or
unsupported subject falls back to the repository page on the configured host when GitHub supplied a valid HTTPS
repository page. It is an `https` address of at most 2048 characters, or it is left out: a page is never cut to fit. A
thread whose `at` is
not a datetime with an offset, or that carries what looks like a secret in its id, title, repository or page, becomes no
item at all. `unread` counts the inbox only when the read saw all of it and every thread in it became an item, and is null
otherwise, so a dropped thread never shortens the count. The answer is the snapshot envelope
`{ account, data, asOf, trust }` with the contract's `inbox` output in `data`. An alias with a `repositories` ceiling
refuses the whole-account inbox.

`api` reads GitHub's REST and GraphQL API. It reads with GET and HEAD, the two Markdown renders, and a GraphQL query; a
direct write (a REST method other than those, an upload, or a GraphQL mutation) is refused with `PLAN_INVALID` before any
provider call. Writes are the `github.api` action: `plan_api` previews and `commit_api` commits the reviewed input after
revalidating the commit method, account, reviewed output, checked input and write classification. `api` declares only
the reads it dispatches (`rest.read`, `graphql.query`, `download`); `commit_api` declares the writes it dispatches
(`rest.write`, `graphql.mutation`, `upload`). `plan_api` previews the exact target, account, allowed repositories and
permissions, its `reaches` and the changes as sentences. A download writes a file inside the project, at most 2 GB; an
upload sends a project file of at most 100 MB. Pagination follows only a valid same-API `next` link; a malformed or
off-API link fails explicitly. A 4xx is a result with `ok: false`, not an exception. A `repositories` ceiling is checked
on every hop, including redirect targets, pagination links and uploads, before any provider call; paths under
`/repos/owner/repo` must stay inside the ceiling, and GraphQL and other REST paths are refused while it is set.

## Pass-through MCP tools

The 98 `mcp:<tool>` entries are GitHub's hosted MCP server's own tools. The plugin declares them so the contract and the
access rules know each one's class, but it never registers or proxies them: the server owns the tool. OpenCode names
them `github_<tool>` for `default` and `github-<alias>_<tool>` for any other alias, and a rule for one alias cannot
match another's tool. The tool takes no `account` argument: its server's name is the alias. The manifest's
`accounts: "optional"` on those entries is the inventory's classification of the per-alias server, not a field the
vendor's tool accepts. The hosted server sends `X-MCP-Readonly: true` only when that alias's access level is
`read-only`; the 37 write-capable `mcp:` entries keep their classes and the per-call classifier, `all` allows them by
default, `ask-changes` asks before every mutating call, `read-only` denies every non-read call, and the person's own
OpenCode rules still apply. Use a typed action or `plan_api` then `commit_api` for reviewed changes. On a GitHub Enterprise alias, or an alias with a
`repositories` ceiling, there are no MCP tools; `api` and the typed actions are its tools.

## Source

All eight sources are private (`private: true`, category `code`, `identityService: "github"`) and cost `free`: each can
return data the sign-in is allowed to see, including public and private repositories, private notifications or a
viewer-dependent inbox. The whole source is classified by its most sensitive possible output, so a public repository
read is not relaxed to shared data. GitHub's API is not billed; GitHub's rate limits still apply. Owner ids carry the
verified immutable numeric GitHub user id `github:<id>`; the current login is a label. Actor ids from GitHub payloads
carry the exact login subject with its case preserved. A configured Enterprise host is label-only for the owner and no
`login@host` subject is invented; cursors additionally bind the exact host, issuer and numeric id.

`github.activity` is an events source (`kind: "events"`, `reads: "event"`). Its labels say what each item was (`issue`, `pr`, `commit`,
the notification's type) and its state. It reads repositories the sign-in can see and the person's notifications, and
has no repository filter, so it has no `scope` descriptor and no snapshot params: it is read only as the whole source
and refuses a scope input. Its `signals: ["bus"]` means the plugin emits `changed` after its own successful write (a
typed commit or `commit_api`). Pass-through MCP reads cannot be observed and emit no `changed`; raw MCP mutations
follow their classes.

`github.issues` is a snapshot source (`kind: "snapshot"`, `output: "table"`) read by `issues`. It takes the repository
as required `owner` and `repo` params, with optional `state` (`open`, `closed` or `all`), `kind` (`issues`,
`pull_requests` or `both`) and `limit` (1 to 100, default 50) params. Its `scope` descriptor declares one
`repositories` key: an exact, static, non-independent `set` of non-empty `owner/repo` strings. A restricted grant lists
`owner/repo` values and the selection is exact, so a request cannot drop or widen it; a read whose combined
`owner/repo` is outside them is refused with `PERMISSION_DENIED` before any provider call. Without a scope it is read as
the whole source. Empty, malformed or unknown scope keys are refused with `INPUT_INVALID`. A dashboard binds it as a
provider and picks row fields such as `rows[].title`; an action can call `issues` live. Its answer is
`{ account, data, asOf, trust }`, with the contract's `table` output in `data`.

`github.pulls` is a snapshot source with the same `table` output, the same `issues` method and the same `repositories`
scope descriptor. Its fixed input is `{ kind: "pull_requests" }`, so its params are `owner`, `repo`, `state` and
`limit` alone: a read lists one repository's pull requests alone, and `kind` is not a param and cannot be overridden.
An account-level `repositories` ceiling is enforced together with the source scope, and neither can widen the other.
Two snapshot sources share one read method because the method's input selects which rows it lists, so a dashboard
binds the one it means and never both.

`github.notifications` is a snapshot source (`kind: "snapshot"`, `output: "inbox"`) read by `notifications`. Its one
param is `limit` (1 to 30, default 20). It has no repository filter, so it has no `scope` descriptor: it is read only
as the whole signed-in user's inbox and refuses a scope input. A dashboard binds it and picks item fields such as
`items[].title`.

`github.releases`, `github.runs` and `github.workflows` are snapshot sources with the `table` output, read by
`releases`, `runs` and `workflows`. Each takes `owner` and `repo` as required params, `limit` (1 to 100, default 50) and
the same static `repositories` `scope` descriptor as `github.issues`; a restricted read must name a granted
`owner/repo` pair. `github.repos` is a snapshot source with the `table` output read by `repos`; its only param is
`limit` (1 to 100, default 50), it declares no scope, and an alias with a configured `repositories` ceiling refuses it.

### Read policy and authority

Every snapshot param carries one explicit read-policy binding. `github.issues` binds `owner`, `repo`, `state`, `kind`
and `limit` to the source-specific capabilities `"github.issues.owner"`, `"github.issues.repo"`, `"github.issues.state"`,
`"github.issues.kind"` and `"github.issues.limit"`. `github.pulls` binds `owner`, `repo`, `state` and `limit` to
`"github.pulls.owner"`, `"github.pulls.repo"`, `"github.pulls.state"` and `"github.pulls.limit"`. `github.releases`,
`github.runs` and `github.workflows` bind `owner`, `repo` and `limit` to `"github.<source>.owner"`,
`"github.<source>.repo"` and `"github.<source>.limit"`; `github.notifications` and `github.repos` bind `limit` to
`"github.notifications.limit"` and `"github.repos.limit"`. The bindings do not grant a capability. The named capability is an input to the
host decision, never proof on its own. The trusted host must verify, for the exact resolved request, the parameter
value, selected account, source scope selection and destination, and refuse when that proof is unavailable.

The repository selector is a combined pair, never two independent axes. For `github.issues`, `github.pulls`,
`github.releases`, `github.runs` and `github.workflows` the host must check that the exact resolved `owner/repo` string
is one member of the restricted `repositories` selection; their handlers also check the same combined pair locally
against `scope.repositories` and any configured account ceiling before any provider call. A grant selecting
`example/work` and `other/repo` therefore never authorises `example/repo`. Checking owner and repo separately against
the selected values would permit pair substitution and a cross product, and is refused.

Filters, defaults and page bounds are authorised through the same named capabilities. `state` defaults to `open`,
`kind` to `both` on `github.issues`, and `limit` to 50 on `github.issues` and `github.pulls` or 20 on
`github.notifications`. The read policy resolves those defaults before it checks the capability, so a default value
needs the same proof as an explicit value. The schemas hold the enums and the limit bounds (1 to 100 for issues and
pull requests, 1 to 30 for notifications), and the handlers check them again. The fixed `kind: "pull_requests"` input
of `github.pulls` (and the fixed `source` input of the sources that carry one) cannot be replaced by a colliding param.

The shared exact-value authority check is still under review, and the stock host has no authenticated read-policy grant
route for these capabilities yet. Until the host supplies that proof, a host-authorised source read that needs one of
these capabilities stays refused; the plugin grants nothing itself and never treats caller JSON or account identity as
proof. Ordinary tool calls, nested pass-through MCP tools and app actions stay distinct: tool calls follow method
access, account resolution and the configured ceiling; pass-through MCP tools stay the vendor server's own tools and
are refused for a restricted alias; writes use reviewed plan and commit actions.

## Actions and bus events

The manifest declares eighteen actions. `github.api` sends any reviewed REST or GraphQL write a caller confirmed: its preview
is `plan_api`, a read that checks the call changes GitHub and answers a plan, and its commit is `commit_api`, which
revalidates the commit method, reviewed output, checked input and write classification before it runs the call. Direct
`api` writes are refused, while raw MCP mutations follow their classes. `github.revoke` forgets one alias's sign-in,
previewed by `plan_revoke` and committed by `commit_revoke`.

The other sixteen are typed: each has its own input of named fields, so a person confirms what they mean instead of a path.
Each preview answers the one request it will send, in words: the title and the fields of the input, the method and path
(or the GraphQL mutation and variables), what changes and which resource it reaches.

| Action | Does | Effects | Reversible |
|---|---|---|---|
| `github.comment` | One comment on an issue or pull request | notify | false |
| `github.issue-create` | One new issue, with a title, a description and labels | notify | false |
| `github.issue-update` | A title, a description, a state or labels on one issue | notify | false |
| `github.pr-review` | One review, with `COMMENT`, `APPROVE` or `REQUEST_CHANGES` | notify | false |
| `github.pr-merge` | One merge, by merge, squash or rebase | notify, irreversible | false |
| `github.pr-create` | One pull request from a head branch into a base branch | notify | false |
| `github.label-add` | Labels on one issue or pull request | notify | false |
| `github.notification-read` | One notification thread marked read, in the user's own inbox | local | false |
| `github.pr-automerge` | Auto-merge on one pull request when required checks pass | notify, irreversible | false |
| `github.assign` | Add or remove assignees on one issue or pull request | notify | false |
| `github.branch-create` | One new branch at an existing commit | notify | false |
| `github.workflow-dispatch` | Trigger one Actions workflow on a ref with optional string inputs | notify | false |
| `github.release-create` | One release for a tag, optional draft, prerelease and generated notes | notify | false |
| `github.pr-update` | A title, description, state or base branch on one pull request | notify | false |
| `github.issue-close` | Close one issue, optionally as completed or not_planned | notify | false |
| `github.pr-reviewer-request` | Request users or teams to review one pull request | notify | false |

Every action also has a title and description, and its input is a form whose fields, including nested fields, carry
titles. None declares an undo action, so every action states `reversible: false`; removing labels again or marking a
thread differently is not promised as an undo action of this plugin. `github.api`, `github.pr-merge` and
`github.pr-automerge` list `notify, irreversible`; `github.revoke` and `github.notification-read` are `local`; pushing a
change to an issue, pull request, label or assignee list is `notify`. The action's `effects` describe the combined consequences, while
each method's `effect` (`ask` or `deny`) narrows access separately.

### Action placement and event bindings

Each action states where it fits: the sources it applies to, the event kinds and `ids` it binds, and the `promptField`
that receives the person's text, or one sentence saying why it fits no event.

| Action | Sources | Events and input mapping | `promptField` |
|---|---|---|---|
| `github.comment` | `github.activity`, `github.issues`, `github.pulls` | `issue`, `pr`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | `body` |
| `github.issue-update` | `github.activity`, `github.issues`, `github.pulls` | `issue`, `pr`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | none (structured fields: title, body, state or labels) |
| `github.pr-review` | `github.activity`, `github.issues`, `github.pulls` | `pr`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | `body` |
| `github.pr-merge` | `github.activity`, `github.issues`, `github.pulls` | `pr`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | `message` |
| `github.pr-automerge` | `github.activity`, `github.issues`, `github.pulls` | `pr`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | `message` |
| `github.label-add` | `github.activity`, `github.issues`, `github.pulls` | `issue`, `pr`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | none (structured list of label names) |
| `github.assign` | `github.activity`, `github.issues`, `github.pulls` | `issue`, `pr`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | none (structured list of logins and `add` or `remove`) |
| `github.pr-update` | `github.activity`, `github.issues`, `github.pulls` | `pr`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | none (structured fields: title, body, state or base) |
| `github.issue-close` | `github.activity`, `github.issues` | `issue`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | none (structured number and reason) |
| `github.pr-reviewer-request` | `github.activity`, `github.issues`, `github.pulls` | `pr`: `{ owner: ids.owner, repo: ids.repo, number: ids.number }` | none (structured reviewers and team slugs) |
| `github.notification-read` | `github.notifications`, `github.activity` | `event`: `{ threadId: ids.threadId }` | none (structured thread id only) |

Actions that bind to no event:

- `github.api` (no `appliesTo` sources): It sends an arbitrary caller-supplied REST or GraphQL write that targets no single event shape or repository item.
- `github.revoke` (no `appliesTo` sources): It revokes one alias's local sign-in rather than acting on a GitHub event, issue, pull request or notification.
- `github.issue-create` (source `github.issues`): It creates a new issue instead of acting on an existing event, so no event supplies a target item or identifier.
- `github.pr-create` (sources `github.issues`, `github.pulls`): It opens a new pull request from a head branch into a base branch rather than acting on an existing event.
- `github.branch-create` (sources `github.issues`, `github.pulls`): It creates a new branch rather than acting on an existing item.
- `github.workflow-dispatch` (sources `github.workflows`, `github.runs`): It starts a new run from a workflow definition rather than acting on an existing event.
- `github.release-create` (source `github.releases`): It publishes a new release rather than acting on an existing item.

Every path segment is checked against the characters GitHub sends as themselves, so a value such as `..`, `owner/repo` or
a branch that is not one is refused before any request. A branch name refuses a leading hyphen and an empty or `..`
segment; a pull request's `head` may carry one `owner:` prefix for another fork, and its `base` may not carry a colon. A
label refuses a newline or another control character, because GitHub shows each one on a line. Each sentence a person
reads is at most 500 characters, and a long list of labels is cut in the sentence while the checked input keeps every
label whole. A body or a commit message is at most 18,000 characters, so the plan, which carries the text twice, stays
inside the register's 65,536-byte plan limit. A typed action's commit rebuilds the call from the plan's checked
input rather than trusting the plan's path, so nothing the plan carries reaches GitHub unchecked. A change emits
`changed` for each source the action names in `appliesTo`; an action that can reach a pull request names `github.pulls`
as well as `github.issues`.

Under `all` an action commit is allowed by default, under `ask-changes` it asks through the access rules, and under
`read-only` each is off; `effect: "deny"` and the person's own OpenCode rules still apply.

The 37 write-capable `mcp:` tools are the vendor server's own writes, not methods this plugin handles. They keep their
classes in the manifest and the per-call classifier: `all` allows them by default, `ask-changes` asks before every
mutating call, `read-only` denies every non-read call, and the person's own OpenCode rules still apply. Use a typed
action or `plan_api` then `commit_api` for reviewed changes.
An ambiguous commit failure (for example a lost response after dispatch) is reported as uncertain with `UNAVAILABLE`,
is not retried automatically, and leaves its plan used; check GitHub before making a new plan.

The plugin emits `changed` after its own write, `status` when its state changes, and `account` when an alias signs in or
needs sign-in.

If one feed stream fails, the page is still returned: the other streams are listed, and `failed[]` holds the failed
stream (`github:issues`, `github:pull_requests`, `github:review_requests`, `github:commits` or `github:notifications`)
with its error code and `kept: true`. The failed stream keeps its cursor position and any held second so the next read
retries it without forcing `more: true`; a consumer may advance its cursor when every entry in `failed[]` sets
`kept: true`. A cursor is also invalid if the verified numeric user id, current login, exact host, issuer,
manifest consent, host-asserted grant revision or account revision changed; another alias's, another account's or a
tampered cursor is `CURSOR_INVALID`.
