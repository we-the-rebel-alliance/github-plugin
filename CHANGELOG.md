# Changelog

## [0.0.14] - 2026-12-30

- Documents all eight sources and all eighteen actions in the shipped skills, adding `github.pr-automerge`, `github.assign` and `github.revoke`, and refreshes the skill frontmatter descriptions.
- Removes stale permission wording from the README, docs and skills so they describe allow-by-default under `options.access: "all"`: `ask-changes` asks before mutating calls, `read-only` denies them, and explicit user rules always apply.
- Reorders the README to the canonical ten sections and updates the install pin to `#v0.0.14`.

## [0.0.13] - 2026-12-30

- Updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.3` (`cccf84a31421717b335bde9f7d06bf86e5a863ec`) and rebuilds the bundle. Permissions are allow-by-default under `access: "all"`; `ask-changes` prompts for mutating methods, `read-only` denies them, and `effect: "deny"` plus the person's OpenCode rules always apply. The old manifest-level `effect: "ask"` declarations are removed.
- Adds four `table` snapshot sources with real handlers and tests: `github.releases` (`releases`), `github.runs` (`runs`), `github.workflows` (`workflows`) scoped by repository, and `github.repos` (`repos`) for the signed-in user's repositories.
- Adds six typed plan-and-commit actions: `github.branch-create`, `github.workflow-dispatch`, `github.release-create`, `github.pr-update`, `github.issue-close` and `github.pr-reviewer-request`, bringing the manifest to eighteen actions and 147 methods.
- Updates the security, configuration, capabilities, architecture, testing and skill guidance for allow-by-default permissions and the new sources and actions.

## 0.0.12 (2026-12-28)

- Updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.1` (`ac7885054679c116c4df5633dfd6a258063fd324`) and rebuilds the bundle.
- Adds `mode: "broker"` resolving short-lived tokens through the host `connectorToken("github", ...)` bridge with in-memory caching, single `401` refresh, disconnect invalidation, and a plain status message when GitHub is not yet configured by an administrator.
- Limits what an added account may set via `capabilities.accounts.dynamicProfile` and inherits omitted rights from the first configured account.

## 0.0.0-beta.9 (2026-12-28)

- Updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.8` (`e8a2dbce6b531a683e8015b1d7c0f1b91029b831`) and rebuilds the bundle.
- Marks every `events_list` `failed[]` entry with `kept: true` because the page cursor preserves each failed stream's position and held second for retry on subsequent calls.
- Keeps `more: false` when the only incomplete streams are failed streams, while preserving `state.held` for retry and returning `more: true` when real unread pagination remains.
- Catches errors when reading a stuck second so the failure is recorded in `failed[]` with `kept: true`, the stream's position and held second are preserved, and healthy streams are still returned.

## 0.0.0-beta.8 (2026-12-27)

- Updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.6` (`c8fbd1b6d9af4bdb8459ef82f6979051c16aed23`) and rebuilds the bundle.

## 0.0.0-beta.7 (2026-12-27)

- Updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.5` (`3081bcae078bbaa07cdee097e6dc96427004bce5`, runtime account guard and tool prompting updates) and rebuilds the bundle.

## 0.0.0-beta.6 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.4, commit `df67af905f984eb7d88ec2eae63bedfa25e61bc2`, preserving `retryAfterSec` across contract error helpers and RPC failures.
- **Options-based OAuth:** accepts and validates `options.oauth` against the contract schema (`redirectUri` and optional `clientId` HTTPS URLs, omitting `client_secret` and callback ports) while keeping hosted MCP server `oauth` empty (`{}`), because GitHub's hosted MCP server advertises neither dynamic client registration nor client ID metadata documents and sign-in uses GitHub device flow or a fine-grained personal access token.
- **Quiet skills until connected:** registers the plugin's skills only when at least one account is ready, updating the registration on status and account changes and disposing cleanly on teardown.
- **Dynamic accounts:** adds `accounts_add` and `accounts_remove` methods backed by `createDynamicAccountsManager` (`accounts.dynamic.v1` in plugin storage) with live profile resolution through `getAccounts`, so accounts can be added or removed at runtime without editing `opencode.json` or restarting the plugin while sibling accounts stay live.

## 0.0.0-beta.5 (2026-12-27)

- Bind `github.comment`, `github.issue-update`, `github.pr-review`, `github.pr-merge`, `github.label-add`, `github.pr-automerge` and `github.assign` to `github.activity` (alongside `github.issues` and `github.pulls`), and omit `promptField` from `github.issue-update` because its fields are structured rather than one free-text message.
- Add typed actions `github.pr-automerge` (enables GitHub auto-merge via `enablePullRequestAutoMerge`, resolving the pull request node id at commit time so preview performs no I/O) and `github.assign` (adds or removes assignees on an issue or pull request, `reversible: false`), bringing the manifest to twelve actions and 129 methods.
- Document every action's placement and event bindings in `docs/capabilities.md`, including why `github.api`, `github.revoke`, `github.issue-create` and `github.pr-create` bind to no event.

## 0.0.0-beta.4 (2026-12-27)

- `events_list` parses `Retry-After` (delta seconds or HTTP date) and `X-RateLimit-Reset` (when `X-RateLimit-Remaining` is `0`) on HTTP 429 and 403 rate-limit responses, reporting `RATE_LIMITED` with `retryAfterSec` in `failed[]` instead of `UNAVAILABLE`.
- `/notifications` distinguishes permanent unsupported responses (HTTP 404, 422, and non-rate-limited 403 missing scope or permission) from rate limits, transient 401, other 403, and 5xx errors, emitting `failed[]` with `more: true` so the cursor retries them instead of marking the stream complete.
- Large `events_list` search windows split date ranges when GitHub returns `incomplete_results: true` (keeping whole-second boundaries and preserving earlier completed sub-windows), and pull request review requests not already matched by `involves:<login>` are read in their own cursor stream (`r`, cursor format `k=4`) so dense-second walks, held reads and retries stay independent. Inside a dense-second offset walk, items are ordered by provider offset while keeping each event's exact `occurred_at` timestamp (whole-second `oldestFirst`).

## 0.0.0-beta.3 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- Pass-through MCP tools `create_or_update_file` and `push_files` ask every time, even when a saved rule allows the
  plugin, because they write directly to a branch. `docs/security.md` names every pass-through tool that always asks.

## 0.0.0-beta.2 (2026-12-27)

- Sign-in instructions name `/mcps` and `opencode mcp auth <server>` for MCP servers (keeping `/connect` only for
  Enterprise and repository-restricted aliases that have no MCP server), and the fine-grained token page uses the
  neutral name "GitHub plugin" and description "Used by the GitHub plugin.".
- `status` reports a server that is still connecting as `error`, with the next step "Ask again in a few seconds.", and
  writes no account event for it.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- **Storage of previews:** the content of a preview is deleted from the local file when its commit ends, or at the next
  preview or start after its 15 minutes if nobody commits it. The answer of a successful commit stays for at least seven
  days, so a repeated commit gets the same answer and nothing runs twice.
- **`github.api` secret fields:** the value of a field in `body` or `graphql.variables` whose name ends like a secret's
  (such as `secret`, `client_secret`, `access_token`, `password`, `private_key`, `api_key` or `encrypted_value`) stays in
  memory only and shows as `[redacted]` in the preview. A plan with such a field must be committed in the same OpenCode
  window; after a restart or in another window, the commit fails with `PLAN_INVALID` ("Preview again."). A secret
  written into the text of a GraphQL query is not recognised: pass it in `variables`.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.
- Bump the beta host baseline from exact OpenCode `2.6.6` to `2.6.7`, moving `@opencode/*` devDependencies to `2.6.7`
  and keeping `tested` empty.
- Move the plugin to `capabilities.version: 2` and package version `0.0.0-beta`, with exact OpenCode `2.6.6`
  devDependencies and an empty `tested` list pending stock host verification.
- Declare every action's title, description, combined `effects` and `reversible: false`; no action claims an undo action
  that does not exist. Declare `repositories` scope on `github.issues` and `github.pulls`, enforce it in `issues`, and
  refuse scope on the whole-source activity and notifications reads.
- Add the synthetic v2 suite and presentation fixtures, and refresh the skills, generated docs and conformance fixture.

## 0.0.11 (2026-12-21)

- **A notifications inbox source.** `notifications` reads the signed-in user's newest GitHub notifications as the
  contract's `inbox` snapshot, and `github.notifications` binds the same read to a dashboard: each item carries its id,
  title, repository, time and a web page, an unread thread is marked `important`, and `unread` counts the inbox only
  when the read saw all of it and every thread in it became an item. A page is an `https` address of at most 2048
  characters or it is left out, never cut; a thread whose time is not a datetime with an offset, or that carries what
  looks like a secret in its id, title, repository or page, becomes no item and makes the count null.
- **A pull request source.** `github.pulls` binds the `issues` table to pull requests alone through its fixed input
  `{ kind: "pull_requests" }`, so a dashboard reads pull requests without an issues row. An action that can reach a
  pull request names it in `appliesTo`, so its change nudges `github.pulls` as well as `github.issues`.
- **Eight typed actions, plan then commit.** `github.comment`, `github.issue-create`, `github.issue-update`,
  `github.pr-review`, `github.pr-merge`, `github.pr-create`, `github.label-add` and `github.notification-read` each take
  named fields and answer a preview that says what changes, which resource it reaches and the one request it sends.
  Every path segment is checked, so a traversal or a nested path is refused before any request, and a commit rebuilds
  its call from the plan's checked input rather than trusting the plan's path. A pull request's head may name another
  fork as `owner:branch`, a base may not carry a colon, a branch refuses a leading hyphen, and a label refuses a newline
  or another control character. Every sentence a person reads is at most 500 characters, and a body or a commit message
  is at most 18,000 characters, so a preview of maximum-length input stays inside the register's 65,536-byte plan limit.
  The eight typed commits take only `{ planId }`, so they are declared `accounts: none`.
  `github.api` and `github.revoke` are unchanged.
- **Every GitHub source states its category as `code`**, which the contract's conformance kit reads.
- **The documented text ceiling matches the code.** The typed actions describe a body or a commit message as at most
  18,000 characters, which is the limit the code enforces, rather than the 24,000 an earlier draft named. The
  architecture note also states the 19,000-byte JSON cap that the checked input applies.

## 0.0.10 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.9 (2026-12-19)

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.8 (2026-12-14)

Moves the plugin to OpenCode 2.5.1 and plugin-contract v0.6.0, and carries the organization baseline into `AGENTS.md`.
No method, schema, source or action changes, so nothing below breaks an install.

- **OpenCode 2.5.1:** `@opencode/plugin`, `@opencode/sdk` and `@opencode/client` move from 2.4.5 to 2.5.1, and
  `capabilities.plugin.host.tested` names `2.5.1`. The host range becomes `>=2.4.5 <2.6.0`, the one-release 2.4.5
  floor the contract carries, so a 2.4.5 install still starts and a 2.6.0 host is `HOST_UNTESTED`. The host suites boot
  the real 2.5.1 host, and the reusable plugin CI installs the pushed commit on 2.5.1.
- **plugin-contract v0.6.0:** the pin moves from `v0.5.0` to `v0.6.0`, commit
  `b3af392c48abf670a85706b13230af0db119d63e`, over `git+https://`. That release carries the 2.4.5 host floor, the
  host-neutral credential accessor, the host-asserted principal and the replay-safe completed plan, and it carries the
  call's trace into the account events.
- **Traced account events:** `status` passes the call's `traceparent` and `tracestate` to
  `createAccountTelemetry().record`, so an `account.*@1` record continues the host's trace instead of starting a root
  one. `register` keeps the `telemetry: { version }` wiring that names the plugin's version in each call record.
- **The organization baseline:** `AGENTS.md` carries the managed baseline block inside its 120-line budget and names
  no 2.4.x literal, and `LICENSE` names the alliance as the copyright holder. The README managed header is rendered by
  `repo-check`, which CI now runs as its own job through the reusable repository check.
- **CI:** the reusable plugin CI and the reusable repository check follow `master`, and the reusable plugin release is
  pinned at commit `df619fa03ec7fcd69cf0c415170edc204c6418b9`.
- `package.json`, `package-lock.json`, the built `dist/index.js`, `fixtures/conformance.json` and this changelog name
  version 0.0.8; `NOTICE` updates the bundled `@we-the-rebel-alliance/plugin-contract` attribution to `0.6.0`.

## 0.0.7 (2026-12-08)

The OpenCode 2.4.5 baseline: the host API, the contract and the reusable workflows move up together, and no method,
schema, source or action changes.

- **Version:** `0.0.7` (`+0.0.1` from `0.0.6`).
- **Contract:** pinned to `plugin-contract` v0.4.3, commit `a1c2ddc6f4337d061285081cb70a884ce8891f90`. This release is
  built and tested against OpenCode 2.4.5 and adds `AutomationApi.run` and the `share_preview` read class; the manifest
  is unchanged.
- **Host:** tested on OpenCode 2.4.5, inside the unchanged `>=2.4.1 <2.5.0` range. The dev dependencies
  `@opencode/plugin`, `@opencode/sdk` and `@opencode/client` pin 2.4.5, and the host tests boot that release.
- **CI:** the reusable `ci`, `release` and `docs` workflows of `we-the-rebel-alliance/.github` are pinned at commit
  `9845d9676dc7424f09171cec82ebefa97e77b88a`, which installs 2.4.5 in the smoke test and hands the runner's CA
  bundle to Node, so a job that fetches over TLS no longer fails with a chain error.

## 0.0.6 (2026-12-07)

- The `v0.0.0` wave: version `0.0.0` reset the line, and the plugin's own `api` write is declared as an action with a
  titled input schema and preview and commit methods. The vendor's `mcp:` writes stay methods under contract decision
  D12: a pass-through tool has no preview and commit for an action to name.
- `issues` lists one repository's issues and pull requests as the contract's `table` snapshot, newest update first, with
  optional `state`, `kind` and `limit`; the `github.issues` source makes it a provider for a dashboard, with one level
  of structured data.
- The docs site sets code in self-hosted OpenMono 1.001 and text in self-hosted Inter 4.1, with `font: false` and the
  faces' licenses and SHA-256 pins kept in `docs/fonts/`; the docs job proves the built site carries them and asks no
  font host.
- CI, docs and release call the organization's reusable workflows, pinned to one reviewed commit, with the merge queue
  trigger, the workflow-and-ref concurrency group and actionlint. `ci` is still the one required check, and the `pack`
  job it needs stays here because the reusable does not run it. The runner labels are in `.github/actionlint.yaml`.
- The copies of the organization's defaults go: the issue forms, the pull request template and `SECURITY.md` live once
  in `we-the-rebel-alliance/.github`.
- The contract resolves over `git+https://` in `package.json` and `package-lock.json`, so a fresh `npm ci` needs no SSH
  key, and the workflows' `insteadOf` workaround goes.
- `package.json` is private, and its description fits the standard's 120-character limit with no trailing full stop.
- The dead `docs/plugin-standard.md` and `docs/contract.md` links point at plugin-contract's `docs/reference/`.
- The README and the installation page pin the current release, `v0.0.6`.
- `plugin-contract` moves to `v0.4.1` (commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`). It trusts an RPC method's
  output schema the way it already trusted the input envelope, so `events_list` answers over RPC on OpenCode 2.4.1
  instead of failing with `rpc.invalid_output`; it removes the brand constant from the sign-in page, so `dist/` carries
  no product brand; and it writes `none` rather than an em dash in generated tables. Nothing this plugin declares
  changed.

## 0.0.2 (2026-12-01)

- An account that signs in, signs out or newly needs a sign-in writes one event in plugin-contract v0.1.1's envelope; a
  repeated state writes nothing.
- Each release's `SHA256SUMS` names its files by bare name, so `sha256sum -c SHA256SUMS` passes in a download folder.
- The lockfile resolves `cross-spawn` 7.1.2, past GHSA-ghv9-86vm-4v8m, through the manifest's `overrides`; the OpenCode
  2.4.x packages pin 7.0.6 exactly and no release in that line carries the fix.

## 0.0.1 (2026-12-01)

- The README states the repository's contract: what the plugin is for and not for, what it publishes and consumes, and
  who runs it.
- The README and the docs site read to the repository style, with getting started, guides, reference and development
  pages.

## 0.0.0 (2026-11-25)

- GitHub's connector on plugin-contract v0: the hosted MCP tools passed through per account alias, plus `api`,
  `events_list`, `probe` and `status`, one `register` call, and the provider behind `src/provider/`.
- Accounts: one GitHub MCP server per github.com alias (`github`, `github-work`, …), each with GitHub device sign-in or
  a personal access token; a profile `host` selects a GitHub Enterprise Server, which has no hosted MCP server and uses
  an integration of its own.
- `api` reads and changes GitHub's REST and GraphQL API, with pagination, downloads and release-asset uploads; a
  successful change emits `changed`.
- `events_list` reads the merged issue, pull request, commit and notification feed with a cursor bound to the alias;
  `status` reports every alias and the agents whose rules miss the generated ones.
- The plugin emits `changed`, `status` and `account`, declares the `github.activity` events source, and ships four
  skills and generated documentation.
- Tests: unit, host, a two-account conformance fixture and a packed-tarball check; `npm run check` also runs biome,
  `plugin-kit check` and `plugin-kit docs --check`.

### Removed since v0.0.11

- `/github-status` command and its TUI status dialog: the contract's `status` method (agent tool, Code Mode and RPC)
  answers the same state; a TUI dialog is outside the 4b scope.
- `describe`, the tools-RPC diagnostics method: contract v0 has no tools-RPC; `status` and the installed manifest are
  the diagnostics.
- `unknownTools` option: the contract's `methods` and `access` own tool classification; the plugin no longer filters the
  vendor's tool list. The `host` option moved to the account profile's `host`; it is not removed.
- `readOnly` option: deprecated in v0.0.11, where `true` meant `access: "read-only"` and `false` meant `"all"`; the
  greenfield options take `access: "read-only"` or `"all"` directly, and an old config with `readOnly` is now
  `OPTIONS_INVALID` instead of being silently mapped.
- Status rows `Access`, `Toolsets`, `Tools`, `Rules that never match`, the shadowed-skills `Skills` row and the
  `readOnly` deprecation `Note`: the contract's `status` schema keeps state, one entry per account, unguarded agents,
  host version/range/tested and next step. Access is the person's own option; toolsets and the tool list are in the
  configuration and docs; the unmatched-rule and shadowed-skill rows were pre-contract diagnostics; the `Note` row
  existed only for the removed `readOnly` option. Connection, Account, Host/OpenCode and Next step are kept in the new
  shape as `state`, `accounts[]`, `host` and `nextStep`.
