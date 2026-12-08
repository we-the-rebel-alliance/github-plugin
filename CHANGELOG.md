# Changelog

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
  faces' licences and SHA-256 pins kept in `docs/fonts/`; the docs job proves the built site carries them and asks no
  font host.
- CI, docs and release call the organisation's reusable workflows, pinned to one reviewed commit, with the merge queue
  trigger, the workflow-and-ref concurrency group and actionlint. `ci` is still the one required check, and the `pack`
  job it needs stays here because the reusable does not run it.
- `plugin-contract` moves to `v0.4.1` (commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`). It trusts an RPC method's
  output schema the way it already trusted the input envelope, so `events_list` answers over RPC on OpenCode 2.4.1
  instead of failing with `rpc.invalid_output`; it removes the brand constant from the sign-in page, so `dist/` carries
  no product brand; and it writes `none` rather than an em dash in generated tables. Nothing this plugin declares
  changed.

## 0.0.0 (2026-12-06)

- The `v0.0.0` wave: version `0.0.0`, and the plugin's own `api` write declared as an action with a titled input schema
  and preview and commit methods. The vendor's `mcp:` writes stay methods under contract decision D12: a pass-through
  tool has no preview and commit for an action to name.
- The docs site sets code in self-hosted OpenMono 1.001 and text in self-hosted Inter 4.1, with `font: false` and the
  faces' licences and SHA-256 pins kept in `docs/fonts/`; the docs job proves the built site carries them and asks no
  font host.
- `issues` lists one repository's issues and pull requests as the contract's `table` snapshot, newest update first, with
  optional `state`, `kind` and `limit`; the `github.issues` source makes it a provider for a dashboard, with one level
  of structured data.

## 0.0.6 (2026-12-02)

- CI, docs and release call the organisation's reusable workflows, pinned to the reviewed commit: `plugin` runs the
  plugin CI with the OpenCode install smoke test, `pages` publishes the site, and `release` makes the GitHub Release.
  `ci` is still the one required check, and it needs the reusable call and the `pack` job, which the reusable does not
  run.
- The workflows gain the merge queue trigger, the workflow-and-ref concurrency group and actionlint, with the runner
  labels in `.github/actionlint.yaml`.
- The copies of the organisation's defaults go: the issue forms, the pull request template and `SECURITY.md` live once
  in `we-the-rebel-alliance/.github`.
- The contract resolves over `git+https://` in `package.json` and `package-lock.json`, so a fresh `npm ci` needs no SSH
  key, and the workflows' `insteadOf` workaround goes.
- `package.json` is private, and its description fits the standard's 120-character limit with no trailing full stop.
- The dead `docs/plugin-standard.md` and `docs/contract.md` links point at plugin-contract's `docs/reference/`.
- The README and the installation page pin the current release, `v0.0.6`.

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
- `github.notifications` snapshot source: the notifications are part of the `github.activity` events feed, so a second
  snapshot of the same inbox is redundant.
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
