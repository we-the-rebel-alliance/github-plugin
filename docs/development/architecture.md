# Architecture

The plugin is one `Plugin.define` entry, one `register` call, and one provider directory that names GitHub.

## Layers

| Layer | File | Does |
|---|---|---|
| Entry | `src/index.ts` | `Plugin.define`, `assertHost`, the options, the account wiring, one `register` call, cleanup |
| Manifest | `src/manifest.ts` | reads `package.json` `capabilities`, checks it with the contract's manifest module |
| Accounts | `src/accounts.ts` | the `mcp` mechanism per alias, the Enterprise integration, the sign-in methods, credential resolution, status states |
| Actions | `src/actions.ts` | the `github.api` action: `plan_api` previews a write, `commit_api` commits the plan, and the action output is the API answer |
| Grants | `src/grant.ts` | the host's published Ed25519 action key, and the durable `grant:jti:` single-use ledger over OpenCode storage |
| Skills | `src/skills.ts` | reads every `skills/<name>/SKILL.md`, parses its YAML frontmatter (including `>` and `\|` block scalars), checks it and registers it through `ctx.skill.transform` |
| Handlers | `src/handlers/` | one file per method: `status`, `probe`, `events_list`, `issues`, `api`; the action methods come from `src/actions.ts` |
| Provider | `src/provider/` | GitHub's REST and GraphQL client, the activity feed algorithm, the issues table, device flow, endpoints |

`register` wires doors 1 to 3: one agent tool per plugin method (`status`, `probe`, `events_list`, `issues`, `api`,
`plan_api`, `commit_api`) in the `github` namespace, the same tools in Code Mode, one RPC id `github`, the bus events,
and the access rules from `capabilities.methods` and `options.access`. The 98 pass-through `mcp:<tool>` methods are the vendor MCP server's own
tools; the plugin classifies them for the access rules and does not register or proxy them. No handler touches
`ctx.tool`, `ctx.rpc` or `ctx.permission` itself.

## Accounts

`registerAccounts` from the contract registers one GitHub MCP server per github.com alias. The plugin then attaches its
sign-in methods to each server integration: the host creates the integration after setup, so the plugin polls for it
during a short startup window, subscribes to `integration.updated` and re-applies the methods whenever the host
re-creates its generic OAuth method. An Enterprise alias has no server; its integration is created directly under the
same name.

The account record resolves the alias's credential from the integration's active connection. Status reads the same
record, so a call and status can never disagree about which alias is signed in. Nothing is cached: the credential is
resolved on each call and OpenCode renews it.

## Skills

`setup` calls `readSkills()`, which reads every `skills/<name>/SKILL.md`, parses its frontmatter as YAML and checks
that `name` is the folder, the description is non-empty (a bare `>`, `|`, `>-` or `|-` is refused) and the body is
non-empty; `registerSkills(context, skills)` then adds them to the host with `ctx.skill.transform`. YAML is what makes a
block-scalar description register its folded or literal text instead of the marker. `register` does not own skills, so
without this they would ship in the package and never reach an agent. A malformed skill throws
`SCHEMA_VIOLATION` and fails setup, before any tool registers.

## The provider

`src/provider/api.ts` sends one REST or GraphQL call. It refuses a path it would not send as written, follows a read's
redirects only within the API, never follows a change's redirect, and follows a download's storage redirects without
the Authorization header. Results over 100,000 bytes are cut to whole items with `truncated: true`; a download streams
to a temporary file beside its target and publishes it atomically.

`src/provider/events.ts` merges GitHub's three searches (issues, pull requests, commits) and the notifications inbox.
Each stream has its own position in the cursor; a read pins a cut, lists the oldest item first, and answers a gap once
when GitHub's retention or a result over the read's byte limit loses history. If one stream fails, the page still lists
the others and puts the failed stream in `failed[]` (`github:issues`, `github:pull_requests`, `github:commits` or
`github:notifications`, with the error code), leaving that stream's cursor position where it was.

`src/provider/issues.ts` sends one GraphQL read that selects only the issue and pull request fields a dashboard shows.
It maps both connections to the contract's `table` output, newest update first, and refuses an answer over the inline
limit rather than cutting it.

`src/provider/device-flow.ts` implements RFC 8628 device flow, the GitHub App token refresh, the token identity check
and the installation count. No client secret is used.

## Actions and grants

`github.api` is the plugin's own write. `plan_api` checks that the call changes GitHub and writes nothing; the register
mints a plan id and keeps the full plan. `commit_api` takes exactly `{ planId }` and runs the call under the plan. An
app previews the action and asks the person; it then commits with the plan id and a host-signed action grant, which
`register` verifies before the handler runs. The action's declared output accepts both the preview's `{ action, input }`
and the API answer, so `act()` can check each phase against the same declaration.

`src/grant.ts` reads the host's Ed25519 public key from `metal.action-key`, or `opencode.action-key`, and records each
grant's `jti` in OpenCode storage under `grant:jti:`. A host with no usable key, or no storage, gets no verifier: a
commit without a permission ask is refused. A store that throws refuses the grant; nothing is allowed by a grant the
host did not sign.

## What is stored

Nothing by the plugin except the grant receipts: OpenCode holds the credentials, the cursors live with the consumer (an
automation's state), and the plugin keeps only the sign-in attach bookkeeping it needs during one process. A restart
re-attaches the methods and resolves the same credentials. The `grant:jti:` entries are the one durable record, so a
grant cannot commit twice.

## OpenCode APIs used

`@opencode/plugin` 2.4.5 only: `ctx.app.version`, `ctx.options`, `ctx.location.directory`, `ctx.storage` (`get`, `set`),
`ctx.integration` (`transform`, `get`, `connection.active`, `connection.resolve`, `connection.status`), `ctx.mcp.list`,
`ctx.event.subscribe`, `ctx.skill.transform`, and the domains `register` uses for the doors and the access rules.
