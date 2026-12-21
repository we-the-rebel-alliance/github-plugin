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
  const enterprise = { ...work, host: "github.example.com" }
  const snapshot = await provider.notifications({ credential: enterprise, request: {}, web: "https://github.example.com", now: NOW })
  assert.equal(snapshot.data.items[1]?.url, "https://github.example.com/example/work/issues/7")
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
