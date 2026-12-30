# Automations

An events source is read with a cursor in OpenCode automation state. The suggested cadence is a hint for the
automation, not a schedule the plugin sets.

<!-- generated:automations -->
| Source | Method | Provider floor | Suggested | Signals |
|---|---|---|---|---|
| `github.activity` | `tools.github.events_list` | none | 2 min | `bus` |
<!-- /generated:automations -->

## Reading with a cursor

Call `tools.github.events_list` with `{ "account": "work" }`, keep the `cursor` it answers in the automation's state,
and pass that cursor with the same account on the next run. A cursor never moves between accounts: one issued for
`work` is refused for `personal` with `CURSOR_INVALID`. It is also refused when the manifest consent, host-asserted
grant revision or account connection revision changed since it was issued.

The read lists an item once it is five minutes old, so the index has settled, and pins that cut for the whole read. A
plain read without a cursor starts at `since` or 24 hours ago. When GitHub's notifications retention is exceeded, the
page answers a `gap` with the time it restarts from; render the gap, never invent the missing items.

If one stream fails, the page still lists the others and `failed[]` names the failed stream
(`github:issues`, `github:pull_requests`, `github:review_requests`, `github:commits` or `github:notifications`) with its
code and `kept: true`. A failed stream does not force `more: true`, and the returned cursor keeps its position and held
second so a consumer may save the cursor and the next read retries that stream automatically.

Subscribe to `rpc.github.changed` to re-read sooner: the plugin emits it after its own accepted write (a typed commit or
`commit_api`). The event carries no content; re-read the source through `events_list`. A direct `api` write is refused,
and raw MCP mutations keep their classes: `all` allows them by default, `ask-changes` asks before every mutating call,
`read-only` denies every non-read call, and the person's OpenCode rules still apply. An alias with a `repositories`
ceiling refuses the whole-account activity feed.

## A recipe

```ts
// In OpenCode automation state, keep one cursor per alias.
const page = await tools.github.events_list({ account: "work", cursor: state.cursor })
for (const event of page.events) await apply(event)
if ((page.failed ?? []).every((entry) => entry.kept === true)) state.cursor = page.cursor
if (page.gap) state.gap = page.gap
```
