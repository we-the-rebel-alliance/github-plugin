import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { McpListOutput } from "@opencode/client"
import { OpenCode } from "@opencode/sdk"
import { createFakeGitHub, WORK_ACCESS } from "../support/github-fake.ts"

const root = fileURLToPath(new URL("../../", import.meta.url))
// The real host loads the built plugin, the way `opencode plugin add` installs it.
const built = (await import(pathToFileURL(join(root, "dist", "index.js")).href)).default

/**
 * The RPC door on the real OpenCode 2.6.4 host, with a signed-in account and the deterministic fake GitHub.
 *
 * A read's answer is encoded against its declared output schema, and `events_list` declares `PAGE_SCHEMA`, whose
 * `pattern` keywords the host disables unless the schema carries the contract's Standard Schema marker. Contract
 * `v0.4.3` attaches that marker to every RPC output schema, so the page is accepted here; before it, the same call
 * failed with `rpc.invalid_output` at `schema.properties.source.pattern`.
 */
async function hostWithFakeGitHub() {
  const fake = createFakeGitHub()
  const originalFetch = globalThis.fetch
  globalThis.fetch = ((url: string | URL, init?: RequestInit) => fake.fetch(String(url), init ?? {})) as typeof fetch
  const home = await mkdtemp(join(tmpdir(), "github-rpc-"))
  process.env["HOME"] = home
  for (const key of ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"]) process.env[key] = join(home, key.toLowerCase())
  const project = join(home, "project")
  const config = join(home, "config")
  await mkdir(project)
  await mkdir(config)
  try {
    const host = await OpenCode.create({
      plugins: [built],
      config: { content: "{}", directory: config, project: false },
      app: { name: "opencode", version: "2.6.4" },
      models: { fetch: false },
      fs: { filewatcher: false },
      log: { level: "error", emit: () => undefined },
    })
    return {
      host,
      project,
      async close() {
        await host.close()
        globalThis.fetch = originalFetch
        await rm(home, { recursive: true, force: true })
      },
    }
  } catch (error) {
    globalThis.fetch = originalFetch
    await rm(home, { recursive: true, force: true })
    throw error
  }
}

/** Activate the plugin, wait for its one MCP server, and sign its integration in with the fake's work token. */
async function signedIn(host: Awaited<ReturnType<typeof hostWithFakeGitHub>>["host"], project: string): Promise<{ sessionID: string; server: string }> {
  const session = await host.sessions.create({ location: { directory: project }, agent: "build" })
  await host.sessions.prompt({ sessionID: session.id, text: "activate the github plugin", delivery: "queue" }).catch(() => undefined)
  const deadline = Date.now() + 30_000
  let servers: McpListOutput["data"] = []
  for (;;) {
    servers = (await host.mcp.list({ location: { directory: project } })).data
    if (servers.length > 0 && servers.every((server) => server.integrationID !== undefined)) break
    if (Date.now() > deadline) throw new Error(`the host registered no github MCP server; it listed ${servers.map((server) => server.name).join(", ") || "nothing"}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const server = servers[0]!
  await host.credential.create({
    integrationID: server.integrationID!,
    value: { type: "oauth", methodID: "github-token", refresh: "", access: WORK_ACCESS, expires: 0, metadata: { tokenType: "Bearer", login: "ana-work" } },
    activate: true,
  })
  return { sessionID: session.id, server: server.name }
}

test("the real 2.5.1 host answers a signed-in events_list page over RPC", async () => {
  const world = await hostWithFakeGitHub()
  try {
    const { sessionID } = await signedIn(world.host, world.project)
    const answer = await world.host.rpc.call({
      rpcID: "github",
      method: "events_list",
      input: { sessionID, input: { source: "github", since: "2026-11-01T00:00:00.000Z" } },
      location: { directory: world.project },
    })
    const page = answer.output as { source: string; account: string; events: readonly unknown[]; trust: string }
    assert.equal(page.source, "github")
    assert.equal(page.account, "default")
    assert.equal(page.trust, "untrusted")
    assert.ok(page.events.length > 0, "the page lists the account's activity")
  } finally {
    await world.close()
  }
})

test("the real 2.5.1 host answers the issues table over RPC", async () => {
  const world = await hostWithFakeGitHub()
  try {
    const { sessionID } = await signedIn(world.host, world.project)
    const answer = await world.host.rpc.call({
      rpcID: "github",
      method: "issues",
      input: { sessionID, input: { source: "github", owner: "example", repo: "work", state: "all", kind: "both", limit: 50 } },
      location: { directory: world.project },
    })
    const snapshot = answer.output as { account: string; data: { rows: readonly unknown[] }; trust: string }
    assert.equal(snapshot.account, "default")
    assert.equal(snapshot.trust, "untrusted")
    assert.ok(snapshot.data.rows.length > 0, "the table carries the repository's issues and pull requests")
  } finally {
    await world.close()
  }
})

test("the real 2.5.1 host answers the notifications inbox over RPC", async () => {
  const world = await hostWithFakeGitHub()
  try {
    const { sessionID } = await signedIn(world.host, world.project)
    const answer = await world.host.rpc.call({
      rpcID: "github",
      method: "notifications",
      input: { sessionID, input: { source: "github", limit: 20 } },
      location: { directory: world.project },
    })
    const snapshot = answer.output as { account: string; data: { items: readonly { id: string; important?: boolean }[] }; trust: string }
    assert.equal(snapshot.account, "default")
    assert.equal(snapshot.trust, "untrusted")
    assert.deepEqual(snapshot.data.items.map((item) => item.id), ["101", "102"])
    assert.equal(snapshot.data.items[0]?.important, true)
  } finally {
    await world.close()
  }
})

test("the real 2.5.1 host answers a typed action's preview over RPC", async () => {
  const world = await hostWithFakeGitHub()
  try {
    const { sessionID } = await signedIn(world.host, world.project)
    const preview = await world.host.rpc.call({
      rpcID: "github",
      method: "plan_comment",
      input: { sessionID, input: { owner: "example", repo: "work", number: 7, body: "The runbook is linked from the issue." } },
      location: { directory: world.project },
    })
    const plan = preview.output as { planId: string; method: string; changes: readonly string[]; output: { call: { path: string } } }
    assert.equal(plan.method, "commit_comment")
    assert.ok(plan.planId.length > 0)
    assert.ok(plan.changes.length > 0)
    // The preview names the one request the commit sends, and it wrote nothing.
    assert.equal(plan.output.call.path, "/repos/example/work/issues/7/comments")
  } finally {
    await world.close()
  }
})
