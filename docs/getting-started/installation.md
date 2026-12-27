# Installation

## Requirements

- OpenCode `2.6.7` (exact).
- A GitHub account, either github.com or a GitHub Enterprise Server.
- A GitHub sign-in: GitHub device flow (an OAuth App or GitHub App client ID) or a fine-grained personal access token.

## Install a release

Install from a release tag:

```sh
opencode plugin add github:we-the-rebel-alliance/github-plugin#v0.0.0-beta.7
```

`v0.0.0-beta.7` is a beta release for OpenCode 2.6.7. A Git install does not update by itself: remove the
exact tag you installed and add the next one. Start a new OpenCode session after the install.

## Sign in

Open `/mcps` in a session and choose `github` for the `default` alias, or `github-work` or `github-personal` for the
`work` and `personal` aliases (or run `opencode mcp auth <server>`). The plugin replaces GitHub's generic OAuth method on each hosted MCP server with GitHub's
device flow and a fine-grained personal access token.

Device flow needs a `clientId` in the plugin's options; without one only a personal access token is offered. A pasted
token must look like a GitHub token (`github_pat_…` or `ghp_…`), and the plugin never echoes it. A token page the
plugin links pre-fills read-only Metadata, Contents, Issues, Pull requests, Commit statuses, Actions, Code quality, Code
scanning alerts, Dependabot alerts, Secret scanning alerts, Repository security advisories and Discussions.

A profile with `host` names a GitHub Enterprise Server. GitHub does not host an MCP server for it, so that alias has an
integration of its own with the same two sign-in methods, and `api` and the typed actions are its tools.

## Access

`access` is `all` (the default), `ask-changes` or `read-only`. A `read` method runs under every level; any other class
asks under `ask-changes` and is off under `read-only`. `api` is one `admin` method and asks on every call, a read
included, under both `all` and `ask-changes`; `read-only` turns it off. Every action commit asks under `all` and
`ask-changes` because its method is declared `effect: "ask"`, and is off under `read-only`. Pass-through MCP servers
send `X-MCP-Readonly: true` only under `read-only` access; raw MCP mutations work by class, with strict classes and the
quota-spending Actions and Copilot tools asking every time and ordinary writes following the person's rules. A direct
`api` write is refused; writes use `plan_api` then `commit_api`.

## First check

Open `/mcps`, choose `github` (or `github-<alias>`) and sign in, then ask the agent to call the plugin's `status` tool. It reports the version, the
OpenCode host, one entry per alias and one next step. `probe` confirms an alias's token with GitHub and reports the
owner as the verified immutable provider subject `github:<numeric id>`, with the current login as its label.

## Next

[Quick start](quickstart.md) reads a repository and a page of activity.
