# Troubleshooting

Every failure carries one contract code and one next step. This page starts from the symptom.

## No GitHub tools are listed

OpenCode has not loaded the plugin or its MCP server. Open `/mcps`, choose `github` (or `github-<alias>`) and sign in,
or run `opencode mcp auth <server>`. An Enterprise or repository-restricted alias has no MCP server
and so no such tools: run `/connect`, choose `GitHub (<alias>)`, and use the plugin's own methods.
Check that the OpenCode release is `2.6.7`. [Installation](../getting-started/installation.md)
has the install step.

## `NEEDS_SIGN_IN`

The alias's credential needs attention. Open `/mcps`, choose `github` (or `github-<alias>`) and sign in, or run
`opencode mcp auth <server>`. For an Enterprise or repository-restricted alias, run `/connect` and choose `GitHub (<alias>)`. `status` names the
alias and the next step. A `probe` or an `api` call that GitHub answers 401 marks the same state; a working call clears
it.

## `ACCOUNT_REQUIRED` or `ACCOUNT_UNKNOWN`

Pass `account` as one of the aliases `status` lists. Never guess an alias: a call without one is refused when two or
more are configured. [Two GitHub accounts](two-accounts.md) lists the aliases and their tool names.

## `CURSOR_INVALID`

The cursor belongs to another alias, source or scope, or the alias's verified numeric user id, current login, host,
issuer, manifest consent, grant revision or account connection revision changed since it was issued. Read again
without the cursor, with `since` if needed.

## `CURSOR_EXPIRED`

GitHub no longer keeps the history the cursor names. Read again without the cursor, with `since` for the window you
still need. When a page carries a `gap`, render it and never invent the missing items.

## `PERMISSION_DENIED`

The person's access level, grant or `repositories` ceiling does not cover the call. Do not widen it yourself: ask the
person, or read `status`.

## `PLAN_INVALID` or a raw MCP write

A direct `api` write is refused: call `plan_api`, get the person's confirmation, then commit the `planId` it answered.
An agent tool or RPC commit whose reviewed output, input or classification no longer matches its plan is refused with
`PLAN_INVALID`. Raw MCP mutations keep their classes: `all` allows them by default, `ask-changes` asks before every
mutating call, `read-only` denies every non-read call, and the person's own OpenCode rules still apply. Use the matching
typed action or `plan_api` and `commit_api` for reviewed changes.

## An uncertain write

An `UNAVAILABLE` answer that says the write's outcome is uncertain means the request may have reached GitHub. The plugin
did not retry and will refuse to replay the plan (`PLAN_USED`). Check GitHub before making a new plan with the person.

## `RATE_LIMITED` or `UNAVAILABLE`

GitHub asked the plugin to slow down or could not be reached. Wait for the reset the next step names, then try again;
if it keeps failing, read `status`.

## `TOO_LARGE`

The answer, download or upload is larger than the plugin's limit. Narrow the request, read a smaller page, or download
the file outside OpenCode.

## Untested OpenCode version

The plugin is made for OpenCode `2.6.7`. Another version is not refused: the plugin starts and `status` reports it as
untested. Only a missing required host function refuses, with `UNAVAILABLE` naming it. `allowUntestedHost` is accepted
and has no effect.

## Wrong repository or account data

Each alias has its own token and its own MCP tools. Pass the alias explicitly, and never reuse one alias's result for
another.

## The codes

The [README](https://github.com/we-the-rebel-alliance/github-plugin#errors) lists every code and its meaning.
