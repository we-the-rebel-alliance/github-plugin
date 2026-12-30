# GitHub plugin for OpenCode

<!-- header:start -->
<!-- header:meta {"title":"GitHub","tagline_1":"GitHub in OpenCode.","tagline_2":"Issues, pull requests, Actions and code.","strip":"plugin-contract \u00b7 MCP \u00b7 OpenMono docs","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/github-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/github-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/github-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/github-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/github-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
  ____ _ _   _   _       _
 / ___(_) |_| | | |_   _| |__
| |  _| | __| |_| | | | | '_ \
| |_| | | |_|  _  | |_| | |_) |
 \____|_|\__|_| |_|\__,_|_.__/

   GitHub in OpenCode.
   Issues, pull requests, Actions and code.
```

<div align="center">

**GitHub in OpenCode. Issues, pull requests, Actions and code.**
plugin-contract · MCP · OpenMono docs

[Docs](https://we-the-rebel-alliance.github.io/github-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/github-plugin/security/policy)

</div>

<!-- header:end -->

GitHub's repositories, code, issues, pull requests, Actions and security alerts in OpenCode, through GitHub's hosted
MCP server and its REST and GraphQL API. It gives each github.com account alias its own hosted MCP server, so an agent
can work in two accounts at once without one alias's token reaching the other's tools. It is for people who work in
GitHub from OpenCode, and for teams whose agents read and change their repositories.

## What it does

- Reads and searches repositories, code, issues, pull requests, discussions, gists, releases, Actions runs and security
  alerts through GitHub's own MCP read tools.
- Reads GitHub's REST and GraphQL API for what the MCP tools lack: release assets and uploads, branch protection,
  auto-merge state, Actions variables and artifacts, and GraphQL queries. Direct `api` writes are refused; every write
  goes through a reviewed plan.
- Works in several GitHub accounts at once, one alias per account, each with its own credential and tool names.
- Follows the issues, pull requests, commits and notifications you are involved in as a cursor-based feed an automation
  can read. The cursor is bound to the account, sign-in, manifest consent, grant revision and account revision.
- Lists one repository's issues and pull requests, releases, Actions workflows and workflow runs, and the signed-in
  user's repositories as `table` snapshots, so a dashboard reads structured rows instead of polling the vendor's tool
  answers.
- Signs in through GitHub device flow or a fine-grained personal access token, and reads an Enterprise Server through
  `api`.
- Keeps reads and changes apart: reads run at every access level. `all`, the default, allows every method the
  manifest does not deny; `ask-changes` asks before every mutating method, and `read-only` denies them. `effect: "deny"`
  and the person's own OpenCode rules always apply. Pass-through MCP tools keep their classes for the access rules and
  the per-call classifier. The hosted server is registered read-only only when `access` is `read-only`. A `repositories`
  ceiling applies to `api`, typed actions and snapshots, and removes pass-through MCP tools for that alias.

## Contract

- **For:** GitHub's repositories, code, issues, pull requests, Actions and security alerts in OpenCode, for people who work in GitHub from OpenCode and for teams whose agents read and change their repositories.
- **Not for:** the plugin contract and its conformance kit, which `plugin-contract` holds; another service's tools, which that service's own `<name>-plugin` holds; or the OpenCode host and its credentials, which OpenCode owns.
- **Publishes:** a GitHub release for each plain tag `vX.Y.Z`, not an npm package: the packed plugin tarball at `X.Y.Z` with its `capabilities` manifest version 2, its plugin-contract v0 conformance report `conformance.json`, and `SHA256SUMS` with their SHA-256 digests.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` `v0.8.3`, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`, and OpenCode's `@opencode/plugin` 2.6.7 at its `sha512` digest; GitHub's hosted MCP server, its REST API version `2022-11-28` and its GraphQL API.
- **Run by:** the OpenCode hosts that install it, a person's OpenCode and a product host that pins a release tag. `deploy` does not run it.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.8.3/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval.
Show only the scopes the current connection requests, then the scopes the provider actually grants.

## Highlights

- **One account, one server.** Each github.com alias gets its own GitHub MCP server, named `github` or `github-<alias>`.
- **Two accounts, no leaks.** One alias's token, cursor and tool rules never reach another alias's tools.
- **The vendor's tools, passed through.** GitHub's hosted MCP server carries the 98 declared tools, and each keeps its
  class for the access rules and the per-call classifier. `all` allows them by default, `ask-changes` asks before every
  mutating one, and `read-only` denies every non-read call and registers the server read-only. The person's own
  OpenCode rules always apply.
- **`api` reads, plan then commit for writes.** One REST or GraphQL read covers what the MCP tools lack, with
  pagination and downloads. A write uses `plan_api` then `commit_api`, which revalidates the reviewed input and its
  classification before dispatch.
- **An activity feed with a cursor.** `events_list` merges issues, pull requests, commits and notifications, oldest
  first, per account, with the cursor fenced by consent, grant and account revisions.
- **An issues snapshot for dashboards.** `issues` lists a repository's issues and pull requests as one `table` with
  one level of structured data, read through the `github.issues` source, and `github.pulls` binds the same table to pull
  requests alone.
- **An inbox snapshot for dashboards.** `notifications` reads the newest GitHub notifications as one `inbox`, read
  through the `github.notifications` source, with unread threads marked.
- **More table snapshots for dashboards.** `releases`, `runs`, `workflows` and `repos` read one repository's releases,
  Actions runs and workflow definitions, and the signed-in user's repositories as `table` snapshots behind
  `github.releases`, `github.runs`, `github.workflows` and `github.repos`.
- **Eighteen actions, plan then commit.** Each write has a title, a description, combined `effects` and an explicit
  `reversible: false`; it previews what it changes and who it reaches, then commits through the plugin-local single-use
  journal, with a host-signed grant when supplied verified. The actions cover `api` for any reviewed REST or GraphQL
  write, revoking one alias's sign-in, and typed actions for a comment, an issue, a review, a merge, auto-merge, a pull
  request, a label, assignees, a notification, a branch, a workflow dispatch, a release, pull request updates, closing
  an issue and requesting reviewers. An ambiguous commit failure stays uncertain and is never retried automatically.
- **Untrusted by default.** Every page, snapshot, probe and action answer carries `trust: "untrusted"`, and GitHub's
  text never becomes an instruction or a status line.
- **Plans and grant receipts only.** OpenCode holds the credentials; the plugin writes no sign-in token to disk and logs
  none. Previewed plans and their results are kept locally in `opencode/plugin-data/github/execution.sqlite`, and
  single-use `grant:jti:` receipts live in OpenCode's storage.
- **A supported beta host.** OpenCode 2.6.7 is the supported beta target with `tested` empty pending release
  qualification; other versions start and report that version as untested, refusing only when a required API is missing.

## 30-second start

OpenCode `2.6.7` as the supported beta target, and a GitHub account.

```sh
opencode plugin add github:we-the-rebel-alliance/github-plugin#v0.0.14
```

`v0.0.14` is a release for OpenCode 2.6.7. Start a new session, open `/mcps`, choose `github` (or `github-<alias>`)
and sign in, or run `opencode mcp auth github`. In an app that has no `/mcps`, open its list of MCP servers in the settings and sign in there.
For a GitHub Enterprise or repository-restricted alias (which has no MCP server), run `/connect` and choose `GitHub` (or `GitHub (<alias>)`). Ask the agent to call the plugin's `status` tool. It reports each alias, its state and one next step.
[Quick start](docs/getting-started/quickstart.md) reads a repository and a page of activity.

## Documentation

The site is at **https://we-the-rebel-alliance.github.io/github-plugin/**.

| Section | Pages |
|---|---|
| Getting started | [Installation](docs/getting-started/installation.md), [Quick start](docs/getting-started/quickstart.md) |
| Guides | [Two GitHub accounts](docs/guides/two-accounts.md), [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [Contract](docs/reference/contract.md), [Capabilities](docs/capabilities.md), [Configuration](docs/configuration.md), [Accounts](docs/accounts.md), [Automations](docs/automations.md), [Security](docs/security.md) |
| Development | [Architecture](docs/development/architecture.md), [Testing](docs/development/testing.md), [CI](docs/development/ci.md), [Release](docs/development/release.md) |

## Capabilities

The plugin's contract surface, generated from `package.json`.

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

## Errors

The contract's codes, generated from the contract.

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->

## Development

Node 24, and Python 3 for the docs site.

```sh
npm ci --ignore-scripts
npm run check

python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

`npm run check` runs what CI runs: lint, typecheck, the bundle, the tests, the pack check, the brand guard,
`plugin-kit check` and `plugin-kit docs --check`. `.cache` is outside the tree `plugin-kit check` scans, and Git ignores it.
[CONTRIBUTING.md](CONTRIBUTING.md) has the layout and the rules.

## Release

A release is prepared in one pull request, `chore(release): prepare vX.Y.Z`, with the version and the changelog section.
An annotated tag `v<version>` on a green commit of `master` starts the Release workflow. It checks the tag, runs the gate and
publishes a GitHub release with the packed tarball, the conformance report and `SHA256SUMS`. A host installs it as
`github:we-the-rebel-alliance/github-plugin#v0.0.14`. The steps are in [Release](docs/development/release.md).

## Licence

MIT. See [LICENSE](LICENSE).
