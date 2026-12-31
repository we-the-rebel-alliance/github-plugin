// Returned links identify the exact object and revision through the packed plugin on the stock 2.6.7 host. Two
// repositories share issue and pull request numbers, a branch tip moves, a private item belongs to one account, and
// notifications span more than one page. Everything is synthetic; no provider account or network is touched.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { fileURLToPath } from "node:url"
import type { McpListOutput } from "@opencode/client"
import { OpenCode } from "@opencode/sdk"
import {
  createLinkFixture,
  LINK_ANCHOR,
  LINK_PERSONAL_ACCESS,
  LINK_PERSONAL_LOGIN,
  LINK_SHA_AFTER,
  LINK_SHA_BEFORE,
  LINK_SHA_OTHER,
  LINK_WORK_ACCESS,
  LINK_WORK_LOGIN,
  linkNotificationUpdatedAt,
  type LinkFixture,
} from "../support/link-fixture.ts"

const root = fileURLToPath(new URL("../../", import.meta.url))
const SINCE = new Date(LINK_ANCHOR - 30 * 24 * 60 * 60 * 1000).toISOString()
let packRoot: string | undefined
let packageRoot: string | undefined

/** Pack the repository once and unpack it, so the host loads the package entry a consumer receives. */
before(async () => {
  packRoot = await mkdtemp(join(tmpdir(), "github-links-pack-"))
  const output = execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", packRoot], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  })
  const packed = JSON.parse(output)[0] as { filename?: unknown }
  if (typeof packed.filename !== "string") throw new Error("npm pack named no tarball")
  const extract = join(packRoot, "unpacked")
  await mkdir(extract)
  execFileSync("tar", ["-xzf", join(packRoot, packed.filename), "-C", extract], { stdio: ["ignore", "pipe", "pipe"] })
  packageRoot = join(extract, "package")
  // The host supplies @opencode/* at run time; the packed tarball does not carry them.
  await mkdir(join(packageRoot, "node_modules"))
  await symlink(join(root, "node_modules", "@opencode"), join(packageRoot, "node_modules", "@opencode"), "dir")
})

after(async () => {
  if (packRoot !== undefined) await rm(packRoot, { recursive: true, force: true })
})

interface Event {
  readonly source: string
  readonly account: string
  readonly kind: string
  readonly external_id: string
  readonly url?: string | null
  readonly ids?: Readonly<Record<string, unknown>>
}

interface ExpectedObject {
  readonly kind: "issue" | "pull_request" | "commit" | "discussion" | "review" | "comment" | "repository"
  readonly owner: string
  readonly repo: string
  readonly number?: number
  readonly sha?: string
  readonly reviewId?: number
  readonly commentId?: number
  readonly url: string
}

function expectedObjects(): ExpectedObject[] {
  const objects: ExpectedObject[] = [
    { kind: "issue", owner: "example", repo: "work", number: 7, url: "https://github.com/example/work/issues/7" },
    { kind: "issue", owner: "example", repo: "other", number: 7, url: "https://github.com/example/other/issues/7" },
    { kind: "issue", owner: "example", repo: "private", number: 44, url: "https://github.com/example/private/issues/44" },
    { kind: "issue", owner: "ana", repo: "personal", number: 7, url: "https://github.com/ana/personal/issues/7" },
    { kind: "pull_request", owner: "example", repo: "work", number: 8, url: "https://github.com/example/work/pull/8" },
    { kind: "pull_request", owner: "example", repo: "other", number: 8, url: "https://github.com/example/other/pull/8" },
    { kind: "pull_request", owner: "example", repo: "private", number: 8, url: "https://github.com/example/private/pull/8" },
    { kind: "commit", owner: "example", repo: "work", sha: LINK_SHA_BEFORE, url: `https://github.com/example/work/commit/${LINK_SHA_BEFORE}` },
    { kind: "commit", owner: "example", repo: "work", sha: LINK_SHA_AFTER, url: `https://github.com/example/work/commit/${LINK_SHA_AFTER}` },
    { kind: "commit", owner: "example", repo: "other", sha: LINK_SHA_OTHER, url: `https://github.com/example/other/commit/${LINK_SHA_OTHER}` },
    { kind: "discussion", owner: "example", repo: "work", number: 5, url: "https://github.com/example/work/discussions/5" },
    ...Array.from({ length: 54 }, (_, index): ExpectedObject => ({
      kind: "discussion",
      owner: "example",
      repo: "work",
      number: 100 + index,
      url: `https://github.com/example/work/discussions/${100 + index}`,
    })),
    {
      kind: "review",
      owner: "example",
      repo: "work",
      number: 8,
      reviewId: 6001,
      url: "https://github.com/example/work/pull/8#pullrequestreview-6001",
    },
    {
      kind: "review",
      owner: "example",
      repo: "other",
      number: 8,
      reviewId: 6002,
      url: "https://github.com/example/other/pull/8#pullrequestreview-6002",
    },
    {
      kind: "comment",
      owner: "example",
      repo: "work",
      number: 7,
      commentId: 5001,
      url: "https://github.com/example/work/issues/7#issuecomment-5001",
    },
    {
      kind: "comment",
      owner: "example",
      repo: "work",
      number: 7,
      commentId: 7101,
      url: "https://github.com/example/work/issues/7#issuecomment-7101",
    },
    {
      kind: "comment",
      owner: "example",
      repo: "other",
      number: 8,
      commentId: 8202,
      url: "https://github.com/example/other/pull/8#discussion_r8202",
    },
    {
      kind: "comment",
      owner: "example",
      repo: "work",
      sha: LINK_SHA_BEFORE,
      commentId: 9303,
      url: `https://github.com/example/work/commit/${LINK_SHA_BEFORE}#commitcomment-9303`,
    },
    { kind: "repository", owner: "example", repo: "work", url: "https://github.com/example/work" },
  ]
  return objects
}

const INVENTORY = expectedObjects()

function withoutUrl(object: ExpectedObject): Omit<ExpectedObject, "url"> {
  const { url: _url, ...identity } = object
  return identity
}

/** Resolve a returned link against the independent inventory and the fixture's current branch tips. */
function resolveLink(link: string | null | undefined, fixture: LinkFixture): ExpectedObject | undefined {
  if (typeof link !== "string") return undefined
  const url = new URL(link)
  if (url.origin !== "https://github.com") return undefined
  const parts = url.pathname
    .split("/")
    .filter((part) => part !== "")
    .map((part) => decodeURIComponent(part))
  if (parts.length === 2) {
    const [owner, repo] = parts
    return INVENTORY.find((item) => item.kind === "repository" && item.owner === owner && item.repo === repo)
  }
  if (parts.length < 4) return undefined
  const [owner, repo, type, raw] = parts
  if (owner === undefined || repo === undefined || type === undefined || raw === undefined) return undefined
  const anchor = url.hash.replace(/^#/, "")
  if (type === "issues" || type === "pull") {
    if (parts.length !== 4) return undefined
    const number = Number.parseInt(raw, 10)
    if (!/^[0-9]{1,12}$/.test(raw)) return undefined
    const commentMatch = /^(?:issuecomment-|discussion_r|commitcomment-)([0-9]{1,20})$/.exec(anchor)
    if (commentMatch !== null) {
      const commentId = Number.parseInt(commentMatch[1]!, 10)
      return INVENTORY.find((item) => item.kind === "comment" && item.owner === owner && item.repo === repo && item.number === number && item.commentId === commentId)
    }
    if (anchor.startsWith("pullrequestreview-")) {
      const reviewId = Number.parseInt(anchor.slice("pullrequestreview-".length), 10)
      return INVENTORY.find((item) => item.kind === "review" && item.owner === owner && item.repo === repo && item.number === number && item.reviewId === reviewId)
    }
    if (anchor !== "") return undefined
    const kind = type === "issues" ? "issue" : "pull_request"
    return INVENTORY.find((item) => item.kind === kind && item.owner === owner && item.repo === repo && item.number === number)
  }
  if (type === "commit" && parts.length === 4) {
    const sha = /^[0-9a-f]{7,64}$/.test(raw) ? raw : fixture.branchTip(owner, repo, raw)
    if (sha === undefined) return undefined
    const commentMatch = /^commitcomment-([0-9]{1,20})$/.exec(anchor)
    if (commentMatch !== null) {
      const commentId = Number.parseInt(commentMatch[1]!, 10)
      return INVENTORY.find((item) => item.kind === "comment" && item.owner === owner && item.repo === repo && item.sha === sha && item.commentId === commentId)
    }
    if (anchor !== "") return undefined
    return INVENTORY.find((item) => item.kind === "commit" && item.owner === owner && item.repo === repo && item.sha === sha)
  }
  if (type === "discussions" && parts.length === 4) {
    const number = Number.parseInt(raw, 10)
    if (!/^[0-9]{1,12}$/.test(raw)) return undefined
    return INVENTORY.find((item) => item.kind === "discussion" && item.owner === owner && item.repo === repo && item.number === number)
  }
  return undefined
}

function expectLink(link: string | null | undefined, fixture: LinkFixture, expected: ExpectedObject): void {
  assert.equal(link, expected.url, `link ${String(link)} names the exact ${expected.kind}`)
  const resolved = resolveLink(link, fixture)
  assert.ok(resolved !== undefined, `link ${String(link)} resolves in the independent inventory`)
  assert.deepEqual(withoutUrl(resolved), withoutUrl(expected), `link ${String(link)} resolves to the expected object`)
}

function expectedNotification(id: string): ExpectedObject | undefined {
  if (id === "9001") return INVENTORY.find((item) => item.kind === "comment" && item.owner === "example" && item.repo === "work" && item.commentId === 7101)
  if (id === "9002") return INVENTORY.find((item) => item.kind === "comment" && item.owner === "example" && item.repo === "other" && item.commentId === 8202)
  if (id === "9003") return INVENTORY.find((item) => item.kind === "comment" && item.owner === "example" && item.repo === "work" && item.commentId === 9303)
  if (id === "9004") return INVENTORY.find((item) => item.kind === "discussion" && item.owner === "example" && item.repo === "work" && item.number === 5)
  if (id === "9059" || id === "9060" || id === "9061") return INVENTORY.find((item) => item.kind === "repository" && item.owner === "example" && item.repo === "work")
  if (id === "8001") return INVENTORY.find((item) => item.kind === "comment" && item.owner === "ana" && item.repo === "personal" && item.commentId === 8101)
  const generated = Number.parseInt(id, 10) - 9005
  if (Number.isInteger(generated) && generated >= 0 && generated < 54) {
    return INVENTORY.find((item) => item.kind === "discussion" && item.owner === "example" && item.repo === "work" && item.number === 100 + generated)
  }
  return undefined
}

function notificationIdOf(event: Event): string | undefined {
  return /^notification:([^@]+)@/.exec(event.external_id)?.[1]
}

interface HostWorld {
  readonly host: Awaited<ReturnType<typeof OpenCode.create>>
  readonly fixture: LinkFixture
  readonly home: string
  readonly project: string
  readonly errors: readonly string[]
  readonly cleanup: () => Promise<void>
}

async function openHost(fixture: LinkFixture, existing?: { home: string; project: string }): Promise<HostWorld> {
  if (packageRoot === undefined) throw new Error("the packed plugin was not unpacked")
  const home = existing?.home ?? (await mkdtemp(join(tmpdir(), "github-links-host-")))
  process.env["HOME"] = home
  for (const key of ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"]) process.env[key] = join(home, key.toLowerCase())
  const project = join(home, "project")
  const config = join(home, "config")
  if (existing === undefined) {
    await mkdir(project)
    await mkdir(config)
  }
  const content = JSON.stringify({
    plugins: [{ package: packageRoot, options: { accounts: { work: {}, personal: {} } } }],
  })
  const errors: string[] = []
  const host = await OpenCode.create({
    plugins: [],
    config: { content, directory: config, project: false },
    app: { name: "opencode", version: "2.6.7" },
    models: { fetch: false },
    fs: { filewatcher: false },
    log: {
      level: "error",
      emit: (event: unknown) => {
        errors.push(JSON.stringify(event))
      },
    },
  })
  return {
    host,
    fixture,
    home,
    project,
    errors,
    cleanup: async () => {
      await host.close().catch(() => undefined)
      if (existing === undefined) await rm(home, { recursive: true, force: true })
    },
  }
}

async function serversOf(world: HostWorld): Promise<McpListOutput["data"]> {
  const host = world.host
  const project = world.project
  const session = await host.sessions.create({ location: { directory: project }, agent: "build" })
  await host.sessions.prompt({ sessionID: session.id, text: "activate the github plugin", delivery: "queue" }).catch(() => undefined)
  const deadline = Date.now() + 30_000
  for (;;) {
    const servers: McpListOutput["data"] = (await host.mcp.list({ location: { directory: project } })).data
    if (servers.length === 2 && servers.every((server) => server.integrationID !== undefined)) return servers
    if (Date.now() > deadline) {
      throw new Error(`the host registered ${servers.map((server) => server.name).join(", ") || "no"} servers: ${world.errors.slice(-3).join(" | ")}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** Activate both aliases and sign each one in with its synthetic token. */
async function signedIn(world: HostWorld): Promise<string> {
  const servers = await serversOf(world)
  const existing = (await world.host.credential.list()) as readonly { readonly integrationID: string }[]
  for (const server of servers) {
    if (existing.some((entry) => entry.integrationID === server.integrationID)) continue
    const work = server.name === "github-work"
    assert.ok(work || server.name === "github-personal", server.name)
    const token = work ? LINK_WORK_ACCESS : LINK_PERSONAL_ACCESS
    const login = work ? LINK_WORK_LOGIN : LINK_PERSONAL_LOGIN
    await world.host.credential.create({
      id: work ? "fixture-link-work-credential" : "fixture-link-personal-credential",
      integrationID: server.integrationID!,
      value: { type: "oauth", methodID: "github-token", refresh: "", access: token, expires: 0, metadata: { tokenType: "Bearer", login } },
      activate: true,
    })
  }
  const session = await world.host.sessions.create({ location: { directory: world.project }, agent: "build" })
  return session.id
}

async function rpc(world: HostWorld, sessionID: string, method: string, input: Readonly<Record<string, unknown>>): Promise<unknown> {
  const answer = await world.host.rpc.call({
    rpcID: "github",
    method,
    input: { sessionID, input },
    location: { directory: world.project },
  })
  return answer.output
}

async function withWorld(fixture: LinkFixture, run: (world: HostWorld, sessionID: string) => Promise<void>): Promise<void> {
  const originalFetch = globalThis.fetch
  globalThis.fetch = ((url: string | URL, init?: RequestInit) => fixture.fetch(String(url), init ?? {})) as typeof fetch
  const world = await openHost(fixture)
  try {
    const sessionID = await signedIn(world)
    await run(world, sessionID)
  } finally {
    await world.cleanup()
    globalThis.fetch = originalFetch
  }
}

test("the packed host returns links that resolve to exact issues, pull requests, commits and notification subjects in two repositories", async () => {
  const fixture = createLinkFixture()
  await withWorld(fixture, async (world, sessionID) => {
    const page = (await rpc(world, sessionID, "events_list", {
      account: "work",
      source: "github",
      since: SINCE,
      limit: 500,
    })) as { source: string; account: string; events: Event[]; more: boolean; cursor: string }
    assert.equal(page.source, "github")
    assert.equal(page.account, "work")
    assert.equal(page.more, false)
    assert.ok(page.cursor.length > 0)

    for (const expected of INVENTORY.filter((item) => item.kind === "issue" || item.kind === "pull_request")) {
      if (expected.owner === "ana") continue
      const kind = expected.kind === "pull_request" ? "pr" : "issue"
      const event = page.events.find(
        (item) =>
          item.kind === kind &&
          item.ids?.["owner"] === expected.owner &&
          item.ids?.["repo"] === expected.repo &&
          item.ids?.["number"] === expected.number,
      )
      assert.ok(event, `the work page lists ${expected.owner}/${expected.repo}#${String(expected.number)}`)
      expectLink(event.url, fixture, expected)
    }

    for (const expected of INVENTORY.filter((item) => item.kind === "commit" && item.sha !== LINK_SHA_AFTER)) {
      const event = page.events.find(
        (item) =>
          item.kind === "commit" &&
          item.ids?.["owner"] === expected.owner &&
          item.ids?.["repo"] === expected.repo &&
          item.ids?.["sha"] === expected.sha,
      )
      assert.ok(event, `the work page lists commit ${expected.owner}/${expected.repo}@${String(expected.sha)}`)
      expectLink(event.url, fixture, expected)
    }

    const notificationEvents = page.events.filter((item) => item.kind === "event")
    assert.equal(notificationEvents.length, 58, "the notification stream lists the commit and discussion threads")
    const seenNotificationIds = new Set<string>()
    for (const event of notificationEvents) {
      const id = notificationIdOf(event)
      assert.ok(id !== undefined, event.external_id)
      const expected = expectedNotification(id)
      assert.ok(expected !== undefined, `notification ${id} has an inventory subject`)
      expectLink(event.url, fixture, expected)
      assert.equal(event.external_id, `notification:${id}@${new Date(linkNotificationUpdatedAt(id)).toISOString()}`)
      seenNotificationIds.add(id)
    }
    assert.equal(seenNotificationIds.has("9001"), false, "an issue notification is the issue stream's")
    assert.equal(seenNotificationIds.has("9002"), false, "a pull request notification is the pull request stream's")
    assert.equal(seenNotificationIds.has("9003"), true)
    assert.equal(seenNotificationIds.has("9004"), true)
    assert.equal(seenNotificationIds.has("9059"), true)
    assert.equal(seenNotificationIds.has("9060"), false, "a pull request notification stays out of the event stream")
    assert.equal(seenNotificationIds.has("9061"), true)

    const workRows = (await rpc(world, sessionID, "issues", {
      account: "work",
      source: "github",
      owner: "example",
      repo: "work",
      state: "all",
      kind: "both",
      limit: 50,
    })) as { account: string; data: { rows: Readonly<Record<string, unknown>>[] } }
    assert.equal(workRows.account, "work")
    const workIssue = workRows.data.rows.find((row) => row["kind"] === "issue" && row["number"] === 7)
    const workPr = workRows.data.rows.find((row) => row["kind"] === "pull_request" && row["number"] === 8)
    expectLink(workIssue?.["url"] as string | undefined, fixture, INVENTORY.find((item) => item.kind === "issue" && item.owner === "example" && item.repo === "work" && item.number === 7)!)
    expectLink(workPr?.["url"] as string | undefined, fixture, INVENTORY.find((item) => item.kind === "pull_request" && item.owner === "example" && item.repo === "work" && item.number === 8)!)

    const otherRows = (await rpc(world, sessionID, "issues", {
      account: "work",
      source: "github",
      owner: "example",
      repo: "other",
      state: "all",
      kind: "both",
      limit: 50,
    })) as { data: { rows: Readonly<Record<string, unknown>>[] } }
    const otherIssue = otherRows.data.rows.find((row) => row["kind"] === "issue" && row["number"] === 7)
    const otherPr = otherRows.data.rows.find((row) => row["kind"] === "pull_request" && row["number"] === 8)
    expectLink(otherIssue?.["url"] as string | undefined, fixture, INVENTORY.find((item) => item.kind === "issue" && item.owner === "example" && item.repo === "other" && item.number === 7)!)
    expectLink(otherPr?.["url"] as string | undefined, fixture, INVENTORY.find((item) => item.kind === "pull_request" && item.owner === "example" && item.repo === "other" && item.number === 8)!)
    assert.notEqual(workIssue?.["url"], otherIssue?.["url"], "same-number issues in two repositories have different links")
    assert.notEqual(workPr?.["url"], otherPr?.["url"], "similar pull requests in two repositories have different links")

    const inbox = (await rpc(world, sessionID, "notifications", {
      account: "work",
      source: "github",
      limit: 30,
    })) as { account: string; data: { items: { id: string; url?: string }[] } }
    assert.equal(inbox.account, "work")
    assert.equal(inbox.data.items.length, 30)
    for (const item of inbox.data.items) {
      const expected = expectedNotification(item.id)
      assert.ok(expected !== undefined, `inbox item ${item.id} has an inventory subject`)
      expectLink(item.url, fixture, expected)
    }
    const byId = Object.fromEntries(inbox.data.items.map((item) => [item.id, item]))
    expectLink(byId["9001"]?.url, fixture, expectedNotification("9001")!)
    expectLink(byId["9002"]?.url, fixture, expectedNotification("9002")!)
    expectLink(byId["9003"]?.url, fixture, expectedNotification("9003")!)
    expectLink(byId["9004"]?.url, fixture, expectedNotification("9004")!)
    assert.equal(byId["9001"]?.url, "https://github.com/example/work/issues/7#issuecomment-7101")
    assert.equal(byId["9002"]?.url, "https://github.com/example/other/pull/8#discussion_r8202")
    assert.equal(byId["9003"]?.url, `https://github.com/example/work/commit/${LINK_SHA_BEFORE}#commitcomment-9303`)
    expectLink(byId["9059"]?.url, fixture, expectedNotification("9059")!)
    expectLink(byId["9060"]?.url, fixture, expectedNotification("9060")!)
    expectLink(byId["9061"]?.url, fixture, expectedNotification("9061")!)
    assert.equal(byId["9059"]?.url, "https://github.com/example/work")
    assert.equal(byId["9060"]?.url, "https://github.com/example/work")
    assert.equal(byId["9061"]?.url, "https://github.com/example/work")
  })
})

test("moving the branch leaves the commit link permanent, and the second account cannot reach a restricted item", async () => {
  const fixture = createLinkFixture()
  await withWorld(fixture, async (world, sessionID) => {
    const beforePage = (await rpc(world, sessionID, "events_list", {
      account: "work",
      source: "github",
      since: SINCE,
      limit: 500,
    })) as { events: Event[] }
    const commit = beforePage.events.find(
      (event) => event.kind === "commit" && event.ids?.["owner"] === "example" && event.ids?.["repo"] === "work",
    )
    assert.ok(commit, "the work page lists the moving-branch commit")
    const expectedBefore = INVENTORY.find((item) => item.kind === "commit" && item.owner === "example" && item.repo === "work" && item.sha === LINK_SHA_BEFORE)!
    const expectedAfter = INVENTORY.find((item) => item.kind === "commit" && item.owner === "example" && item.repo === "work" && item.sha === LINK_SHA_AFTER)!
    expectLink(commit.url, fixture, expectedBefore)

    fixture.moveBranch("example", "work", "queue-tip", LINK_SHA_AFTER)
    assert.equal(fixture.branchTip("example", "work", "queue-tip"), LINK_SHA_AFTER)
    const resolvedAfterMove = resolveLink(commit.url, fixture)
    assert.deepEqual(withoutUrl(resolvedAfterMove!), withoutUrl(expectedBefore), "the original commit link still opens the exact commit id")
    const branchLink = resolveLink("https://github.com/example/work/commit/queue-tip", fixture)
    assert.deepEqual(withoutUrl(branchLink!), withoutUrl(expectedAfter), "a branch-relative link would resolve to the moved tip")

    const privateRows = (await rpc(world, sessionID, "issues", {
      account: "work",
      source: "github",
      owner: "example",
      repo: "private",
      state: "all",
      kind: "both",
      limit: 50,
    })) as { data: { rows: Readonly<Record<string, unknown>>[] } }
    const restricted = privateRows.data.rows.find((row) => row["kind"] === "issue" && row["number"] === 44)
    expectLink(
      restricted?.["url"] as string | undefined,
      fixture,
      INVENTORY.find((item) => item.kind === "issue" && item.owner === "example" && item.repo === "private" && item.number === 44)!,
    )

    const personal = (await rpc(world, sessionID, "events_list", {
      account: "personal",
      source: "github",
      since: SINCE,
      limit: 500,
    })) as { account: string; events: Event[] }
    assert.equal(personal.account, "personal")
    assert.ok(personal.events.every((event) => event.account === "personal"))
    assert.equal(JSON.stringify(personal.events).includes("private"), false, "the second account's feed carries no restricted item")
    assert.equal(personal.events.some((event) => event.ids?.["owner"] === "example"), false)
    for (const event of personal.events) {
      const expected = event.ids?.["owner"] === "ana" && event.ids?.["repo"] === "personal" && event.ids?.["number"] === 7
        ? INVENTORY.find((item) => item.kind === "issue" && item.owner === "ana" && item.repo === "personal" && item.number === 7)!
        : undefined
      assert.ok(expected !== undefined, event.external_id)
      expectLink(event.url, fixture, expected)
    }

    let refused: { ok: true; output: unknown } | { ok: false; error: unknown }
    try {
      refused = { ok: true, output: await rpc(world, sessionID, "issues", { account: "personal", source: "github", owner: "example", repo: "private", state: "all", kind: "both", limit: 50 }) }
    } catch (error) {
      refused = { ok: false, error }
    }
    assert.equal(JSON.stringify(refused).includes("Restricted migration plan"), false, "the refusal carries no restricted content")
    assert.equal(JSON.stringify(refused).includes("Restricted work only"), false, "the refusal carries no restricted content")

    const personalApi = (await rpc(world, sessionID, "api", {
      account: "personal",
      method: "GET",
      path: "/repos/example/private/issues/44",
    })) as { ok: boolean; status: number; data?: unknown }
    assert.equal(personalApi.ok, false)
    assert.equal(personalApi.status, 404)
    assert.equal(JSON.stringify(personalApi).includes("Restricted migration plan"), false)
    assert.equal(JSON.stringify(personalApi).includes("Restricted work only"), false)
  })
})

test("resuming overlapping notification pages after a packed-host restart keeps stable ids and exact links", async () => {
  const fixture = createLinkFixture()
  const originalFetch = globalThis.fetch
  globalThis.fetch = ((url: string | URL, init?: RequestInit) => fixture.fetch(String(url), init ?? {})) as typeof fetch
  const world = await openHost(fixture)
  let second: HostWorld | undefined
  try {
    const sessionID = await signedIn(world)
    const first = (await rpc(world, sessionID, "events_list", {
      account: "work",
      source: "github",
      since: SINCE,
      limit: 10,
    })) as { events: Event[]; cursor: string; more: boolean }
    assert.equal(first.more, true)
    assert.equal(first.events.length, 10)
    const firstNotifications = first.events.filter((event) => event.kind === "event")
    assert.equal(firstNotifications.length, 2, "the first page ends inside the notification stream")
    for (const event of firstNotifications) {
      const id = notificationIdOf(event)
      assert.ok(id === "9005" || id === "9006", event.external_id)
      expectLink(event.url, fixture, expectedNotification(id)!)
    }

    const callsBeforeRestart = fixture.calls.length
    await world.host.close()
    second = await openHost(fixture, { home: world.home, project: world.project })
    const resumedSession = await signedIn(second)
    const rest = (await rpc(second, resumedSession, "events_list", {
      account: "work",
      cursor: first.cursor,
      limit: 500,
    })) as { events: Event[]; cursor: string; more: boolean }
    assert.equal(rest.more, false)

    const combined = [...first.events, ...rest.events]
    const ids = combined.map((event) => event.external_id)
    assert.equal(new Set(ids).size, ids.length, "no event repeats across the restart")
    const notificationEvents = combined.filter((event) => event.kind === "event")
    assert.equal(notificationEvents.length, 58)
    const notificationIds = notificationEvents.map((event) => notificationIdOf(event))
    assert.equal(new Set(notificationIds).size, 58)
    assert.equal(notificationIds.includes("9005"), true)
    assert.equal(notificationIds.includes("9006"), true)
    assert.equal(notificationIds.includes("9007"), true)
    assert.equal(notificationIds.includes("9058"), true)
    assert.equal(notificationIds.includes("9059"), true)
    assert.equal(notificationIds.includes("9061"), true)
    assert.equal(rest.events.some((event) => notificationIdOf(event) === "9005"), false, "the overlapping lookback does not repeat page one")
    assert.equal(rest.events.some((event) => notificationIdOf(event) === "9006"), false, "the overlapping lookback does not repeat page one")
    for (const event of notificationEvents) {
      const id = notificationIdOf(event)!
      expectLink(event.url, fixture, expectedNotification(id)!)
      assert.equal(event.external_id, `notification:${id}@${new Date(linkNotificationUpdatedAt(id)).toISOString()}`)
    }

    const overlapCalls = fixture.calls.slice(callsBeforeRestart).filter((call) => call.startsWith("GET /notifications"))
    const firstNotificationTime = Date.parse(linkNotificationUpdatedAt("9005"))
    const overlapSinces = overlapCalls.flatMap((call) => {
      const match = /[?&]since=([^&\s]+)/.exec(call)
      const decoded = match === null ? Number.NaN : Date.parse(decodeURIComponent(match[1]!))
      return Number.isFinite(decoded) ? [decoded] : []
    })
    assert.ok(
      overlapSinces.some((since) => since <= firstNotificationTime),
      `the resumed notification read overlaps the previous page: ${overlapCalls.join(" | ")}`,
    )
  } finally {
    if (second !== undefined) await second.cleanup()
    await rm(world.home, { recursive: true, force: true })
    globalThis.fetch = originalFetch
  }
})

test("a counted comment write and a review return anchored links, and replay returns the same link with no second effect", async () => {
  const fixture = createLinkFixture()
  await withWorld(fixture, async (world, sessionID) => {
    const commentPlan = (await rpc(world, sessionID, "plan_comment", {
      account: "work",
      owner: "example",
      repo: "work",
      number: 7,
      body: "Synthetic link check comment.",
    })) as { planId: string; method: string }
    assert.equal(commentPlan.method, "commit_comment")
    assert.equal(fixture.writes.comments, 0, "the preview writes nothing")

    const first = (await rpc(world, sessionID, "commit_comment", { planId: commentPlan.planId })) as {
      trust: string
      output: { ok: boolean; status: number; url?: string; data?: { html_url?: string } }
    }
    assert.equal(first.trust, "untrusted")
    assert.equal(first.output.ok, true)
    assert.equal(first.output.status, 201)
    assert.equal(fixture.writes.comments, 1)
    const commentTarget = INVENTORY.find((item) => item.kind === "comment" && item.owner === "example" && item.repo === "work" && item.number === 7 && item.commentId === 5001)!
    expectLink(first.output.url, fixture, commentTarget)
    assert.equal(first.output.data?.html_url, commentTarget.url)

    const postsBeforeReplay = fixture.calls.filter((call) => call === "POST /repos/example/work/issues/7/comments").length
    assert.equal(postsBeforeReplay, 1)
    const replay = (await rpc(world, sessionID, "commit_comment", { planId: commentPlan.planId })) as typeof first
    assert.deepEqual(replay, first, "the replayed commit returns the same anchored link")
    expectLink(replay.output.url, fixture, commentTarget)
    assert.equal(fixture.writes.comments, 1, "the replay did not write a second comment")
    assert.equal(
      fixture.calls.filter((call) => call === "POST /repos/example/work/issues/7/comments").length,
      1,
      "the replay made no second provider write",
    )

    for (const [owner, repo, expected] of [
      [
        "example",
        "work",
        INVENTORY.find((item) => item.kind === "review" && item.owner === "example" && item.repo === "work" && item.commentId === undefined && item.reviewId === 6001)!,
      ],
      [
        "example",
        "other",
        INVENTORY.find((item) => item.kind === "review" && item.owner === "example" && item.repo === "other" && item.reviewId === 6002)!,
      ],
    ] as const) {
      const plan = (await rpc(world, sessionID, "plan_pr_review", {
        account: "work",
        owner,
        repo,
        number: 8,
        event: "APPROVE",
        body: "Reads well.",
      })) as { planId: string; method: string }
      assert.equal(plan.method, "commit_pr_review")
      const committed = (await rpc(world, sessionID, "commit_pr_review", { planId: plan.planId })) as {
        output: { ok: boolean; status: number; url?: string }
      }
      assert.equal(committed.output.ok, true)
      assert.equal(committed.output.status, 200)
      expectLink(committed.output.url, fixture, expected)
    }
    assert.equal(fixture.writes.reviews, 2)
  })
})
