# Accounts

Several GitHub aliases at once, held by the MCP mechanism: GitHub's hosted MCP server keeps each github.com alias's
OAuth credential, and OpenCode keys it per server. A GitHub Enterprise alias has no hosted server and keeps the same
credential on an integration of its own.

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

| Field | Type | Required |
|---|---|---|
| `host` | string | no |
| `mode` | `oauth` \| `broker` | no |
| `access` | `all` \| `ask-changes` \| `read-only` | no |
| `toolsets` | array | no |
| `repositories` | array | no |
<!-- /generated:accounts -->

## Sign in per alias

| Alias | MCP server | Sign-in |
|---|---|---|
| `default` | `github` | `/mcps`, choose `github`, or `opencode mcp auth github` |
| `work` | `github-work` | `/mcps`, choose `github-work`, or `opencode mcp auth github-work` |
| `personal` | `github-personal` | `/mcps`, choose `github-personal`, or `opencode mcp auth github-personal` |

GitHub's hosted MCP server has no dynamic client registration. The plugin replaces its generic OAuth method with
GitHub device flow (when `clientId` is set) and a fine-grained personal access token, on the server's own integration.
The MCP transport sends that credential as the Bearer token, and the plugin reads the same credential for `api`,
`events_list`, `issues`, `releases`, `runs`, `workflows`, `repos`, `notifications` and `probe`.

A GitHub App with expiring user tokens is renewed by the sign-in method's refresh hook. A rejected renewal, and a
`probe` or `api` call GitHub answers 401, marks the connection as needing sign-in: the next call is `NEEDS_SIGN_IN` and
`status` says which alias. A working `probe` or `api` call clears the mark.

## GitHub Enterprise Server

A profile with `host` names an Enterprise Server. GitHub does not host an MCP server for it, so the alias gets an
integration of its own, named the same way (`github` or `github-<alias>`), with the same two sign-in methods. The same
integration is used for an alias with a `repositories` ceiling: no pass-through MCP tools are registered for it because
the vendor tools cannot enforce a per-repository restriction. `api` (reads, with writes through `plan_api` and
`commit_api`) and the typed actions are its tools.

## Repository ceiling

The `repositories` option (top-level or per alias) is an allow-list of `owner/repo` values. Every repository-scoped
method checks it before any provider call, including every redirect hop, pagination link and upload target: `issues`,
typed actions with `owner` and `repo`, and `api` REST paths under `/repos/owner/repo`. A GraphQL document or a REST
path that is not scoped to one repository is refused while a ceiling is set, as are the whole-account activity and
notification feeds and pass-through MCP tools. A source grant's `scope.repositories` is an exact, static,
non-independent set of `owner/repo` strings; it narrows the same way and can never widen the ceiling. The combined
`owner/repo` pair is checked against that set, so separately selecting one owner and one repository never authorises
the other pair.

## Picking an account

Pass `account: "<alias>"` on a method that takes one. With two aliases and none named, the call is refused with
`ACCOUNT_REQUIRED`; an alias the plugin does not serve is `ACCOUNT_UNKNOWN`. A cursor issued for one alias is refused
for another with `CURSOR_INVALID`, and is also refused when the alias's verified numeric GitHub user id, current
login, exact host, issuer, manifest consent, host-asserted grant revision or account revision changed since it was
issued.

Every credential resolution verifies the current token with `GET /user` on the exact host, with redirects refused, and
requires both the immutable numeric user id and the current login. A connection label or cached metadata login is never
used as an identity fallback.

`probe` reports the alias's owner as `github:<numeric id>`, the verified immutable provider subject, on github.com and
on an Enterprise host alike; the current login, with its bytes and case preserved, is the label. The configured
Enterprise host is shown only in the label; it is not appended to the subject, and the cursor also binds the exact host
and issuer; the host verifies the issuer separately. `probe` confirms the token with GitHub and reads no content.
`status` resolves each alias's credential and verifies it with `GET /user` on its exact host, reporting every alias's
state, owner or redacted problem without failing on one bad alias.

## Per-alias tools

The pass-through MCP read tools are permitted per alias: `github-work_*` for `work`, `github-personal_*` for `personal`
and `"github_*"` for `default`. The derivation is the contract's `serverOf` and `toolAction`, so a rule or grant for one
alias cannot reach another alias's tool. The hosted servers send `X-MCP-Readonly: true` only when that alias's access
level is `read-only`. Raw MCP mutations keep their classes for the access rules and the per-call classifier: `all`
allows them by default, `ask-changes` asks before every mutating call, `read-only` denies every non-read call, and the
person's own OpenCode rules still apply. Use a typed action or `plan_api` then `commit_api` for reviewed changes. An
Enterprise or repository-restricted alias registers no MCP server.
