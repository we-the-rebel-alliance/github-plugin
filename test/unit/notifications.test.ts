import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { manifest } from "../../src/manifest.ts"
import { createProvider } from "../../src/provider/client.ts"
import { NOW } from "../../test/support/github-fake.ts"
import { ACCOUNTS, createFakeGitHub } from "../support/github-fake.ts"
import { run, runtimeFor, type Sent } from "../support/runtime.ts"

const work = ACCOUNTS["work"]!

/** A runtime over one fake GitHub, so a test can read the requests the handler sent. */
function setup(options: Parameters<typeof createFakeGitHub>[0] = {}) {
  const fake = createFakeGitHub(options)
  return { fake, runtime: runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } }) }
}

test("notifications answers the inbox with each item's id, title, repository, time and page", async () => {
  const { runtime } = setup()
  const answer = (await run(runtime, "notifications", { source: "github" }, "work")) as Record<string, unknown>
  assert.equal(answer["account"], "work")
  assert.equal(answer["trust"], "untrusted")
  assert.equal(answer["asOf"], new Date(NOW).toISOString())
  const data = answer["data"] as { unread: number | null; unit?: string; label?: string; items: Record<string, unknown>[] }
  assert.equal(data.label, "GitHub notifications")
  assert.equal(data.unit, "unread")
  // Two threads, one unread, and a short list is the whole inbox, so the count is exact.
  assert.equal(data.unread, 1)
  assert.deepEqual(data.items.map((item) => item["id"]), ["101", "102"])
  assert.deepEqual(data.items[0], {
    id: "101",
    title: "Design review",
    from: "example/work",
    at: "2026-11-23T08:00:00Z",
    url: "https://github.com/example/work",
    preview: "Discussion, mention",
    important: true,
  })
  // An issue subject's API path becomes the issue's own page.
  assert.equal(data.items[1]?.["url"], "https://github.com/example/work/issues/7")
  assert.equal(data.items[1]?.["important"], undefined)
})

test("notifications passes the consumer's check, and its item ids and times satisfy the inbox output", async () => {
  const { runtime } = setup()
  const source = findSource(manifest, "github.notifications")
  assert.ok(source !== undefined)
  const answer = await run(runtime, "notifications", { source: "github" }, "work")
  const accepted = acceptAnswer(source, "work", answer, { pick: ["items[].title"] })
  assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.failure.message)
  if (!accepted.ok || accepted.kind !== "snapshot") return
  assert.deepEqual(accepted.snapshot.data, { items: [{ title: "Design review" }, { title: "Queue migration notes" }] })
})

test("notifications lists the newest first and honours limit", async () => {
  const { runtime, fake } = setup()
  const answer = (await run(runtime, "notifications", { limit: 1 }, "work")) as { data: { items: Record<string, unknown>[]; unread: number | null } }
  assert.deepEqual(answer.data.items.map((item) => item["id"]), ["101"])
  // A list that fills its limit is a sample, so the total is unknown rather than wrong.
  assert.equal(answer.data.unread, null)
  assert.ok(fake.calls.some((call) => call.startsWith("GET /notifications")))
})

test("notifications refuses a bad input, an unknown source and an alias that is not signed in", async () => {
  const { runtime } = setup()
  for (const input of [{ source: "other" }, { limit: 0 }, { limit: 31 }, { limit: 1.5 }]) {
    await assert.rejects(
      () => run(runtime, "notifications", input, "work"),
      (error: unknown) => error instanceof SourceError && (error.code === "INPUT_INVALID" || error.code === "SOURCE_UNKNOWN"),
      JSON.stringify(input),
    )
  }
  const missing = runtimeFor({ missing: ["work"] })
  await assert.rejects(
    () => run(missing, "notifications", {}, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
})

test("notifications marks the alias when GitHub rejects the token, and answers the other alias", async () => {
  const fake = createFakeGitHub()
  const marked: string[] = []
  const runtime = runtimeFor({
    overrides: {
      provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }),
      accounts: { ...fakeAccountsWithMarks(marked) },
    },
  })
  fake.revoke("ana-work")
  await assert.rejects(
    () => run(runtime, "notifications", {}, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
  assert.deepEqual(marked, ["work"])
  const answer = (await run(runtime, "notifications", {}, "personal")) as { account: string }
  assert.equal(answer.account, "personal")
})

test("an unread notification is marked important, and unread counts only what the read saw", async () => {
  const { runtime } = setup()
  const answer = (await run(runtime, "notifications", {}, "work")) as { data: { items: { important?: boolean }[]; unread: number | null } }
  assert.deepEqual(answer.data.items.map((item) => item.important), [true, undefined])
  assert.equal(answer.data.unread, 1)
})

test("the notifications provider reads one page, and an answer without a list is UNAVAILABLE", async () => {
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async () => new Response(JSON.stringify({ message: "Bad shape" }), { status: 200, headers: { "content-type": "application/json" } }),
  })
  await assert.rejects(
    () => provider.notifications({ credential: work, request: {}, web: "https://github.com", now: NOW }),
    (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE",
  )
})

test("the notifications provider names GitHub Enterprise's own web host for a page", async () => {
  const fake = createFakeGitHub()
  const provider = createProvider({ deviceSignIn: true, fetch: fake.fetch })
  const enterprise = { ...work, host: "github.example.com", issuer: "https://github.example.com" }
  const snapshot = await provider.notifications({ credential: enterprise, request: {}, web: "https://github.example.com", now: NOW })
  assert.equal(snapshot.data.items[1]?.url, "https://github.example.com/example/work")
})

/** The fake accounts, with a mark and a clear a test can read back. */
function fakeAccountsWithMarks(marked: string[]) {
  const base = runtimeFor().accounts
  return {
    ...base,
    async mark(alias: string) {
      marked.push(alias)
    },
    async clear() {},
  }
}

test("notifications emits no bus event, because it reads", async () => {
  const { runtime } = setup()
  const sent: Sent[] = []
  await run(runtime, "notifications", {}, "work", sent)
  assert.deepEqual(sent, [])
})

test("a thread that carries a secret in its id, title, repository or page is dropped whole", async () => {
  // An invented value the secret detector refuses: built at run time, so no committed line carries one.
  const secret = "ghp_" + "a".repeat(36)
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(
        JSON.stringify([
          { id: "101", updated_at: "2026-11-23T08:00:00Z", unread: true, subject: { type: "Issue", title: `Token ${secret}` }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "102", updated_at: "2026-11-22T08:00:00Z", subject: { type: "Issue", title: "Queue migration notes", url: "https://api.github.com/repos/example/work/issues/7" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  })
  const snapshot = await provider.notifications({ credential: work, request: {}, web: "https://github.com", now: NOW })
  assert.deepEqual(snapshot.data.items.map((item) => item.id), ["102"])
  // A skipped thread would undercount the inbox, so the total is unknown rather than wrong.
  assert.equal(snapshot.data.unread, null)
})

test("an item's page is a web address or nothing: a bad scheme or an overlong address is omitted, never cut", async () => {
  const long = `https://github.com/example/work/${"a".repeat(2048)}`
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(
        JSON.stringify([
          { id: "101", updated_at: "2026-11-23T08:00:00Z", subject: { type: "Issue", title: "A bad scheme" }, repository: { full_name: "example/work", html_url: "http://github.com/example/work" } },
          { id: "102", updated_at: "2026-11-22T08:00:00Z", subject: { type: "Issue", title: "Too long" }, repository: { full_name: "example/work", html_url: long } },
          { id: "103", updated_at: "2026-11-21T08:00:00Z", subject: { type: "Issue", title: "A good page" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  })
  const snapshot = await provider.notifications({ credential: work, request: {}, web: "https://github.com", now: NOW })
  assert.deepEqual(
    snapshot.data.items.map((item) => item.url),
    [undefined, undefined, "https://github.com/example/work"],
  )
})

test("a GitHub Enterprise subject's own /api/v3 path becomes the entry's page", async () => {
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(
        JSON.stringify([
          { id: "101", updated_at: "2026-11-23T08:00:00Z", subject: { type: "PullRequest", title: "Retry the delivery", url: "https://github.example.com/api/v3/repos/example/work/pulls/8" }, repository: { full_name: "example/work", html_url: "https://github.example.com/example/work" } },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  })
  const enterprise = { ...work, host: "github.example.com", issuer: "https://github.example.com" }
  const snapshot = await provider.notifications({ credential: enterprise, request: {}, web: "https://github.example.com", now: NOW })
  assert.equal(snapshot.data.items[0]?.url, "https://github.example.com/example/work/pull/8")
})

test("a subject's commit or discussion path becomes its own page, while an unknown path or commit id falls back", async () => {
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(
        JSON.stringify([
          { id: "101", updated_at: "2026-11-23T08:00:00Z", subject: { type: "Commit", title: "Fix the queue", url: "https://api.github.com/repos/example/work/commits/abcdef123456" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "102", updated_at: "2026-11-22T08:00:00Z", subject: { type: "Discussion", title: "Queue design", url: "https://api.github.com/repos/example/work/discussions/12" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "103", updated_at: "2026-11-21T08:00:00Z", subject: { type: "Commit", title: "Bad id", url: "https://api.github.com/repos/example/work/commits/not-a-sha" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "104", updated_at: "2026-11-20T08:00:00Z", subject: { type: "Release", title: "v1", url: "https://api.github.com/repos/example/work/releases/1" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  })
  const snapshot = await provider.notifications({ credential: work, request: {}, web: "https://github.com", now: NOW })
  assert.deepEqual(snapshot.data.items.map((item) => item.url), [
    "https://github.com/example/work/commit/abcdef123456",
    "https://github.com/example/work/discussions/12",
    "https://github.com/example/work",
    "https://github.com/example/work",
  ])
})

test("a subject link binds the configured host, repository and type, and latest_comment_url anchors the comment", async () => {
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(
        JSON.stringify([
          { id: "201", updated_at: "2026-11-23T08:00:00Z", subject: { type: "Issue", title: "Issue comment", url: "https://api.github.com/repos/example/work/issues/7", latest_comment_url: "https://api.github.com/repos/example/work/issues/comments/201" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "202", updated_at: "2026-11-22T08:00:00Z", subject: { type: "PullRequest", title: "Review comment", url: "https://api.github.com/repos/example/other/pulls/8", latest_comment_url: "https://api.github.com/repos/example/other/pulls/comments/202" }, repository: { full_name: "example/other", html_url: "https://github.com/example/other" } },
          { id: "203", updated_at: "2026-11-21T08:00:00Z", subject: { type: "PullRequest", title: "Conversation comment", url: "https://api.github.com/repos/example/other/pulls/8", latest_comment_url: "https://api.github.com/repos/example/other/issues/comments/203" }, repository: { full_name: "example/other", html_url: "https://github.com/example/other" } },
          { id: "204", updated_at: "2026-11-20T08:00:00Z", subject: { type: "Commit", title: "Commit comment", url: "https://api.github.com/repos/example/work/commits/abcdef123456", latest_comment_url: "https://api.github.com/repos/example/work/comments/204" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "205", updated_at: "2026-11-19T08:00:00Z", subject: { type: "Discussion", title: "Cross repository", url: "https://api.github.com/repos/example/other/discussions/5" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "206", updated_at: "2026-11-18T08:00:00Z", subject: { type: "PullRequest", title: "PR with issue path", url: "https://api.github.com/repos/example/work/issues/8" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "207", updated_at: "2026-11-17T08:00:00Z", subject: { type: "Issue", title: "Issue with pull path", url: "https://api.github.com/repos/example/work/pulls/7" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "208", updated_at: "2026-11-16T08:00:00Z", subject: { type: "Issue", title: "Other host", url: "https://github.example.com/api/v3/repos/example/work/issues/7" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "209", updated_at: "2026-11-15T08:00:00Z", subject: { type: "Issue", title: "Cross repo comment", url: "https://api.github.com/repos/example/work/issues/7", latest_comment_url: "https://api.github.com/repos/example/other/issues/comments/209" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  })
  const snapshot = await provider.notifications({ credential: work, request: {}, web: "https://github.com", now: NOW })
  assert.deepEqual(snapshot.data.items.map((item) => item.url), [
    "https://github.com/example/work/issues/7#issuecomment-201",
    "https://github.com/example/other/pull/8#discussion_r202",
    "https://github.com/example/other/pull/8#issuecomment-203",
    "https://github.com/example/work/commit/abcdef123456#commitcomment-204",
    "https://github.com/example/work",
    "https://github.com/example/work",
    "https://github.com/example/work",
    "https://github.com/example/work",
    "https://github.com/example/work/issues/7",
  ])
})

test("an Enterprise subject binds the configured API host and falls back to its own repository host", async () => {
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(
        JSON.stringify([
          { id: "301", updated_at: "2026-11-23T08:00:00Z", subject: { type: "Issue", title: "GitHub.com subject", url: "https://api.github.com/repos/example/work/issues/7" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "302", updated_at: "2026-11-22T08:00:00Z", subject: { type: "Issue", title: "Enterprise subject", url: "https://github.example.com/api/v3/repos/example/work/issues/7", latest_comment_url: "https://github.example.com/api/v3/repos/example/work/issues/comments/302" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "303", updated_at: "2026-11-21T08:00:00Z", subject: { type: "PullRequest", title: "Enterprise review comment", url: "https://github.example.com/api/v3/repos/example/work/pulls/8", latest_comment_url: "https://github.example.com/api/v3/repos/example/work/pulls/comments/303" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  })
  const enterprise = { ...work, host: "github.example.com", issuer: "https://github.example.com" }
  const snapshot = await provider.notifications({ credential: enterprise, request: {}, web: "https://github.example.com", now: NOW })
  assert.deepEqual(snapshot.data.items.map((item) => item.url), [
    "https://github.example.com/example/work",
    "https://github.example.com/example/work/issues/7#issuecomment-302",
    "https://github.example.com/example/work/pull/8#discussion_r303",
  ])
})

test("an item whose time is a bare date is skipped, so the inbox answer never fails its output", async () => {
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(
        JSON.stringify([
          { id: "101", updated_at: "2026-11-23", unread: true, subject: { type: "Issue", title: "A bare date" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
          { id: "102", updated_at: "2026-11-22T08:00:00Z", subject: { type: "Issue", title: "A datetime with an offset" }, repository: { full_name: "example/work", html_url: "https://github.com/example/work" } },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  })
  const snapshot = await provider.notifications({ credential: work, request: {}, web: "https://github.com", now: NOW })
  assert.deepEqual(snapshot.data.items.map((item) => item.id), ["102"])
  assert.equal(snapshot.data.unread, null)
  // The answer passes the contract's inbox output, whose `at` carries a datetime pattern.
  const accepted = acceptAnswer(findSource(manifest, "github.notifications")!, "work", { account: "work", ...snapshot }, {})
  assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.failure.message)
})

test("an item dropped for the budget makes the unread total unknown, never short", async () => {
  // Thirty long but valid threads: their repository links overflow the budget, so the provider drops the oldest.
  const repo = "a".repeat(1980)
  const fullName = `example/${repo}`
  const long = `https://github.com/${fullName}`
  const threads = Array.from({ length: 30 }, (_, index) => ({
    id: String(1000 + index),
    updated_at: `2026-11-${String(23 - (index % 20)).padStart(2, "0")}T08:00:00Z`,
    unread: true,
    subject: { type: "Issue", title: `Thread ${index}` },
    repository: { full_name: fullName, html_url: long },
    reason: "subscribed",
  }))
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async () => new Response(JSON.stringify(threads), { status: 200, headers: { "content-type": "application/json" } }),
  })
  const snapshot = await provider.notifications({ credential: work, request: { limit: 30 }, web: "https://github.com", now: NOW })
  // The budget cut dropped items, so a count would be short: the total is unknown, and the answer fits its source.
  assert.ok(snapshot.data.items.length < 30, String(snapshot.data.items.length))
  assert.equal(snapshot.data.unread, null)
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot.data)) <= 65_536)
})
