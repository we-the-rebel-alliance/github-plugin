# Architecture

The plugin is one `Plugin.define` entry, one `register` call, and one provider directory that names GitHub.

## Layers

| Layer | File | Does |
|---|---|---|
| Entry | `src/index.ts` | `Plugin.define`, `assertHost`, the options, the account wiring, one `register` call, cleanup |
| Manifest | `src/manifest.ts` | reads `package.json` `capabilities`, checks it with the contract's manifest module |
| Accounts | `src/accounts.ts` | the `mcp` mechanism per alias, the Enterprise integration, the sign-in methods, credential resolution, status states |
| Actions | `src/actions.ts` | every action's plan and commit: `github.api`'s API answer, `github.revoke`'s local forget, and the typed actions built from `src/typed-actions.ts` |
| Typed actions | `src/typed-actions.ts` | one input schema, one checked call and the words a person reads for each of the sixteen typed actions; a builder does no I/O |
| Grants | `src/grant.ts` | the host's published Ed25519 action key, and the durable `grant:jti:` single-use ledger over OpenCode storage |
| Skills | `src/skills.ts` | reads every `skills/<name>/SKILL.md`, parses its YAML frontmatter (including `>` and `\|` block scalars), checks it and registers it through `ctx.skill.transform` |
| Handlers | `src/handlers/` | one file per method: `status`, `probe`, `events_list`, `issues`, `releases`, `runs`, `workflows`, `repos`, `notifications`, `api`; the action methods come from `src/actions.ts` |
| Repository restrictions | `src/repositories.ts` | the shared `owner/repo` grammar and the configured/source-scope ceiling checks |
| Provider | `src/provider/` | GitHub's REST and GraphQL client, the activity feed algorithm, the issues and table snapshots, the notifications inbox, device flow, endpoints |

`register` wires doors 1 to 3: one agent tool per plugin method (`status`, `probe`, `events_list`, `issues`, `releases`,
`runs`, `workflows`, `repos`, `notifications`, `api`, and each action's `plan_*` and `commit_*`) in the `github` namespace,
the same tools in Code Mode,
one RPC id `github`, the bus events, and the access rules from `capabilities.methods` and `options.access`. The 98
pass-through `mcp:<tool>` methods are the vendor MCP server's own
tools; the plugin classifies them for the access rules and does not register or proxy them. No handler touches
`ctx.tool`, `ctx.rpc` or `ctx.permission` itself.

## Accounts

`registerAccounts` from the contract registers one GitHub MCP server per github.com alias. The plugin then attaches its
sign-in methods to each server integration: the host creates the integration after setup, so the plugin polls for it
during a short startup window, subscribes to `integration.updated` and re-applies the methods whenever the host
re-creates its generic OAuth method. An Enterprise alias has no server; its integration is created directly under the
same name.

The account record resolves the alias's credential from the integration's active connection and verifies the current
token with `GET /user` on the exact host, with redirects refused, requiring the immutable numeric user id and current
login; connection labels and metadata logins are never identity fallbacks. Status resolves each alias through the same
read, so a call and status can never disagree about which alias is signed in. Nothing is cached: the credential is
resolved on each call and OpenCode renews it. A non-secret account revision (connection/credential identity, method, numeric id, current
login, exact host and issuer) is carried on the credential for cursor fencing. Hosted MCP servers send
`X-MCP-Readonly: true` only when that alias's access level is `read-only`; an Enterprise alias or an alias with a
`repositories` ceiling gets its own local integration and no MCP server.

## Skills

`setup` calls `readSkills()`, which reads every `skills/<name>/SKILL.md`, parses its frontmatter as YAML and checks
that `name` is the folder, the description is non-empty (a bare `>`, `|`, `>-`, `|-`, `>+` or `|+` is refused) and the
body is non-empty; `registerSkills(context, skills)` then adds them to the host with `ctx.skill.transform`. YAML is what makes a
block-scalar description register its folded or literal text instead of the marker. `register` does not own skills, so
without this they would ship in the package and never reach an agent. A malformed skill throws
`SCHEMA_VIOLATION` and fails setup, before any tool registers.

## The provider

`src/provider/api.ts` sends one REST or GraphQL call. It refuses a path it would not send as written, follows a read's
redirects only within the API, never follows a change's redirect, and follows a download's storage redirects without
the Authorization header. A repository ceiling is enforced before every provider request, including redirect hops,
pagination links, uploads and storage redirects. Results over 100,000 bytes are cut to whole items with
`truncated: true`; a download streams to a temporary file beside its target and publishes it atomically.

`src/provider/events.ts` merges GitHub's three searches (issues, pull requests, commits) and the notifications inbox.
Each stream has its own position in the cursor; a read pins a cut, lists the oldest item first, and answers a gap once
when GitHub's retention or a result over the read's byte limit loses history. If one stream fails, the page still lists
the others and puts the failed stream in `failed[]` (`github:issues`, `github:pull_requests`,
`github:review_requests`, `github:commits` or `github:notifications`, with the error code and `kept: true`), leaving
that stream's cursor position and any held second where they were without forcing `more: true`. The cursor is bound to
the plugin, source, alias, verified numeric user id, exact login, exact host, issuer and owner, and to short digests of
the manifest consent, host-asserted grant revision and account revision. Owner ids use the verified immutable provider
subject `github:<numeric id>`; the current login is the label and a host is label-only, never appended as `login@host`.
Email observations also keep their original case.

`src/provider/issues.ts` sends one GraphQL read that selects only the issue and pull request fields a dashboard shows.
It maps both connections to the contract's `table` output, newest update first, and refuses an answer over the inline
limit rather than cutting it. `src/provider/tables.ts` reads releases, Actions workflow runs, Actions workflow
definitions and the signed-in user's repositories through REST and maps each list to the same `table` output.

`src/provider/device-flow.ts` implements RFC 8628 device flow, the GitHub App token refresh, the token identity check
and the installation count. No client secret is used.

## Actions and grants

`api` reads only; a direct write is refused with `PLAN_INVALID` before any provider call. `github.api` sends any
reviewed REST or GraphQL write, and it is the one action whose input is a path. `plan_api` checks that the call changes
GitHub, checks any repository ceiling and writes nothing, previewing the exact target, account, allowed repositories,
permissions and reaches; the register mints a plan id and keeps the full plan. `commit_api` takes exactly `{ planId }`,
revalidates the commit method, account, the reviewed output, the checked input and the write classification, and only
then dispatches under the plan. An app previews the action and asks the person; it then
commits with the plan id and a host-signed action grant, which `register` verifies before the handler runs. The action's
declared output is an `anyOf` of the preview shape and the API answer shape, so `act()` can check each phase against
the same declaration. Pass-through `mcp:` methods keep their classes and the per-call classifier; under `all` every
method the manifest does not deny is allowed by default, under `ask-changes` every mutating method asks, and under
`read-only` every mutating method is denied.

The other sixteen actions are typed. `src/typed-actions.ts` holds, for each one, its input schema as JSON Schema 2020-12
and one builder that checks the input and answers the one REST call or GraphQL mutation it sends, with the sentences a person reads. A
builder does no I/O, so a preview cannot write (for `github.pr-automerge`, the pull request node id is resolved at commit time). Every path segment is checked against the characters GitHub sends as
themselves and then encoded, and a branch name refuses a leading hyphen and an empty or `..` segment, so nothing a caller
supplies becomes another path. A pull request's `head` may carry one `owner:` prefix for another fork; its `base` may not
carry a colon, so a base branch never names a fork. A label refuses a newline or another control character. Every sentence
a person reads is cut to the register's 500-character limit, while the checked input keeps a whole label list. A body or
a commit message is at most 18,000 characters, and at most 19,000 bytes of JSON, so the plan, which carries the text
twice, stays inside the register's 65,536-byte plan limit. A typed commit does not send the plan's own path: it rebuilds
the call from the plan's checked `input`,
so a plan that a caller tampered with still reaches only the resource its fields name. A typed action answers the result
`{ ok, status, data?, truncated, nextStep?, url? }` marked `trust: "untrusted"`, and a change emits `changed` for each
source the action names in `appliesTo`.

`src/grant.ts` reads the host's Ed25519 public key from `metal.action-key`, or `opencode.action-key`, and records each
grant's `jti` in OpenCode storage under `grant:jti:`. A host with no usable key, or no storage, gets no verifier: a
call that supplies a grant is refused with `GRANT_INVALID`. A store that throws refuses the grant; nothing is allowed
by a grant the host did not sign. A network failure during a write is reported as an uncertain `UNAVAILABLE` outcome, is never retried
automatically, and leaves the plan consumed so a replay is `PLAN_USED`; the plugin makes no exactly-once claim.

## Contract modules

The plugin ships `capabilities.version: 2` and consumes `@we-the-rebel-alliance/plugin-contract` `v0.8.3`, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`:

- **Manifest and schemas** validate `capabilities` with `checkManifest`; presentation title, summary, icons and source
  service labels stay outside the consent projection, and every other declaration field stays inside it.
- **Source binding and scope** declare `repositories` on `github.issues`, `github.pulls`, `github.releases`,
  `github.runs` and `github.workflows` and bind every snapshot param to `github.<source>.<param>` authority capabilities,
  including filters, defaults and page bounds. The handler checks each combined `owner/repo` pair against the exact
  selected set before any provider call, refusing pair substitution and cross products. `github.notifications` and
  `github.repos` bind `limit` to `"github.notifications.limit"` and `"github.repos.limit"` and accept whole-source consent
  only. The plugin never invents a local grant or treats caller JSON as proof of an account, grant
  or identity, and relies on the host session fence, grant revision and credential bound to the account.
- **Actions and plans** use the contract's single-use 15-minute plan store and host-signed grant verifier. The plugin
  requires plans for direct `api` writes, keeps raw MCP mutations on their class rules and per-call classifier, rebuilds
  and revalidates commit input and classification, and reports ambiguous commit failures as uncertain with no automatic
  retry. A completed plan replays its first result once; a failed uncertain plan is
  `PLAN_USED`.
- **Host checks** target OpenCode `2.6.7` and keep `tested` empty until a release build passes verification. Another
  version still starts and `status` reports it as untested; only a missing required host function refuses, naming it.

## What is stored

OpenCode holds the credentials and the cursors live with the consumer (an automation's state). `register` keeps each
action preview and its result locally in `opencode/plugin-data/github/execution.sqlite` (no sign-in token; see
[Security](../security.md)), and the plugin stores single-use `grant:jti:` receipts in OpenCode's storage so a grant
cannot commit twice. Sign-in attach bookkeeping lasts only for one process.

## OpenCode APIs used

`@opencode/plugin` 2.6.7 only: `ctx.app.version`, `ctx.options`, `ctx.location.directory`, `ctx.storage` (`get`, `set`),
`ctx.integration` (`transform`, `get`, `connection.active`, `connection.resolve`, `"connection.status"`), `ctx.mcp.list`,
`ctx.event.subscribe`, `ctx.skill.transform`, and the domains `register` uses for the doors and the access rules.
