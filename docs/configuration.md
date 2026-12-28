# Configuration

The options and their defaults, generated from `capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do: all, ask-changes or read-only. |
| `mode` | `oauth` \| `broker` | `"oauth"` | How accounts authenticate: oauth (device flow or personal access token) or broker (short-lived tokens from the host connector broker). |
| `host` | string | none | Optional default GitHub Enterprise Server host such as github.example.com; leave it out for github.com. |
| `connectorTokenEndpoint` | string | none | Optional host connector-token broker URL for mode: broker accounts, used when OPENCODE_CONNECTOR_TOKEN_URL is not set. |
| `accounts` | object | none | One profile per account alias, keyed by alias. |
| `allowUntestedHost` | boolean | `false` | Accepted and has no effect. The plugin starts on other OpenCode versions, and status reports them as untested. |
| `toolsets` | array | `["context","repos","issues","pull_requests","users","actions","git","labels","code_quality","code_security","secret_protection","dependabot","security_advisories","discussions","orgs"]` | Which GitHub MCP toolsets every github.com alias's MCP server offers. |
| `lockdown` | boolean | `false` | Send GitHub's X-MCP-Lockdown header to restrict untrusted issue and pull request content. |
| `clientId` | string | none | An OAuth App or GitHub App client ID for device sign-in; without one only a fine-grained personal access token can be used. |
| `appSlug` | string | none | The GitHub App's URL name, for the install link when a sign-in reaches no installation. |
| `scopes` | array | `["repo","read:org"]` | OAuth scopes requested by device sign-in. |
| `oauth` | object | none | OAuth client options accepted for host compatibility; GitHub sign-in uses device flow or a personal access token. |
| `repositories` | array | none | Optional allow-list of repositories the account may reach, each written owner/repo. Repository-scoped methods must stay inside it; whole-account feeds and pass-through MCP tools are refused for that alias. |
<!-- /generated:configuration -->

## Examples

Two accounts, changes ask first:

```json
{ "access": "ask-changes", "accounts": { "work": {}, "personal": {} } }
```

A GitHub Enterprise alias beside github.com:

```json
{ "accounts": { "work": {}, "enterprise": { "host": "github.example.com" } } }
```

A repository ceiling with two accounts, one narrowed further:

```json
{ "repositories": ["example/work", "example/other"], "accounts": { "work": {}, "personal": { "repositories": ["ana/personal"] } } }
```

A device sign-in with fewer toolsets and untrusted-content lockdown:

```json
{ "clientId": "Iv1.0123456789abcdef", "scopes": ["repo", "read:org"], "toolsets": ["context", "repos", "issues", "pull_requests"], "lockdown": true }
```

## `access`

The plugin's ceiling. Previews (`plan_*`) are reads and run at every level, but they cannot commit under `read-only`.
`all` allows methods except `api` and every `commit_*`, which are declared `effect: "ask"` and ask for explicit
confirmation on every call; `ask-changes` asks before any method that is not a read; `read-only` denies every non-read
method, `api` and every `commit_*` included. Pass-through MCP servers are registered read-only only under `read-only`
access, and raw MCP mutations work by class: strict classes ask every time, the quota-spending Actions and Copilot
tools ask every time through the per-call classifier, ordinary writes follow the person's rules, and `read-only` denies
every non-read call. It generates one rule per method, or one per
alias for the pass-through MCP tools. A person's own rule for one tool still wins, and an agent that lacks the
generated rules is named in `status`, never patched.

## `accounts`

A map of alias to profile. An alias is a lowercase word; `default` is the alias with no name. Each alias gets its own
MCP server (or, with a `host` or `repositories` ceiling, its own local integration without pass-through MCP tools) and
its own sign-in. The profile fields are `host`, `access`, `toolsets` and `repositories`.

## `repositories`

An optional allow-list of `owner/repo` values, top-level or per alias. It is checked before every provider call on
repository-scoped routes (`issues`, typed actions with `owner` and `repo`, and REST `api` paths under
`/repos/owner/repo`), including each redirect hop, pagination link and upload. GraphQL and REST paths that cannot be
scoped to one repository are refused while it is set, as
are the whole-account activity and notification feeds. An alias with a ceiling has no pass-through MCP tools because
the vendor tools cannot enforce it. A source grant's `scope.repositories` is an exact, static, non-independent set of
`owner/repo` strings; it narrows the same way and never widens the configuration. The combined `owner/repo` pair is
checked against that set, so separately selecting one owner and one repository never authorises the other pair.
Snapshot source reads also require the source-specific authority capabilities named in
[Capabilities](capabilities.md#read-policy-and-authority); the plugin grants none itself.

## `toolsets`

The GitHub MCP toolsets every github.com alias's MCP server offers, sent as the `X-MCP-Toolsets` header. An Enterprise alias has no MCP server and no toolset header. `context` and `repos` are the
ones most work needs. The plugin's own `api` method needs no toolset.

## `lockdown`

Sends `X-MCP-Lockdown: true`. In public repositories GitHub then limits issue and pull request content to items from
people with push access. It is a content filter, not a security boundary, and it does not change any rule.

## `clientId`, `appSlug`, `scopes`

`clientId` enables GitHub device flow on an OAuth App or GitHub App; without it only a fine-grained personal access
token is offered. `appSlug` names the GitHub App's install page in a next step. `scopes` are the OAuth scopes device
sign-in requests; a pasted token carries the scopes it was created with. No client secret is used or stored.

## `allowUntestedHost`

The plugin is made for OpenCode `2.6.7`. Another version is not refused: the plugin starts and `status` reports it as
untested. Only a missing required host function refuses, with `UNAVAILABLE` naming it. `allowUntestedHost` is accepted
and has no effect. **Leave it false**.
