# GitHub plugin

GitHub's repositories, code, issues, pull requests, Actions and security alerts in OpenCode, through GitHub's hosted
MCP server and its REST and GraphQL API. It gives each github.com account alias its own GitHub MCP server, so an agent
can work in two GitHub accounts at once without one alias's token reaching the other's tools. It is for a person who
works in GitHub from OpenCode, and for the teams whose agents read and change their repositories.

On top of GitHub's own tools the plugin adds `api` for what they lack, an `events_list` activity source with a cursor,
an `issues` table source (and `github.pulls`) for one repository's issues and pull requests, `releases`, `runs`,
`workflows` and `repos` table sources, a `notifications` inbox source, typed plan and commit actions, `probe` and
`status`. A profile with `host` names a GitHub Enterprise Server,
which has no hosted MCP server: that alias gets an integration of its own, and `api` and the typed actions are its
tools.

## How it fits together

| From | Path or label | To |
|---|---|---|
| OpenCode agent | plugin entry | GitHub plugin |
| GitHub plugin | MCP tools | GitHub's hosted MCP server |
| GitHub plugin | `api`, `events_list`, `issues`, `releases`, `runs`, `workflows`, `repos`, `notifications`, `probe` | GitHub REST and GraphQL API |
| GitHub's hosted MCP server | GitHub account | Your GitHub account |
| GitHub REST and GraphQL API | GitHub account | Your GitHub account |

OpenCode holds every credential and owns sign-in. The plugin stores no sign-in token, writes none to disk and logs none.

## Where to start

| Goal | Page |
|---|---|
| Install the plugin and sign in | [Installation](getting-started/installation.md) |
| Read a repository and a page of activity | [Quick start](getting-started/quickstart.md) |
| Work in two GitHub accounts at once | [Two GitHub accounts](guides/two-accounts.md) |
| Set every option | [Configuration](configuration.md) |
| Read each method, source and event | [Capabilities](capabilities.md) |
| React to new issues, pull requests and commits | [Automations](automations.md) |
| When a call fails | [Troubleshooting](guides/troubleshooting.md) |
| Work on the plugin | [Architecture](development/architecture.md) |
