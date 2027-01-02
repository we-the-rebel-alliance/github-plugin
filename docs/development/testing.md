# Testing

`npm ci --ignore-scripts` installs the development tooling only; the plugin has no runtime dependencies. `npm test`
runs every test with Node 24's own test runner.

`npm run check` is the whole gate, in the order CI runs it:

| Step | What it proves |
|---|---|
| `npm run lint` | `@biomejs/biome` finds no lint error |
| `npm run typecheck` | the sources and tests typecheck under strict settings |
| `npm run bundle` | `dist/index.js` is built from `src/index.ts` with esbuild; commit the result |
| `npm test` | the options, accounts, permissions, grants, manifest, provider, handlers, skills and fixture tests pass |
| `npm run pack` | the tarball carries the built entry, the manifest, the skills, the icons, `README.md` and `LICENSE`, and nothing else |
| `node scripts/check-brand.mjs --self-test && node scripts/check-brand.mjs` | the guard passes its planted-name and stale-allowlist cases, then reads every path and comment-stripped file |
| `plugin-kit check` | conformance T0 and T1, the doc file set, the forbidden patterns and no bundled kit |
| `plugin-kit docs --check` | every generated doc section matches the manifest |

## The test files

| File | What it proves |
|---|---|
| `test/unit/options.test.ts` | the options' defaults and the `OPTIONS_INVALID` refusals |
| `test/unit/accounts.test.ts` | one MCP server per github.com alias, the Enterprise integration, the credential states and the verified `/user` numeric id required instead of label or metadata fallbacks |
| `test/unit/broker.test.ts` | `mode: "broker"` lifecycle (unconfigured status message, `connectorToken("github")` minting, cached read without disk persistence, forced 401 and expiry renewal, revoke/remove cache invalidation, generation safety) and closed `accounts_add` profile refusal |
| `test/unit/permissions.test.ts` | allow-by-default at `all`, `ask-changes` asks mutating methods, `read-only` denies non-read routes, raw MCP mutations keep their classes while a pass-through MCP read still runs, and the per-call classifier names the quota-spending tools |
| `test/unit/repairs.test.ts` | delete-method classification on `label_write` and `projects_write`, concise `commit_api` previews, per-account `access` enforcement on vendor tools and commits, and signed-in user-id binding between preview and commit |
| `test/unit/grant.test.ts` | the production setup wires the grant verifier, `act()` previews and commits every action, and invalid, expired, replayed, wrong-manifest, wrong-action and wrong-account grants fail |
| `test/unit/manifest.test.ts` | the package name, the 147 methods, the classes, the sources and the action declarations |
| `test/unit/provider.test.ts` | the REST and GraphQL mapping, the page, cursor revisions bound to the verified numeric id, host, issuer and revision, off-scope redirects, pagination links, uploads and GraphQL refused before provider calls, uncertain write failures, the issues table, probe and the failure codes |
| `test/unit/handlers.test.ts` | every handler, the new table snapshots, the `changed`, `status` and `account` nudges, the API action's exact target, permissions, reaches, account preview, commit_api revalidation and account binding, direct api write refusal and the repositories ceiling |
| `test/unit/notifications.test.ts` | the inbox snapshot, its unread count, a dropped secret or bare date, a page that is a web address or nothing, and its answer through the consumer's check |
| `test/unit/typed-actions.test.ts` | every typed action, including branch creation, workflow dispatch, releases, pull request updates, issue close and reviewer requests: a pure preview, a commit once, path injection refused, a fork head and a colon-free base, a control character in a label, the account and action a plan belongs to, and a preview of maximum-length input through `register` inside the plan limit |
| `test/unit/v2.test.ts` | the v2 manifest, consent projection, repository scope and snapshot bounds, account and repository boundaries, generic plan/commit and named write parity, direct api write refusal, denied edits, feed continuation and late arrivals, cursor recovery, and the neutral and alternate-brand presentation fixture |
| `test/unit/read-policy.test.ts` | the installed manifest and read-policy declarations: scope descriptors, exact selections, capability-bound filters, defaults and bounds, fixed-input collisions, handler schema agreement, and local combined owner/repo enforcement |
| `test/unit/skills.test.ts` | `readSkills` and `registerSkills`: the shipped set, a folded description, the refusals, the transform, and the skills' access, source and action coverage, list_issues and check-run guidance |
| `test/unit/account-telemetry.test.ts` | a status that changes an alias writes its one account event, and a repeated status writes none |
| `test/unit/notice.test.ts` | every package the bundle inlines carries its verbatim licence in `NOTICE` |
| `test/unit/repository-style.test.ts` | the README's sections, the docs site, the workflows, every relative link and the standard's legacy words |
| `test/unit/lockfile.test.ts` | every `cross-spawn` in `package-lock.json` is 7.1.2 or later, past GHSA-ghv9-86vm-4v8m |
| `test/unit/contract-pin.test.ts` | the contract pin in `package.json` and the lockfile, the tag and commit the README and contract page name, no `ssh://` lockfile URL, and no brand in `dist/` |
| `test/conformance/fixture.test.ts` | the recorded conformance answers, replayed so a changed answer fails the test |
| `test/host/host.test.ts` | the host gate, untested-host startup and the `UNAVAILABLE` refusal when a required API is missing |
| `test/host/mcp.test.ts` | the real 2.6.7 host registers one MCP server per github.com alias, with GitHub's hosted URL |
| `test/host/rpc.test.ts` | a signed-in `events_list` page, issues table, notifications inbox and typed-action preview answer over the real 2.6.7 host RPC |
| `test/host/links.test.ts` | the packed plugin on the 2.6.7 host resolves exact, host, repository and type bound links with comment anchors for issues, pull requests, commits, notifications, reviews and comments across two accounts, a moved branch, a restart resume and a counted write replay |
| `test/host/skills.test.ts` | the real 2.6.7 host keeps skills unregistered while no account is connected |

## The conformance fixture

`fixtures/conformance.json` is the plugin's evidence to the conformance kit. The fake GitHub under `test/support/`
answers two invented accounts. Rebuild the recording with `npm run fixtures`, then redact it with
`npx plugin-kit record --account <alias>`.

## The docs site

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
.cache/docs-venv/bin/mkdocs serve
```

The virtual environment lives in `.cache`, which Git ignores and `plugin-kit check` skips.

`mkdocs build --strict` fails on a page that is not in the nav, a broken relative link or a missing file. CI runs it in
the reusable plugin CI's `plugin / docs` job, which the `ci` check needs.
