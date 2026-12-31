import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { createHash } from "node:crypto"
import { decodeBoundCursor } from "@we-the-rebel-alliance/plugin-contract/cursor"
import { parseEventsListInput, SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { manifest } from "../../src/manifest.ts"
import { parseRetryAfterSec } from "../../src/provider/api.ts"
import { createProvider } from "../../src/provider/client.ts"
import type { ApiOutput } from "../../src/provider/api.ts"
import { issuesSnapshot } from "../../src/provider/issues.ts"
import { ACCOUNTS, createFakeGitHub, EXTRA_WORK_ISSUES, NOW, type FakeOptions } from "../support/github-fake.ts"
import {
  createLinkFixture,
  LINK_NOW,
  LINK_SHA_AFTER,
  LINK_SHA_BEFORE,
  LINK_SHA_OTHER,
  LINK_WORK_ACCESS,
  LINK_WORK_ID,
  LINK_WORK_LOGIN,
} from "../support/link-fixture.ts"

const work = ACCOUNTS["work"]!
const personal = ACCOUNTS["personal"]!

function setup(options: FakeOptions = {}) {
  const fake = createFakeGitHub(options)
  return { fake, provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) }
}

function request(input: Record<string, unknown>) {
  const parsed = parseEventsListInput(input)
  if (!parsed.ok) throw new Error(parsed.problems.join("; "))
  return parsed.value
}

test("a page lists the account's issues, pull request, commit and notification, oldest first", async () => {
  const { provider } = setup()
  const page = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ since: "2026-11-01T00:00:00.000Z" }), now: NOW, service: "GitHub" } })
  assert.equal(page.account, "work")
  assert.deepEqual(page.owner, { id: "github:4242001", label: "ana-work" })
  assert.deepEqual(page.events.map((event) => event.labels[0]), ["issue", "pr", "commit", "discussion"])
  assert.equal(page.more, false)
  assert.equal(page.trust, "untrusted")
  assert.ok(page.cursor.length <= 1024)
  assert.equal(page.events[0]?.source, "github")
})

test("the two aliases read their own accounts, and one's cursor is refused for the other", async () => {
  const { provider } = setup()
  const workPage = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ since: "2026-11-01T00:00:00.000Z" }), now: NOW, service: "GitHub" } })
  const personalPage = await provider.page({ credential: personal, request: { alias: "personal", login: personal.login, request: request({ since: "2026-11-01T00:00:00.000Z" }), now: NOW, service: "GitHub" } })
  assert.ok(workPage.events.every((event) => event.account === "work"))
  assert.ok(personalPage.events.every((event) => event.account === "personal"))
  assert.notDeepEqual(workPage.events.map((event) => event.external_id), personalPage.events.map((event) => event.external_id))
  await assert.rejects(
    () => provider.page({ credential: personal, request: { alias: "personal", login: personal.login, request: request({ since: "2026-11-01T00:00:00.000Z", cursor: workPage.cursor }), now: NOW, service: "GitHub" } }),
    (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
  )
})

test("a page within the window continues from its cursor without repeating an item", async () => {
  const { provider } = setup()
  const first = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ since: "2026-11-01T00:00:00.000Z", limit: 2 }), now: NOW, service: "GitHub" } })
  assert.equal(first.events.length, 2)
  assert.equal(first.more, true)
  const second = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ cursor: first.cursor, limit: 2 }), now: NOW, service: "GitHub" } })
  const ids = new Set([...first.events, ...second.events].map((event) => event.external_id))
  assert.equal(ids.size, first.events.length + second.events.length)
  assert.equal(second.more, false)
})

test("two events at the same timestamp across a page boundary are both listed, never skipped", async () => {
  // The twin shares issue #7's updated_at exactly; the cursor must resume after the pair, not after the timestamp.
  const twin = {
    id: 7002,
    number: 9,
    title: "Second queue note",
    body: "The same update time as the first note.",
    state: "open",
    updated_at: "2026-11-20T10:00:00Z",
    html_url: "https://github.com/example/work/issues/9",
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: "ana-work" },
    labels: [],
    assignees: [],
  }
  const fake = createFakeGitHub({ extraWorkIssues: [twin] })
  const provider = createProvider({ deviceSignIn: true, fetch: fake.fetch })
  const first = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ since: "2026-11-01T00:00:00.000Z", limit: 1 }), now: NOW, service: "GitHub" } })
  assert.equal(first.events.length, 1)
  assert.equal(first.more, true)
  const second = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ cursor: first.cursor, limit: 1 }), now: NOW, service: "GitHub" } })
  assert.equal(second.events.length, 1)
  const listed = [...first.events, ...second.events].map((event) => event.external_id)
  assert.equal(new Set(listed).size, 2)
  assert.ok(listed.some((id) => id.startsWith("example/work#7@")), listed.join(", "))
  assert.ok(listed.some((id) => id.startsWith("example/work#9@")), listed.join(", "))
  // The third page is past the pair: it lists the next event and repeats neither of them.
  const third = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ cursor: second.cursor, limit: 1 }), now: NOW, service: "GitHub" } })
  assert.equal(third.events.length, 1)
  assert.ok(third.events[0]?.external_id.startsWith("example/work#8@"), third.events[0]?.external_id)
  assert.ok(!third.events.some((event) => /example\/work#(7|9)@/.test(event.external_id)))
})

test("a stream that fails leaves a partial page with failed[] and a cursor that re-reads it", async () => {
  const since = "2026-11-01T00:00:00.000Z"
  const broken = createFakeGitHub({ failPaths: ["/search/commits"] })
  const provider = createProvider({ deviceSignIn: true, fetch: broken.fetch })
  const first = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ since, limit: 100 }), now: NOW, service: "GitHub" } })
  assert.deepEqual(first.failed, [{ external_id: "github:commits", code: "UNAVAILABLE", kept: true }])
  assert.equal(first.more, false)
  assert.ok(first.events.some((event) => event.external_id.startsWith("example/work#7@")))
  assert.ok(first.events.some((event) => event.external_id.startsWith("notification:101@")))
  assert.ok(!first.events.some((event) => event.external_id.startsWith("example/work@1a2b")))
  const source = findSource(manifest, "github.activity")
  if (source === undefined) throw new Error("the manifest declares no github.activity source")
  const accepted = acceptAnswer(source, "work", first)
  assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.failure.message)
  // The same cursor against a working GitHub re-reads the failed stream from the position it kept.
  const working = createProvider({ deviceSignIn: true, fetch: createFakeGitHub().fetch })
  const second = await working.page({ credential: work, request: { alias: "work", login: work.login, request: request({ cursor: first.cursor, limit: 100 }), now: NOW, service: "GitHub" } })
  assert.equal(second.failed, undefined)
  assert.ok(second.events.some((event) => event.external_id === "example/work@1a2b3c4d5e6f"))
  assert.deepEqual(second.events.map((event) => event.external_id), ["example/work@1a2b3c4d5e6f"])
})

test("events links issues, pull requests, commits and notification subjects to the exact object and configured host", async () => {
  const fixture = createLinkFixture()
  const provider = createProvider({ deviceSignIn: true, fetch: fixture.fetch })
  const credential = {
    get token() {
      return LINK_WORK_ACCESS
    },
    id: LINK_WORK_ID,
    login: LINK_WORK_LOGIN,
    issuer: "https://github.com",
    revision: "link-fixture-work",
  }
  const since = new Date(LINK_NOW - 30 * 24 * 60 * 60 * 1000).toISOString()
  const page = await provider.page({
    credential,
    request: { alias: "work", login: credential.login, request: request({ since, limit: 500 }), now: LINK_NOW, service: "GitHub" },
  })
  const byKey = (kind: string, owner: string, repo: string, field: "number" | "sha", value: number | string) =>
    page.events.find((event) => event.kind === kind && event.ids?.["owner"] === owner && event.ids?.["repo"] === repo && event.ids?.[field] === value)
  assert.equal(byKey("issue", "example", "work", "number", 7)?.url, "https://github.com/example/work/issues/7")
  assert.equal(byKey("issue", "example", "other", "number", 7)?.url, "https://github.com/example/other/issues/7")
  assert.equal(byKey("pr", "example", "work", "number", 8)?.url, "https://github.com/example/work/pull/8")
  assert.equal(byKey("pr", "example", "other", "number", 8)?.url, "https://github.com/example/other/pull/8")
  // The search response names the moving branch; the event link uses the commit id itself.
  assert.equal(byKey("commit", "example", "work", "sha", LINK_SHA_BEFORE)?.url, `https://github.com/example/work/commit/${LINK_SHA_BEFORE}`)
  assert.equal(byKey("commit", "example", "other", "sha", LINK_SHA_OTHER)?.url, `https://github.com/example/other/commit/${LINK_SHA_OTHER}`)
  assert.equal(byKey("commit", "example", "work", "sha", LINK_SHA_AFTER), undefined)
  const notification = (id: string) => page.events.find((event) => event.external_id.startsWith(`notification:${id}@`))
  assert.equal(notification("9003")?.url, `https://github.com/example/work/commit/${LINK_SHA_BEFORE}#commitcomment-9303`)
  assert.equal(notification("9004")?.url, "https://github.com/example/work/discussions/5")
  assert.equal(notification("9005")?.url, "https://github.com/example/work/discussions/100")
  assert.equal(notification("9059")?.url, "https://github.com/example/work")
  assert.equal(notification("9061")?.url, "https://github.com/example/work")
  assert.equal(notification("9001"), undefined, "an issue notification belongs to the issue stream")

  const enterprise = await provider.page({
    credential: { ...credential, host: "github.example.com", issuer: "https://github.example.com" },
    request: { alias: "work", login: credential.login, request: request({ since, limit: 500 }), now: LINK_NOW, service: "GitHub" },
  })
  const enterpriseNotification = enterprise.events.find((event) => event.external_id.startsWith("notification:9004@"))
  assert.equal(enterpriseNotification?.url, "https://github.example.com/example/work")
  assert.equal(
    enterprise.events.find((event) => event.kind === "commit" && event.ids?.["repo"] === "work")?.url,
    `https://github.example.com/example/work/commit/${LINK_SHA_BEFORE}`,
  )
})

test("notification links cover fresh and expired retention windows under a controlled clock", async () => {
  const fixture = createLinkFixture()
  const provider = createProvider({ deviceSignIn: true, fetch: fixture.fetch })
  const credential = {
    get token() {
      return LINK_WORK_ACCESS
    },
    id: LINK_WORK_ID,
    login: LINK_WORK_LOGIN,
    issuer: "https://github.com",
    revision: "link-fixture-work",
  }
  const since = new Date(LINK_NOW - 30 * 24 * 60 * 60 * 1000).toISOString()
  const fresh = await provider.page({
    credential,
    request: { alias: "work", login: credential.login, request: request({ since, limit: 500 }), now: LINK_NOW, service: "GitHub" },
  })
  const freshNotifications = fresh.events.filter((event) => event.kind === "event")
  assert.equal(freshNotifications.length, 58)
  assert.equal(freshNotifications.every((event) => typeof event.url === "string"), true)

  const expiredSince = await provider.page({
    credential,
    request: { alias: "work", login: credential.login, request: request({ since, limit: 500 }), now: LINK_NOW + 90 * 24 * 60 * 60 * 1000, service: "GitHub" },
  })
  assert.equal(expiredSince.events.filter((event) => event.kind === "event").length, 0)
  assert.equal(expiredSince.gap?.reason, "window-truncated")

  const expiredCursor = await provider.page({
    credential,
    request: { alias: "work", login: credential.login, request: request({ cursor: fresh.cursor, limit: 500 }), now: LINK_NOW + 90 * 24 * 60 * 60 * 1000, service: "GitHub" },
  })
  assert.equal(expiredCursor.events.filter((event) => event.kind === "event").length, 0)
  assert.equal(expiredCursor.gap?.reason, "expired")
})

test("since plus limit: 1, paged to the end with the cursor, returns each matching event exactly once", async () => {
  const { provider } = setup()
  const since = "2026-11-01T00:00:00.000Z"
  const full = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ since, limit: 500 }), now: NOW, service: "GitHub" } })
  const expected = full.events.map((event) => event.external_id)
  async function pageThrough(withSince: boolean): Promise<string[]> {
    const ids: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 20; page++) {
      // The first page names the window; a later page may keep since or rely on the cursor carrying it.
      const held = request({ limit: 1, ...(page === 0 || withSince ? { since } : {}), ...(cursor === undefined ? {} : { cursor }) })
      const answer = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: held, now: NOW, service: "GitHub" } })
      ids.push(...answer.events.map((event) => event.external_id))
      if (!answer.more) return ids
      cursor = answer.cursor
    }
    throw new Error("the paged read did not end")
  }
  // The cursor carries the window: a consumer that drops since after the first page gets the same events once.
  const cursorOnly = await pageThrough(false)
  // Passing since with every page is the same read; it must not repeat an event either.
  const everyPage = await pageThrough(true)
  assert.deepEqual(cursorOnly, expected)
  assert.deepEqual(everyPage, expected)
  assert.equal(new Set(cursorOnly).size, cursorOnly.length)
  assert.equal(new Set(everyPage).size, everyPage.length)
})

test("a window with no item answers an empty page with a cursor", async () => {
  const { provider } = setup()
  const page = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ since: "2026-11-24T00:00:00.000Z" }), now: NOW, service: "GitHub" } })
  assert.deepEqual(page.events, [])
  assert.equal(page.more, false)
  assert.ok(page.cursor.length > 0)
})

test("a cursor issued for another GitHub login under the same alias is refused", async () => {
  const { provider } = setup()
  const page = await provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ since: "2026-11-01T00:00:00.000Z" }), now: NOW, service: "GitHub" } })
  await assert.rejects(
    () => provider.page({ credential: { ...work, login: "someone-else" }, request: { alias: "work", login: "someone-else", request: request({ cursor: page.cursor }), now: NOW, service: "GitHub" } }),
    (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
  )
})

test("the verified numeric id, exact host, issuer and revision are required and fence the cursor", async () => {
  const { provider } = setup()
  const base = { ...work, revision: undefined, issuer: undefined }
  const first = await provider.page({
    credential: base,
    request: { alias: "work", login: work.login, request: request({ since: "2026-11-01T00:00:00.000Z" }), now: NOW, service: "GitHub" },
  })
  for (const credential of [
    { ...base, id: "9999999" },
    { ...base, host: "github.example.com", issuer: "https://github.example.com" },
    { ...base, revision: "connection-b" },
  ]) {
    await assert.rejects(
      () =>
        provider.page({
          credential,
          request: { alias: "work", login: work.login, request: request({ cursor: first.cursor }), now: NOW, service: "GitHub" },
        }),
      (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
      JSON.stringify({ id: credential.id, host: credential.host, revision: credential.revision }),
    )
  }
  let calls = 0
  const unverified = createProvider({
    deviceSignIn: true,
    fetch: async () => {
      calls++
      return new Response(JSON.stringify({ id: 123, login: "from-label" }), { status: 200, headers: { "content-type": "application/json" } })
    },
  })
  const withoutId = { token: work.token, login: "from-label", issuer: work.issuer, revision: work.revision } as unknown as typeof work
  await assert.rejects(
    () => unverified.page({ credential: withoutId, request: { alias: "work", login: "from-label", request: request({ since: "2026-11-01T00:00:00.000Z" }), now: NOW, service: "GitHub" } }),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
  await assert.rejects(
    () => unverified.probe({ credential: withoutId, request: { alias: "work", service: "GitHub" } }),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
  assert.equal(calls, 0)
  const loginOnly = createProvider({
    deviceSignIn: true,
    fetch: async () => new Response(JSON.stringify({ login: "ana-work" }), { status: 200, headers: { "content-type": "application/json" } }),
  })
  await assert.rejects(
    () => loginOnly.probe({ credential: work, request: { alias: "work", service: "GitHub" } }),
    (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE" && /numeric/.test(error.message),
  )
})

test("a revoked token is NEEDS_SIGN_IN, for a page and for a probe", async () => {
  const { fake, provider } = setup()
  fake.revoke("ana-work")
  await assert.rejects(
    () => provider.page({ credential: work, request: { alias: "work", login: work.login, request: request({ since: "2026-11-01T00:00:00.000Z" }), now: NOW, service: "GitHub" } }),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
  await assert.rejects(
    () => provider.probe({ credential: work, request: { alias: "work", service: "GitHub" } }),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
})

test("a probe reads the owner, with one GET /user and no content", async () => {
  const { fake, provider } = setup()
  const answer = await provider.probe({ credential: work, request: { alias: "work", service: "GitHub" } })
  assert.deepEqual(answer, { source: "github", account: "work", owner: { id: "github:4242001", label: "ana-work" }, trust: "untrusted" })
  assert.deepEqual(fake.calls, ["GET /user"])
})

test("an Enterprise credential names the owner with its host and reads the host's endpoints", async () => {
  const { fake, provider } = setup()
  const enterprise = { ...work, host: "github.example.com", issuer: "https://github.example.com" }
  const answer = await provider.probe({ credential: enterprise, request: { alias: "work", host: "github.example.com", service: "GitHub Enterprise" } })
  assert.deepEqual(answer.owner, { id: "github:4242001", label: "ana-work (github.example.com)" })
  assert.deepEqual(fake.calls, ["GET /user"])
})

test("api reads with GET and reports no change", async () => {
  const { provider } = setup()
  const answer = await provider.api({ credential: work, input: { method: "GET", path: "/repos/example/work/issues", query: { per_page: 1 } }, root: process.cwd() })
  assert.equal(answer.changed, false)
  assert.equal(answer.output.status, 200)
  assert.equal(answer.output.ok, true)
  assert.equal(answer.output.truncated, false)
  assert.equal(answer.output.trust, "untrusted")
  assert.ok(Array.isArray(answer.output.data))
})

test("api writes with POST and reports the change", async () => {
  const { provider } = setup()
  const answer = await provider.api({ credential: work, input: { method: "POST", path: "/repos/example/work/issues", body: { title: "A test issue" } }, root: process.cwd() })
  assert.equal(answer.changed, true)
  assert.equal(answer.output.status, 201)
  assert.deepEqual(answer.output.data, { number: 9, title: "Created by a test" })
})

test("a paginated read joins the pages and says whether more remain", async () => {
  const { provider } = setup()
  const answer = await provider.api({ credential: work, input: { method: "GET", path: "/repos/example/work/issues", query: { per_page: 1 }, paginate: true }, root: process.cwd() })
  assert.equal(answer.output.pagination?.pages, 2)
  assert.equal(answer.output.pagination?.items, 2)
  assert.equal(answer.output.pagination?.more, false)
})

test("the repository ceiling refuses off-scope redirects, pagination links, uploads and GraphQL before any provider call", async () => {
  const root = await mkdtemp(join(tmpdir(), "github-scope-"))
  try {
    for (const input of [
      { method: "GET", path: "/repos/example/work/issues", paginate: true },
      { method: "GET", path: "/repos/example/work/issues" },
    ] as const) {
      let calls = 0
      const provider = createProvider({
        deviceSignIn: true,
        fetch: async (url) => {
          calls++
          if (input.paginate) {
            return new Response(JSON.stringify([{ id: 1 }]), {
              status: 200,
              headers: { "content-type": "application/json", link: "<https://api.github.com/repos/example/other/issues?page=2>; rel=\"next\"" },
            })
          }
          return new Response(null, { status: 302, headers: { location: url.replace("/example/work/", "/example/other/") } })
        },
      })
      await assert.rejects(
        () => provider.api({ credential: work, input, repositories: ["example/work"], root: process.cwd() }),
        (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
      )
      assert.equal(calls, 1)
    }
    let uploadCalls = 0
    const uploader = createProvider({
      deviceSignIn: true,
      fetch: async () => {
        uploadCalls++
        return new Response("{}", { status: 201, headers: { "content-type": "application/json" } })
      },
    })
    await assert.rejects(
      () =>
        uploader.api({
          credential: work,
          input: { method: "POST", path: "/repos/example/other/issues", upload: { path: "missing.zip", contentType: "application/zip" } },
          repositories: ["example/work"],
          root,
        }),
      (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
    )
    assert.equal(uploadCalls, 0, "the upload was refused before reading the file or calling the provider")
    let graphqlCalls = 0
    const graphql = createProvider({
      deviceSignIn: true,
      fetch: async () => {
        graphqlCalls++
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } })
      },
    })
    await assert.rejects(
      () => graphql.api({ credential: work, input: { graphql: { query: "query { viewer { login } }" } }, repositories: ["example/work"], root }),
      (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
    )
    let scopedCalls = 0
    const scoped = createProvider({
      deviceSignIn: true,
      fetch: async () => {
        scopedCalls++
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } })
      },
    })
    await assert.rejects(
      () => scoped.api({ credential: work, input: { method: "GET", path: "/repos/example/work/issues", scope: { repositories: ["example/other"] } }, root }),
      (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
    )
    assert.equal(scopedCalls, 0)
    let downloadCalls = 0
    const download = createProvider({
      deviceSignIn: true,
      fetch: async () => {
        downloadCalls++
        return new Response(null, { status: 302, headers: { location: "https://objects.githubusercontent.com/release.bin" } })
      },
    })
    await assert.rejects(
      () =>
        download.api({
          credential: work,
          input: { method: "GET", path: "/repos/example/work/releases/assets/1", download: { path: "release.bin" } },
          repositories: ["example/work"],
          root,
        }),
      (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
    )
    assert.equal(downloadCalls, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a GraphQL query reads and a mutation changes", async () => {
  const { provider } = setup()
  const read = await provider.api({ credential: work, input: { graphql: { query: "query { viewer { login } }" } }, root: process.cwd() })
  assert.equal(read.changed, false)
  const write = await provider.api({ credential: work, input: { graphql: { query: "mutation { addStar(input: {}) { clientMutationId } }" } }, root: process.cwd() })
  assert.equal(write.changed, true)
})

test("issues reads a repository's issues and pull requests as one table, newest update first", async () => {
  const { fake, provider } = setup()
  const snapshot = await provider.issues({ credential: work, request: { owner: "example", repo: "work", state: "all", kind: "both", limit: 50 }, now: NOW })
  assert.equal(snapshot.asOf, new Date(NOW).toISOString())
  assert.equal(snapshot.trust, "untrusted")
  assert.deepEqual(snapshot.data.columns.map((column) => column.key), ["kind", "number", "title", "state", "labels", "closed_at", "updated_at", "url"])
  assert.deepEqual(snapshot.data.rows.map((row) => [row["kind"], row["number"], row["state"]]), [
    ["pull_request", 8, "merged"],
    ["issue", 7, "open"],
  ])
  assert.equal(snapshot.data.rows[0]?.["closed_at"], "2026-11-21T12:00:00Z")
  assert.equal(snapshot.data.rows[0]?.["url"], "https://github.com/example/work/pull/8")
  assert.equal(snapshot.data.rows[1]?.["labels"], "ops")
  assert.deepEqual(fake.calls, ["POST /graphql"])
  // The answer is a snapshot source's, and a pick reaches a row's field without another envelope.
  const source = findSource(manifest, "github.issues")
  if (source === undefined) throw new Error("the manifest declares no github.issues source")
  const accepted = acceptAnswer(source, "work", { account: "work", ...snapshot }, { pick: ["rows[].title"] })
  assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.failure.message)
  if (accepted.ok && accepted.kind === "snapshot") assert.deepEqual(accepted.snapshot.data["rows"], [{ title: "Retry the webhook delivery" }, { title: "Queue migration notes" }])
})

test("issues narrows the GraphQL read by state and kind", async () => {
  const { provider } = setup()
  const snapshot = await provider.issues({ credential: work, request: { owner: "example", repo: "work", state: "open", kind: "issues", limit: 5 }, now: NOW })
  assert.deepEqual(snapshot.data.rows.map((row) => [row["kind"], row["number"], row["state"]]), [["issue", 7, "open"]])
})

test("issues defaults to open items and fifty rows", async () => {
  const { fake, provider } = setup({ extraWorkIssues: EXTRA_WORK_ISSUES })
  const snapshot = await provider.issues({ credential: work, request: { owner: "example", repo: "work" }, now: NOW })
  assert.deepEqual(snapshot.data.rows.map((row) => [row["kind"], row["number"], row["state"]]), [
    ["issue", 11, "open"],
    ["issue", 10, "open"],
    ["issue", 7, "open"],
  ])
  const variables = fake.graphqlRequests.at(-1)
  assert.equal(variables?.["first"], 50)
  assert.deepEqual(variables?.["issueStates"], ["OPEN"])
  assert.deepEqual(variables?.["pullRequestStates"], ["OPEN"])
})

test("issues with closed state lists closed issues and merged pull requests", async () => {
  const { fake, provider } = setup({ extraWorkIssues: EXTRA_WORK_ISSUES })
  const snapshot = await provider.issues({ credential: work, request: { owner: "example", repo: "work", state: "closed", kind: "both", limit: 50 }, now: NOW })
  assert.deepEqual(snapshot.data.rows.map((row) => [row["kind"], row["number"], row["state"]]), [
    ["issue", 9, "closed"],
    ["pull_request", 8, "merged"],
  ])
  const variables = fake.graphqlRequests.at(-1)
  assert.deepEqual(variables?.["issueStates"], ["CLOSED"])
  assert.deepEqual(variables?.["pullRequestStates"], ["CLOSED", "MERGED"])
})

test("issues with kind pull_requests reads only pull requests", async () => {
  const { fake, provider } = setup({ extraWorkIssues: EXTRA_WORK_ISSUES })
  const snapshot = await provider.issues({ credential: work, request: { owner: "example", repo: "work", state: "all", kind: "pull_requests", limit: 50 }, now: NOW })
  assert.deepEqual(snapshot.data.rows.map((row) => [row["kind"], row["number"], row["state"]]), [["pull_request", 8, "merged"]])
  const variables = fake.graphqlRequests.at(-1)
  assert.equal(variables?.["withIssues"], false)
  assert.equal(variables?.["withPullRequests"], true)
})

test("issues with kind issues reads only issues", async () => {
  const { fake, provider } = setup({ extraWorkIssues: EXTRA_WORK_ISSUES })
  const snapshot = await provider.issues({ credential: work, request: { owner: "example", repo: "work", state: "all", kind: "issues", limit: 50 }, now: NOW })
  assert.deepEqual(snapshot.data.rows.map((row) => [row["kind"], row["number"], row["state"]]), [
    ["issue", 11, "open"],
    ["issue", 10, "open"],
    ["issue", 9, "closed"],
    ["issue", 7, "open"],
  ])
  const variables = fake.graphqlRequests.at(-1)
  assert.equal(variables?.["withIssues"], true)
  assert.equal(variables?.["withPullRequests"], false)
})

test("issues with limit one answers the newest row and cuts a long title to a cell", async () => {
  const { fake, provider } = setup({ extraWorkIssues: EXTRA_WORK_ISSUES })
  const snapshot = await provider.issues({ credential: work, request: { owner: "example", repo: "work", state: "all", kind: "both", limit: 1 }, now: NOW })
  assert.deepEqual(snapshot.data.rows.map((row) => [row["kind"], row["number"], row["state"]]), [["issue", 11, "open"]])
  const title = snapshot.data.rows[0]?.["title"]
  if (typeof title !== "string") throw new Error("the title cell is not a string")
  assert.equal(title.length, 200)
  assert.ok(title.endsWith("..."))
  assert.equal(fake.graphqlRequests.at(-1)?.["first"], 1)
})

test("issues refuses a repository GitHub does not answer", async () => {
  const { provider } = setup()
  await assert.rejects(
    () => provider.issues({ credential: work, request: { owner: "example", repo: "missing", state: "open", kind: "both", limit: 5 }, now: NOW }),
    (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE",
  )
})

test("issues names a GraphQL error rather than the HTTP 200 it arrived with", async () => {
  const { provider } = setup()
  await assert.rejects(
    () => provider.issues({ credential: work, request: { owner: "example", repo: "forbidden", state: "open", kind: "both", limit: 5 }, now: NOW }),
    (error: unknown) =>
      error instanceof SourceError &&
      error.code === "UNAVAILABLE" &&
      /GraphQL error: Could not resolve to a Repository/.test(error.message) &&
      !/with 200/.test(error.message),
  )
})

const answer = (over: Partial<ApiOutput>): ApiOutput => ({ ok: true, status: 200, truncated: false, trust: "untrusted", ...over })

test("issues maps a 401 to NEEDS_SIGN_IN", async () => {
  await assert.rejects(
    () => issuesSnapshot(async () => answer({ ok: false, status: 401 }), { owner: "example", repo: "work" }, NOW),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
})

test("issues maps a 429 to RATE_LIMITED", async () => {
  await assert.rejects(
    () => issuesSnapshot(async () => answer({ ok: false, status: 429 }), { owner: "example", repo: "work" }, NOW),
    (error: unknown) => error instanceof SourceError && error.code === "RATE_LIMITED",
  )
})

test("issues refuses a truncated answer as TOO_LARGE", async () => {
  await assert.rejects(
    () => issuesSnapshot(async () => answer({ truncated: true }), { owner: "example", repo: "work" }, NOW),
    (error: unknown) => error instanceof SourceError && error.code === "TOO_LARGE",
  )
})

test("a 4xx is a result with ok: false, and its next step says what GitHub means", async () => {
  const { provider } = setup()
  const answer = await provider.api({ credential: work, input: { method: "GET", path: "/repos/example/work/missing" }, root: process.cwd() })
  assert.equal(answer.output.ok, false)
  assert.equal(answer.output.status, 404)
  assert.match(answer.output.nextStep ?? "", /404/)
})

test("a path that could leave the API is INPUT_INVALID", async () => {
  const { provider } = setup()
  for (const path of ["https://elsewhere.example/x", "//elsewhere/x", "/repos/../x", "/repos/%2e%2e/x", "/graphql"]) {
    await assert.rejects(
      () => provider.api({ credential: work, input: { method: "GET", path }, root: process.cwd() }),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      path,
    )
  }
})

test("a download writes a file inside the project, hashes it, and refuses to overwrite", async () => {
  const { provider } = setup()
  const root = await mkdtemp(join(tmpdir(), "github-download-"))
  try {
    const answer = await provider.api({ credential: work, input: { method: "GET", path: "/repos/example/work/releases/assets/1", download: { path: "assets/release.bin" } }, root })
    assert.equal(answer.output.download?.bytes, "fixture bytes".length)
    assert.equal(answer.output.download?.sha256, createHash("sha256").update("fixture bytes").digest("hex"))
    assert.equal(await readFile(join(root, "assets", "release.bin"), "utf8"), "fixture bytes")
    await assert.rejects(
      () => provider.api({ credential: work, input: { method: "GET", path: "/repos/example/work/releases/assets/1", download: { path: "assets/release.bin" } }, root }),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
    )
    const replaced = await provider.api({ credential: work, input: { method: "GET", path: "/repos/example/work/releases/assets/1", download: { path: "assets/release.bin", overwrite: true } }, root })
    assert.equal(replaced.output.download?.path, "assets/release.bin")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a download outside the project is refused before a request", async () => {
  const { fake, provider } = setup()
  const root = await mkdtemp(join(tmpdir(), "github-download-"))
  try {
    await assert.rejects(
      () => provider.api({ credential: work, input: { method: "GET", path: "/repos/example/work/releases/assets/1", download: { path: "../outside.bin" } }, root }),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
    )
    assert.deepEqual(fake.calls, [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("an upload sends a project file as the body and changes GitHub", async () => {
  const { provider } = setup()
  const root = await mkdtemp(join(tmpdir(), "github-upload-"))
  try {
    await writeFile(join(root, "asset.zip"), "zip bytes")
    const answer = await provider.api({ credential: work, input: { method: "POST", path: "/repos/example/work/issues", upload: { path: "asset.zip", contentType: "application/zip" } }, root })
    assert.equal(answer.changed, true)
    assert.equal(answer.output.status, 201)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("issues with the pulls source's fixed input lists pull requests alone", async () => {
  const { fake, provider } = setup()
  // `github.pulls` sends { kind: "pull_requests" }, and the method reads pull requests only.
  const snapshot = await provider.issues({ credential: work, request: { kind: "pull_requests", owner: "example", repo: "work", state: "open" }, now: NOW })
  assert.deepEqual(snapshot.data.rows.map((row) => [row["kind"], row["number"]]), [])
  const variables = fake.graphqlRequests.at(-1)
  assert.equal(variables?.["withIssues"], false)
  assert.equal(variables?.["withPullRequests"], true)
})

test("the notifications provider reads one page, sorts newest first and cuts a field longer than its limit", async () => {
  const { fake, provider } = setup()
  const snapshot = await provider.notifications({ credential: work, request: { limit: 20 }, web: "https://github.com", now: NOW })
  assert.deepEqual(fake.calls.filter((call) => call.startsWith("GET /notifications")), [`GET /notifications?all=true&per_page=20&page=1`])
  assert.deepEqual(snapshot.data.items.map((item) => item["id"]), ["101", "102"])
  assert.equal(snapshot.asOf, new Date(NOW).toISOString())
  assert.equal(snapshot.trust, "untrusted")
  // The contract's inbox output accepts the answer, so a dashboard may bind it.
  const source = findSource(manifest, "github.notifications")
  if (source === undefined) throw new Error("the manifest declares no github.notifications source")
  const accepted = acceptAnswer(source, "work", { account: "work", ...snapshot }, { pick: ["items[].id"] })
  assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.failure.message)
})

test("an invalid or off-base next-page link fails explicitly instead of ending pagination", async () => {
  for (const [link, code] of [
    ["<https://evil.example/next>; rel=\"next\"", "PERMISSION_DENIED"],
    ["<not a url>; rel=\"next\"", "UNAVAILABLE"],
    ["<https://api.github.com/graphql>; rel=\"next\"", "UNAVAILABLE"],
    ["<https://api.github.com/repos/example/work/%2e%2e/other/issues>; rel=\"next\"", "UNAVAILABLE"],
  ] as const) {
    const provider = createProvider({
      deviceSignIn: true,
      fetch: async () =>
        new Response(JSON.stringify([{ id: 1 }]), {
          status: 200,
          headers: { "content-type": "application/json", link },
        }),
    })
    await assert.rejects(
      () => provider.api({ credential: work, input: { method: "GET", path: "/repos/example/work/issues", paginate: true }, root: process.cwd() }),
      (error: unknown) => error instanceof SourceError && error.code === code,
      link,
    )
  }
  let page = 0
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async (url) => {
      page++
      if (page === 1) {
        return new Response(JSON.stringify([{ id: 1 }]), {
          status: 200,
          headers: { "content-type": "application/json", link: `<${url}?page=2>; rel="next"` },
        })
      }
      return new Response(JSON.stringify({ items: [{ id: 2 }] }), { status: 200, headers: { "content-type": "application/json" } })
    },
  })
  await assert.rejects(
    () => provider.api({ credential: work, input: { method: "GET", path: "/repos/example/work/issues", paginate: true }, root: process.cwd() }),
    (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE" && /different list shape/.test(error.message),
  )
})

test("a write that fails ambiguously is uncertain and is sent once", async () => {
  for (const input of [
    { method: "POST", path: "/repos/example/work/issues", body: { title: "Lost response" } },
    { graphql: { query: "mutation { addStar(input: {}) { clientMutationId } }" } },
  ] as const) {
    let calls = 0
    const provider = createProvider({
      deviceSignIn: true,
      fetch: async () => {
        calls++
        throw new Error("connection reset after sending")
      },
    })
    await assert.rejects(
      () => provider.api({ credential: work, input, root: process.cwd() }),
      (error: unknown) =>
        error instanceof SourceError &&
        error.code === "UNAVAILABLE" &&
        /uncertain/i.test(error.message) &&
        /will not retry|refuse to replay/i.test(error.message),
      JSON.stringify(input),
    )
    assert.equal(calls, 1)
  }
})

test("a cursor is bound to consent, grant and account revisions, and case is never lowered", async () => {
  const { provider } = setup()
  const first = await provider.page({
    credential: work,
    request: {
      alias: "work",
      login: work.login,
      request: request({ since: "2026-11-01T00:00:00.000Z" }),
      now: NOW,
      service: "GitHub",
      consent: "consent-A",
      grant: "grant:1@1",
      accountRevision: "account-a",
    },
  })
  for (const change of [{ consent: "consent-B" }, { grant: "grant:1@2" }, { accountRevision: "account-b" }]) {
    await assert.rejects(
      () =>
        provider.page({
          credential: work,
          request: {
            alias: "work",
            login: work.login,
            request: request({ cursor: first.cursor }),
            now: NOW,
            service: "GitHub",
            consent: "consent-A",
            grant: "grant:1@1",
            accountRevision: "account-a",
            ...change,
          },
        }),
      (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
      JSON.stringify(change),
    )
  }
  const caseSensitive = { ...work, login: "Ana-Work" }
  const page = await provider.page({
    credential: caseSensitive,
    request: { alias: "work", login: "Ana-Work", request: request({ since: "2026-11-01T00:00:00.000Z" }), now: NOW, service: "GitHub" },
  })
  assert.deepEqual(page.owner, { id: "github:4242001", label: "Ana-Work" })
  await assert.rejects(
    () =>
      provider.page({
        credential: { ...work, login: "ana-work" },
        request: { alias: "work", login: "ana-work", request: request({ cursor: page.cursor }), now: NOW, service: "GitHub" },
      }),
    (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID",
  )
  const emailProvider = createProvider({
    deviceSignIn: true,
    fetch: async (url) => {
      if (url.includes("/search/commits")) {
        return new Response(
          JSON.stringify({
            total_count: 1,
            incomplete_results: false,
            items: [
              {
                sha: "abcdef123456",
                html_url: "https://github.com/example/work/commit/abcdef123456",
                repository: { full_name: "example/work" },
                commit: {
                  message: "Case kept",
                  author: { name: "Ana", email: "Ana.Work@Example.Test", date: "2026-11-22T09:00:00Z" },
                  committer: { date: "2026-11-22T09:00:00Z" },
                },
                author: null,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })
  const withEmail = await emailProvider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ since: "2026-11-01T00:00:00.000Z" }), now: NOW, service: "GitHub" },
  })
  const commit = withEmail.events.find((event) => event.external_id.startsWith("example/work@abcdef"))
  assert.equal(commit?.actors[0]?.id, "mailto:Ana.Work@Example.Test")
})

test("parseRetryAfterSec parses delta seconds, HTTP dates and rejects invalid values", () => {
  assert.equal(parseRetryAfterSec("42", NOW), 42)
  assert.equal(parseRetryAfterSec("1.2", NOW), 2)
  assert.equal(Object.is(parseRetryAfterSec("0", NOW), 0), true)
  assert.equal(parseRetryAfterSec("99999999999999999999999999999999", NOW), 86_400)
  assert.equal(parseRetryAfterSec(new Date(NOW + 90_000).toUTCString(), NOW), 90)
  assert.equal(parseRetryAfterSec(new Date(NOW + 30 * 86_400_000).toUTCString(), NOW), 86_400)
  assert.equal(Object.is(parseRetryAfterSec(new Date(NOW - 5_000).toUTCString(), NOW), 0), true)
  assert.equal(parseRetryAfterSec(new Date(NOW + 45_000).toISOString(), NOW), 45)
  const utcBase = Date.parse("2026-12-27T12:00:00.000Z")
  // RFC 9110 §5.6.7: asctime HTTP-dates are always GMT regardless of host TZ.
  assert.equal(parseRetryAfterSec("Sun Dec 27 12:01:00 2026", utcBase), 60)
  // Leap year and ISO timezone offsets remain supported.
  assert.equal(parseRetryAfterSec("2028-02-29T12:00:30Z", Date.parse("2028-02-29T12:00:00Z")), 30)
  assert.equal(parseRetryAfterSec("2026-12-27T14:01:00+02:00", utcBase), 60)
  assert.equal(parseRetryAfterSec("2026-12-27T07:01:00-05:00", utcBase), 60)
  for (const invalid of [
    "-5",
    "-1",
    "-0",
    ".5",
    "123.",
    "5 minutes",
    "",
    "not-a-delay",
    "Sun, 31 Feb 2026 12:01:00 GMT",
    "Sun, 29 Feb 2026 12:00:00 GMT",
    "2026-02-31T12:01:00Z",
    "2026-04-31T12:00:00Z",
    "Sun, 27 Dec 2026 12:00:60 GMT",
    "Sun, 27 Dec 2026 24:00:00 GMT",
    "2026-12-27T12:00:00+25:00",
    null,
  ]) {
    assert.equal(parseRetryAfterSec(invalid, utcBase), undefined, String(invalid))
  }
})

test("429 Retry-After (seconds and HTTP date) and 403 rate limits emit RATE_LIMITED with retryAfterSec", async () => {
  const since = "2026-11-01T00:00:00.000Z"
  const httpDate = new Date(NOW + 120_000).toUTCString()
  const resetEpoch = Math.floor((NOW + 75_000) / 1000)
  const cases = [
    {
      name: "429 delta seconds",
      status: 429,
      headers: { "retry-after": "37" },
      body: { message: "Too many requests" },
      expected: { external_id: "github:commits", code: "RATE_LIMITED", retryAfterSec: 37 },
    },
    {
      name: "429 HTTP date",
      status: 429,
      headers: { "retry-after": httpDate },
      body: { message: "Too many requests" },
      expected: { external_id: "github:commits", code: "RATE_LIMITED", retryAfterSec: 120 },
    },
    {
      name: "403 secondary rate limit with Retry-After",
      status: 403,
      headers: { "retry-after": "60" },
      body: { message: "You have exceeded a secondary rate limit." },
      expected: { external_id: "github:commits", code: "RATE_LIMITED", retryAfterSec: 60 },
    },
    {
      name: "403 primary rate limit with X-RateLimit-Reset",
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(resetEpoch) },
      body: { message: "API rate limit exceeded" },
      expected: { external_id: "github:commits", code: "RATE_LIMITED", retryAfterSec: 75 },
    },
  ] as const
  for (const item of cases) {
    const fake = createFakeGitHub()
    const provider = createProvider({
      deviceSignIn: true,
      fetch: async (url, init) => {
        if (url.includes("/search/commits")) {
          return new Response(JSON.stringify(item.body), {
            status: item.status,
            headers: { "content-type": "application/json", ...item.headers },
          })
        }
        return fake.fetch(url, init)
      },
    })
    const page = await provider.page({
      credential: work,
      request: { alias: "work", login: work.login, request: request({ since, limit: 100 }), now: NOW, service: "GitHub" },
    })
    assert.deepEqual(page.failed, [{ ...item.expected, kept: true }], item.name)
    assert.equal(page.more, false, item.name)
    const accepted = acceptAnswer(findSource(manifest, "github.activity")!, "work", page)
    assert.equal(accepted.ok, true, accepted.ok ? "" : `${item.name}: ${accepted.failure.message}`)
  }
})

test("provider.api strips internal rate-limit metadata and distinguishes 429 vs secondary rate limit wording", async () => {
  const secondary = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(JSON.stringify({ message: "You have exceeded a secondary rate limit." }), {
        status: 403,
        headers: { "content-type": "application/json", "retry-after": "30" },
      }),
  })
  const answer = await secondary.api({ credential: work, input: { method: "GET", path: "/repos/example/work" }, root: process.cwd() })
  assert.equal(answer.output.status, 403)
  assert.equal(Object.hasOwn(answer.output, "rateLimited"), false)
  assert.equal(Object.hasOwn(answer.output, "retryAfterSec"), false)
  assert.equal(Object.hasOwn(answer.output, "missingPermission"), false)
  assert.match(answer.output.nextStep ?? "", /secondary rate limit.*30 seconds/i)

  const plain429 = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(JSON.stringify({ message: "Too many requests" }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "12" },
      }),
  })
  const answer429 = await plain429.api({ credential: work, input: { method: "GET", path: "/repos/example/work" }, root: process.cwd() })
  assert.match(answer429.output.nextStep ?? "", /GitHub rate-limited this call\. Wait 12 seconds/)
  assert.doesNotMatch(answer429.output.nextStep ?? "", /secondary rate limit/i)

  const badRetry = createProvider({
    deviceSignIn: true,
    fetch: async () =>
      new Response(JSON.stringify({ message: "Too many requests" }), {
        status: 429,
        headers: {
          "content-type": "application/json",
          "retry-after": "Sun, 31 Feb 2026 12:01:00 GMT",
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(Math.floor(NOW / 1000) + 60),
        },
      }),
  })
  const badPage = await badRetry.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ since: "2026-11-01T00:00:00.000Z", limit: 100 }), now: NOW, service: "GitHub" },
  })
  assert.ok(badPage.failed?.every((entry) => entry.code === "RATE_LIMITED" && entry.retryAfterSec === 60 && entry.kept === true))
})

test("notifications distinguishes permanent errors from rate limits, 401 and 5xx", async () => {
  const since = "2026-11-01T00:00:00.000Z"
  const transient = [
    {
      name: "429",
      status: 429,
      headers: { "retry-after": "25" },
      body: { message: "Too many requests" },
      expected: { external_id: "github:notifications", code: "RATE_LIMITED", retryAfterSec: 25 },
    },
    {
      name: "403 secondary rate limit",
      status: 403,
      headers: { "retry-after": "90" },
      body: { message: "You have exceeded a secondary rate limit." },
      expected: { external_id: "github:notifications", code: "RATE_LIMITED", retryAfterSec: 90 },
    },
    {
      name: "403 primary rate limit",
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor((NOW + 40_000) / 1000)) },
      body: { message: "API rate limit exceeded" },
      expected: { external_id: "github:notifications", code: "RATE_LIMITED", retryAfterSec: 40 },
    },
    {
      name: "403 SAML SSO with scope headers",
      status: 403,
      headers: { "x-github-sso": "required; url=https://github.com/orgs/example/sso", "x-accepted-oauth-scopes": "notifications", "x-oauth-scopes": "" },
      body: { message: "Resource protected by organization SAML enforcement." },
      expected: { external_id: "github:notifications", code: "PERMISSION_DENIED" },
    },
    {
      name: "403 missing x-oauth-scopes header",
      status: 403,
      headers: { "x-accepted-oauth-scopes": "notifications" },
      body: { message: "Forbidden" },
      expected: { external_id: "github:notifications", code: "PERMISSION_DENIED" },
    },
    {
      name: "403 App token with empty x-accepted-github-permissions",
      status: 403,
      token: `ghu_${"a".repeat(36)}`,
      headers: { "x-accepted-github-permissions": "" },
      body: { message: "Forbidden" },
      expected: { external_id: "github:notifications", code: "PERMISSION_DENIED" },
    },
    {
      name: "401 transient after search succeeded",
      status: 401,
      headers: {},
      body: { message: "Unauthorized" },
      expected: { external_id: "github:notifications", code: "UNAVAILABLE" },
    },
    {
      name: "503 server error",
      status: 503,
      headers: {},
      body: { message: "Service unavailable" },
      expected: { external_id: "github:notifications", code: "UNAVAILABLE" },
    },
  ] as const
  for (const item of transient) {
    const fake = createFakeGitHub()
    const provider = createProvider({
      deviceSignIn: true,
      fetch: async (url, init) => {
        if (url.includes("/notifications")) {
          return new Response(JSON.stringify(item.body), {
            status: item.status,
            headers: { "content-type": "application/json", ...item.headers },
          })
        }
        const headers = new Headers(init.headers)
        if ("token" in item) headers.set("authorization", `Bearer ${work.token}`)
        return fake.fetch(url, { ...init, headers })
      },
    })
    const credential = "token" in item ? { ...work, token: item.token } : work
    const page = await provider.page({
      credential,
      request: { alias: "work", login: work.login, request: request({ since, limit: 100 }), now: NOW, service: "GitHub" },
    })
    assert.deepEqual(page.failed, [{ ...item.expected, kept: true }], item.name)
    assert.equal(page.more, false, item.name)
    assert.ok(page.events.length > 0, `${item.name} still returns search events`)
  }
  const permanent = [
    { name: "404", status: 404, headers: {}, body: { message: "Not Found" } },
    { name: "422", status: 422, headers: {}, body: { message: "Unprocessable" } },
    { name: "403 missing OAuth scope", status: 403, headers: { "x-accepted-oauth-scopes": "notifications", "x-oauth-scopes": "repo" }, body: { message: "Forbidden" } },
    { name: "403 missing PAT permission", status: 403, headers: { "x-ratelimit-remaining": "4999" }, body: { message: "Resource not accessible by personal access token" } },
  ] as const
  for (const item of permanent) {
    const fake = createFakeGitHub()
    const provider = createProvider({
      deviceSignIn: true,
      fetch: async (url, init) => {
        if (url.includes("/notifications")) {
          return new Response(JSON.stringify(item.body), {
            status: item.status,
            headers: { "content-type": "application/json", ...item.headers },
          })
        }
        return fake.fetch(url, init)
      },
    })
    const page = await provider.page({
      credential: work,
      request: { alias: "work", login: work.login, request: request({ since, limit: 100 }), now: NOW, service: "GitHub" },
    })
    assert.equal(page.failed, undefined, item.name)
    assert.equal(page.more, false, item.name)
  }
})

test("90-day backfill handles >1,000 search results, 429 and restart without duplicates or missed events", async () => {
  const ninetyDaysMs = 90 * 24 * 60 * 60_000
  const startMs = NOW - ninetyDaysMs
  const since = new Date(startMs).toISOString()
  // 1,150 distinct issues spaced 90 minutes apart across the 90-day window.
  const totalIssues = 1150
  const issues = Array.from({ length: totalIssues }, (_, index) => {
    const number = index + 1
    const updated_at = new Date(startMs + (index + 1) * 90 * 60_000).toISOString().replace(".000Z", "Z")
    return {
      id: 50_000 + number,
      number,
      title: `Backfill issue ${number}`,
      body: `Item ${number}.`,
      state: "open",
      updated_at,
      html_url: `https://github.com/example/work/issues/${number}`,
      repository_url: "https://api.github.com/repos/example/work",
      user: { login: "ana-work" },
      labels: [],
      assignees: [],
    }
  })
  const expectedIds = issues.map((issue) => `example/work#${issue.number}@${new Date(issue.updated_at).toISOString()}`)
  let injected429 = false
  let injectedIncomplete = false
  const makeFetch = (injectFailures: boolean) => async (raw: string): Promise<Response> => {
    const url = new URL(raw)
    if (url.pathname === "/search/issues") {
      const query = url.searchParams.get("q") ?? ""
      if (query.includes("is:pull-request")) {
        return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      const perPage = Number.parseInt(url.searchParams.get("per_page") ?? "30", 10)
      const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10)
      // Enforce GitHub's real 1,000-result Search API cap.
      if (page * perPage > 1000) {
        return new Response(JSON.stringify({ message: "Only the first 1000 search results are available" }), {
          status: 422,
          headers: { "content-type": "application/json" },
        })
      }
      const match = /updated:(\S+?)\.\.(\S+?)(?:\s|$)/.exec(query)
      const from = match ? Date.parse(match[1]!) : 0
      const to = match ? Date.parse(match[2]!) : Number.POSITIVE_INFINITY
      const matched = issues.filter((issue) => {
        const at = Date.parse(issue.updated_at)
        return at >= from && at <= to
      })
      if (injectFailures && !injectedIncomplete && matched.length > 500) {
        injectedIncomplete = true
        return new Response(JSON.stringify({ total_count: matched.length, incomplete_results: true, items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      if (injectFailures && !injected429 && matched.length < 700 && matched.length > 300) {
        injected429 = true
        return new Response(JSON.stringify({ message: "Too many requests" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "15" },
        })
      }
      return new Response(
        JSON.stringify({ total_count: matched.length, incomplete_results: false, items: matched.slice((page - 1) * perPage, page * perPage) }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }
    if (url.pathname === "/search/commits") {
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
    if (url.pathname === "/notifications") {
      return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } })
    }
    return new Response(JSON.stringify({ message: "Not Found" }), { status: 404, headers: { "content-type": "application/json" } })
  }

  let provider = createProvider({ deviceSignIn: true, fetch: makeFetch(true) })
  let cursor: string | undefined
  let saw429 = false
  let sawGap = false
  const collected: string[] = []
  for (let pageNumber = 0; pageNumber < 40; pageNumber++) {
    const page = await provider.page({
      credential: work,
      request: {
        alias: "work",
        login: work.login,
        request: request({ limit: 150, ...(pageNumber === 0 ? { since } : {}), ...(cursor === undefined ? {} : { cursor }) }),
        now: NOW,
        service: "GitHub",
      },
    })
    // Every returned page stays oldestFirst (contract §7).
    for (let index = 1; index < page.events.length; index++) {
      assert.ok(Date.parse(page.events[index - 1]!.occurred_at) <= Date.parse(page.events[index]!.occurred_at), `page ${pageNumber} is oldestFirst`)
    }
    if (page.gap !== undefined) sawGap = true
    if (page.failed?.some((entry) => entry.code === "RATE_LIMITED" && entry.retryAfterSec === 15)) {
      assert.equal(page.failed.every((entry) => entry.kept === true), true, "429 failure sets kept: true")
      assert.equal(page.more, false, "failed stream alone does not force more: true")
      saw429 = true
      // Simulate process restart by building a brand-new provider instance resuming from the returned cursor.
      provider = createProvider({ deviceSignIn: true, fetch: makeFetch(false) })
      collected.push(...page.events.map((event) => event.external_id))
      cursor = page.cursor
      continue
    }
    collected.push(...page.events.map((event) => event.external_id))
    cursor = page.cursor
    if (!page.more) break
  }
  assert.equal(injectedIncomplete, true, "incomplete_results window split ran")
  assert.equal(saw429, true, "429 failure surfaced with retryAfterSec")
  assert.equal(sawGap, true, "90-day window reports notification retention gap")
  assert.equal(new Set(collected).size, collected.length, "no duplicate events across pages or restart")
  assert.deepEqual(collected, expectedIds, "every issue in the 90-day window was returned exactly once in order")
})

test("pull requests cover review-requested items in a separate stream, preserving dense-second walk, held and ends", async () => {
  const since = "2026-11-21T09:59:00.000Z"
  const denseSecond = "2026-11-21T10:00:00Z"
  const makePr = (number: number, author: string, assignees: string[], updatedAt = denseSecond) => ({
    id: 8000 + number,
    number,
    title: `PR ${number}`,
    body: `PR ${number}.`,
    state: "open",
    updated_at: updatedAt,
    html_url: `https://github.com/example/work/pull/${number}`,
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: author },
    labels: [],
    assignees: assignees.map((login) => ({ login })),
    pull_request: {},
  })
  // 130 PRs involving ana-work and 120 disjoint review-requested PRs in the exact same second.
  const involvedPrs = Array.from({ length: 130 }, (_, index) => makePr(1 + index, "ana-work", []))
  const reviewPrs = Array.from({ length: 120 }, (_, index) => makePr(1001 + index, "other-work", []))
  const expectedIds = [...involvedPrs, ...reviewPrs].map((pr) => `example/work#${pr.number}@${new Date(pr.updated_at).toISOString()}`).sort()
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async (raw) => {
      const url = new URL(raw)
      if (url.pathname === "/search/issues") {
        const query = url.searchParams.get("q") ?? ""
        const perPage = Number.parseInt(url.searchParams.get("per_page") ?? "30", 10)
        const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10)
        if (query.includes("is:pull-request")) {
          const isReviewOnly = query.includes("review-requested:") && query.includes("-involves:")
          const source = isReviewOnly ? reviewPrs : involvedPrs
          const match = /updated:(\S+?)\.\.(\S+?)(?:\s|$)/.exec(query)
          const from = match ? Date.parse(match[1]!) : 0
          const to = match ? Date.parse(match[2]!) : Number.POSITIVE_INFINITY
          const matched = source.filter((pr) => {
            const at = Date.parse(pr.updated_at)
            return at >= from && at <= to
          })
          return new Response(
            JSON.stringify({ total_count: matched.length, incomplete_results: false, items: matched.slice((page - 1) * perPage, page * perPage) }),
            { status: 200, headers: { "content-type": "application/json" } },
          )
        }
      }
      if (url.pathname === "/notifications") {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } })
      }
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })
  const collected: string[] = []
  let cursor: string | undefined
  for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
    const page = await provider.page({
      credential: work,
      request: {
        alias: "work",
        login: work.login,
        request: request({ limit: 40, ...(pageNumber === 0 ? { since } : {}), ...(cursor === undefined ? {} : { cursor }) }),
        now: NOW,
        service: "GitHub",
      },
    })
    collected.push(...page.events.map((event) => event.external_id))
    cursor = page.cursor
    if (!page.more) break
  }
  assert.equal(new Set(collected).size, collected.length, "no duplicate PRs across held/walk pages")
  assert.deepEqual([...collected].sort(), expectedIds, "all involves and review-requested PRs in the dense second were delivered")
})

test("fractional-ms clock through incomplete_results splitting into a dense second drops no items, and later incomplete keeps earlier progress", async () => {
  const nowWithMs = Date.parse("2026-11-25T09:00:00.456Z")
  const windowStartSec = Math.floor((nowWithMs - 24 * 60 * 60_000) / 1000) * 1000
  const denseMs = windowStartSec + 6 * 60 * 60_000
  const denseIso = new Date(denseMs).toISOString().replace(".000Z", "Z")
  const lateMs = windowStartSec + 20 * 60 * 60_000
  const denseIssues = Array.from({ length: 110 }, (_, index) => ({
    id: 90_000 + index,
    number: 1 + index,
    title: `Dense ${index + 1}`,
    body: `Dense item ${index + 1}.`,
    state: "open",
    updated_at: denseIso,
    html_url: `https://github.com/example/work/issues/${index + 1}`,
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: "ana-work" },
    labels: [],
    assignees: [],
  }))
  const lateIssue = {
    id: 99_999,
    number: 500,
    title: "Late issue",
    body: "Late.",
    state: "open",
    updated_at: new Date(lateMs).toISOString().replace(".000Z", "Z"),
    html_url: "https://github.com/example/work/issues/500",
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: "ana-work" },
    labels: [],
    assignees: [],
  }
  const allIssues = [...denseIssues, lateIssue]
  let sawInitialSplit = false
  let failLateIncomplete = true
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async (raw) => {
      const url = new URL(raw)
      if (url.pathname === "/search/issues" && (url.searchParams.get("q") ?? "").includes("is:issue")) {
        const query = url.searchParams.get("q") ?? ""
        const perPage = Number.parseInt(url.searchParams.get("per_page") ?? "30", 10)
        const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10)
        const match = /updated:(\S+?)\.\.(\S+?)(?:\s|$)/.exec(query)
        const from = match ? Date.parse(match[1]!) : 0
        const to = match ? Date.parse(match[2]!) : Number.POSITIVE_INFINITY
        if (!sawInitialSplit && to - from > 18 * 60 * 60_000) {
          sawInitialSplit = true
          return new Response(JSON.stringify({ total_count: 111, incomplete_results: true, items: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        }
        // Simulate a later sub-window timing out after the dense first half succeeded.
        if (failLateIncomplete && from > denseMs && to >= lateMs) {
          return new Response(JSON.stringify({ total_count: 1, incomplete_results: true, items: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        }
        const matched = allIssues.filter((issue) => {
          const at = Date.parse(issue.updated_at)
          return at >= from && at <= to
        })
        return new Response(
          JSON.stringify({ total_count: matched.length, incomplete_results: false, items: matched.slice((page - 1) * perPage, page * perPage) }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      if (url.pathname === "/notifications") {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } })
      }
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })
  // First call has no `since`, so startTime preserves `.456` ms from `nowWithMs`.
  const first = await provider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ limit: 200 }), now: nowWithMs, service: "GitHub" },
  })
  assert.equal(sawInitialSplit, true)
  // All 110 dense-second items were emitted even though the later sub-window returned incomplete_results!
  assert.equal(first.events.length, 110, `expected 110 dense items preserved, got ${first.events.length}`)
  assert.equal(first.more, true)
  failLateIncomplete = false
  const second = await provider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ cursor: first.cursor, limit: 200 }), now: nowWithMs, service: "GitHub" },
  })
  assert.deepEqual(
    second.events.map((event) => event.external_id),
    [`example/work#500@${new Date(lateMs).toISOString()}`],
  )
  assert.equal(second.more, false)
})

test("fractional-ms items on a non-ended page do not advance last past the unfinished second on incomplete exit", async () => {
  const since = "2026-11-21T09:59:00.000Z"
  const itemA = {
    id: 9501,
    number: 1,
    title: "Early fractional item",
    body: "A.",
    state: "open",
    updated_at: "2026-11-21T10:00:00.200Z",
    html_url: "https://github.com/example/work/issues/1",
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: "ana-work" },
    labels: [],
    assignees: [],
  }
  const itemB = {
    ...itemA,
    id: 9502,
    number: 2,
    title: "Late fractional item",
    updated_at: "2026-11-21T10:00:00.700Z",
    html_url: "https://github.com/example/work/issues/2",
  }
  const itemC = {
    ...itemA,
    id: 9503,
    number: 3,
    title: "Unseen sibling in same second",
    updated_at: "2026-11-21T10:00:00.100Z",
    html_url: "https://github.com/example/work/issues/3",
  }
  let issueCalls = 0
  let injectIncomplete = true
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async (raw) => {
      const url = new URL(raw)
      if (url.pathname === "/search/issues" && (url.searchParams.get("q") ?? "").includes("is:issue")) {
        issueCalls++
        if (injectIncomplete) {
          // Call 1 returns a non-ended page with fractional ms .200 and .700; call 2 enters searchSecond and returns incomplete.
          if (issueCalls === 1) {
            return new Response(JSON.stringify({ total_count: 3, incomplete_results: false, items: [itemA, itemB] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            })
          }
          return new Response(JSON.stringify({ total_count: 3, incomplete_results: true, items: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        }
        return new Response(JSON.stringify({ total_count: 3, incomplete_results: false, items: [itemC, itemA, itemB] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      if (url.pathname === "/notifications") {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } })
      }
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })
  const first = await provider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ since, limit: 100 }), now: NOW, service: "GitHub" },
  })
  // Because `last` stayed floored at 10:00:00.000Z, itemA (.200Z) must NOT be emitted before itemC (.100Z) is read.
  assert.deepEqual(first.events, [])
  assert.equal(first.more, true)
  injectIncomplete = false
  const second = await provider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ cursor: first.cursor, limit: 100 }), now: NOW, service: "GitHub" },
  })
  assert.deepEqual(
    second.events.map((event) => event.external_id),
    [
      "example/work#3@2026-11-21T10:00:00.100Z",
      "example/work#1@2026-11-21T10:00:00.200Z",
      "example/work#2@2026-11-21T10:00:00.700Z",
    ],
  )
  assert.equal(second.more, false)
})

test("fractional-ms dense-second walk collects all 300 items without stalling, and ends/held preserve fractional ms", async () => {
  const since = "2026-11-21T09:59:00.000Z"
  const baseMs = Date.parse("2026-11-21T10:00:00.000Z")
  // Decreasing fractional milliseconds so the largest ms sits near the start of the walk, not the end.
  const denseIssues = Array.from({ length: 300 }, (_, index) => {
    const number = index + 1
    const ms = 999 - (index % 1000)
    const updated_at = new Date(baseMs + ms).toISOString()
    return {
      id: 70_000 + number,
      number,
      title: `Walk issue ${number}`,
      body: `Item ${number}.`,
      state: "open",
      updated_at,
      html_url: `https://github.com/example/work/issues/${number}`,
      repository_url: "https://api.github.com/repos/example/work",
      user: { login: "ana-work" },
      labels: [],
      assignees: [],
    }
  })
  const expectedIds = denseIssues.map((issue) => `example/work#${issue.number}@${issue.updated_at}`)
  // Stream just past EVENTS_MAX_BYTES when per_page > 10 so searchSecond drops to size=10 and enters cross-call walk.
  const oversized = (): Response => {
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent > 33) {
            controller.close()
            return
          }
          sent++
          controller.enqueue(chunk)
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )
  }
  const walkProvider = createProvider({
    deviceSignIn: true,
    fetch: async (raw) => {
      const url = new URL(raw)
      if (url.pathname === "/search/issues" && (url.searchParams.get("q") ?? "").includes("is:issue")) {
        const query = url.searchParams.get("q") ?? ""
        const perPage = Number.parseInt(url.searchParams.get("per_page") ?? "30", 10)
        const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10)
        if (perPage > 10) return oversized()
        const match = /updated:(\S+?)\.\.(\S+?)(?:\s|$)/.exec(query)
        const from = match ? Date.parse(match[1]!) : 0
        const to = match ? Date.parse(match[2]!) + 999 : Number.POSITIVE_INFINITY
        const matched = denseIssues.filter((issue) => {
          const at = Date.parse(issue.updated_at)
          return at >= from && at <= to
        })
        return new Response(
          JSON.stringify({ total_count: matched.length, incomplete_results: false, items: matched.slice((page - 1) * perPage, page * perPage) }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      if (url.pathname === "/notifications") {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } })
      }
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })
  const collected: string[] = []
  let cursor: string | undefined
  let more = true
  for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
    const page = await walkProvider.page({
      credential: work,
      request: {
        alias: "work",
        login: work.login,
        request: request({ limit: 500, ...(pageNumber === 0 ? { since } : {}), ...(cursor === undefined ? {} : { cursor }) }),
        now: NOW,
        service: "GitHub",
      },
    })
    collected.push(...page.events.map((event) => event.external_id))
    cursor = page.cursor
    more = page.more
    if (!more) break
  }
  assert.equal(more, false, "dense fractional-ms walk terminated cleanly")
  assert.equal(new Set(collected).size, collected.length, "no duplicate items across walk pages")
  // Dense-second offset walks anchor sort key `t` to the floored second, emitting items in provider offset order
  // (`!00`, `!01`, ...) rather than sub-second `occurred_at` order while preserving each event's exact `occurred_at`.
  assert.deepEqual(collected, expectedIds, "all 300 fractional-ms items were collected in provider offset order with exact occurred_at")

  // Verify ends and held on fractional-ms items forced through searchSecond (limit: 2 across 3 items).
  const trio = [200, 500, 700].map((ms, index) => ({
    id: 75_000 + index,
    number: 1 + index,
    title: `Frac ${ms}`,
    body: `Frac ${ms}.`,
    state: "open",
    updated_at: new Date(baseMs + ms).toISOString(),
    html_url: `https://github.com/example/work/issues/${index + 1}`,
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: "ana-work" },
    labels: [],
    assignees: [],
  }))
  const trioQueries: string[] = []
  const singleSecond = "updated:2026-11-21T10:00:00Z..2026-11-21T10:00:00Z"
  const trioProvider = createProvider({
    deviceSignIn: true,
    fetch: async (raw) => {
      const url = new URL(raw)
      if (url.pathname === "/search/issues" && (url.searchParams.get("q") ?? "").includes("is:issue")) {
        const query = url.searchParams.get("q") ?? ""
        const perPage = Number.parseInt(url.searchParams.get("per_page") ?? "30", 10)
        trioQueries.push(query)
        const match = /updated:(\S+?)\.\.(\S+?)(?:\s|$)/.exec(query)
        const from = match ? Date.parse(match[1]!) : 0
        const to = match ? Date.parse(match[2]!) + 999 : Number.POSITIVE_INFINITY
        const matched = trio.filter((issue) => {
          const at = Date.parse(issue.updated_at)
          return at >= from && at <= to
        })
        // Return an oversized response on the wide query so pastLarge() hands the second directly to searchSecond() (ends: true).
        const isWide = !query.includes(singleSecond)
        if (isWide && perPage > 1) return oversized()
        const items = isWide ? matched.slice(0, 1) : matched
        return new Response(JSON.stringify({ total_count: matched.length, incomplete_results: false, items }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      if (url.pathname === "/notifications") {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } })
      }
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })
  const firstPage = await trioProvider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ since: "2026-11-21T10:00:00.000Z", limit: 2 }), now: NOW, service: "GitHub" },
  })
  assert.deepEqual(firstPage.events.map((event) => event.external_id), [
    "example/work#1@2026-11-21T10:00:00.200Z",
    "example/work#2@2026-11-21T10:00:00.500Z",
  ])
  assert.equal(firstPage.more, true)
  const decodedFirst = decodeBoundCursor({ plugin: "github", source: "github", account: "work" }, firstPage.cursor)
  assert.equal(decodedFirst.ok, true)
  if (!decodedFirst.ok) return
  assert.ok(Array.isArray(decodedFirst.state["h"]), "page 1 cursor records held second h")
  assert.equal((decodedFirst.state["h"] as unknown[])[0], 0, "held second targets stream i")
  trioQueries.length = 0
  const secondPage = await trioProvider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ cursor: firstPage.cursor, limit: 2 }), now: NOW, service: "GitHub" },
  })
  assert.ok(trioQueries[0]?.includes(singleSecond), `expected page 2 to resume with ${singleSecond}, got ${trioQueries[0]}`)
  assert.deepEqual(secondPage.events.map((event) => event.external_id), ["example/work#3@2026-11-21T10:00:00.700Z"])
  const decodedSecond = decodeBoundCursor({ plugin: "github", source: "github", account: "work" }, secondPage.cursor)
  assert.equal(decodedSecond.ok, true)
  if (!decodedSecond.ok) return
  assert.equal(decodedSecond.state["h"], undefined, "held second is cleared once the second finishes")
  assert.equal(((decodedSecond.state["p"] as unknown[][])[0] ?? [])[1], "\uffff", "stream i advances past the finished second")
  const thirdPage = await trioProvider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ cursor: secondPage.cursor, limit: 2 }), now: NOW, service: "GitHub" },
  })
  assert.deepEqual(thirdPage.events, [])
  assert.equal(thirdPage.more, false)
})

test("default 24h start with fractional-ms now floors to whole second so mayWalk completes a dense first second", async () => {
  const nowWithMs = Date.parse("2026-11-25T09:00:00.456Z")
  const firstSecondMs = Math.floor((nowWithMs - 24 * 60 * 60_000) / 1000) * 1000
  const denseFirstSecond = Array.from({ length: 300 }, (_, index) => {
    const number = index + 1
    const updated_at = new Date(firstSecondMs).toISOString().replace(".000Z", "Z")
    return {
      id: 88_000 + number,
      number,
      title: `First-second issue ${number}`,
      body: `Item ${number}.`,
      state: "open",
      updated_at,
      html_url: `https://github.com/example/work/issues/${number}`,
      repository_url: "https://api.github.com/repos/example/work",
      user: { login: "ana-work" },
      labels: [],
      assignees: [],
    }
  })
  const expectedIds = denseFirstSecond.map((issue) => `example/work#${issue.number}@${new Date(issue.updated_at).toISOString()}`)
  const oversized = (): Response => {
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent > 33) {
            controller.close()
            return
          }
          sent++
          controller.enqueue(chunk)
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )
  }
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async (raw) => {
      const url = new URL(raw)
      if (url.pathname === "/search/issues" && (url.searchParams.get("q") ?? "").includes("is:issue")) {
        const query = url.searchParams.get("q") ?? ""
        const perPage = Number.parseInt(url.searchParams.get("per_page") ?? "30", 10)
        const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10)
        if (perPage > 10) return oversized()
        const match = /updated:(\S+?)\.\.(\S+?)(?:\s|$)/.exec(query)
        const from = match ? Date.parse(match[1]!) : 0
        const to = match ? Date.parse(match[2]!) + 999 : Number.POSITIVE_INFINITY
        const matched = denseFirstSecond.filter((issue) => {
          const at = Date.parse(issue.updated_at)
          return at >= from && at <= to
        })
        return new Response(
          JSON.stringify({ total_count: matched.length, incomplete_results: false, items: matched.slice((page - 1) * perPage, page * perPage) }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      if (url.pathname === "/notifications") {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } })
      }
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })
  const collected: string[] = []
  let cursor: string | undefined
  let more = true
  for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
    // Omit `since` on page 0 so the default FIRST_RUN_HOURS = 24 start runs against fractional-ms `nowWithMs`.
    const page = await provider.page({
      credential: work,
      request: {
        alias: "work",
        login: work.login,
        request: request({ limit: 500, ...(cursor === undefined ? {} : { cursor }) }),
        now: nowWithMs,
        service: "GitHub",
      },
    })
    collected.push(...page.events.map((event) => event.external_id))
    cursor = page.cursor
    more = page.more
    if (!more) break
  }
  assert.equal(more, false, "dense first second under default fractional-ms start terminated cleanly")
  assert.equal(new Set(collected).size, collected.length)
  assert.deepEqual(collected, expectedIds)
})

test("failed stream keeps more: true only when healthy streams have real unread pagination", async () => {
  const since = "2026-11-01T00:00:00.000Z"
  const broken = createFakeGitHub({ failPaths: ["/search/commits"] })
  const provider = createProvider({ deviceSignIn: true, fetch: broken.fetch })
  const first = await provider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ since, limit: 1 }), now: NOW, service: "GitHub" },
  })
  assert.deepEqual(first.failed, [{ external_id: "github:commits", code: "UNAVAILABLE", kept: true }])
  assert.equal(first.events.length, 1)
  assert.equal(first.more, true, "real unread pagination on healthy streams keeps more: true")

  const working = createProvider({ deviceSignIn: true, fetch: createFakeGitHub().fetch })
  const seen = first.events.map((event) => event.external_id)
  let cursor = first.cursor
  for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
    const next = await working.page({
      credential: work,
      request: { alias: "work", login: work.login, request: request({ cursor, limit: 100 }), now: NOW, service: "GitHub" },
    })
    assert.equal(next.failed, undefined)
    seen.push(...next.events.map((event) => event.external_id))
    cursor = next.cursor
    if (!next.more) break
  }
  assert.equal(seen.includes("example/work@1a2b3c4d5e6f"), true, "failed stream is retried and delivered")
  assert.equal(new Set(seen).size, seen.length, "no duplicate events after advancing past kept failure")
})

test("searchSecond throw on stuck second records kept failure, preserves held state, returns healthy events and retries next poll", async () => {
  const since = "2026-11-21T09:59:00.000Z"
  const denseSecondMs = Date.parse("2026-11-21T10:00:00.000Z")
  const singleSecond = "updated:2026-11-21T10:00:00Z..2026-11-21T10:00:00Z"
  const trio = [200, 500, 700].map((ms, index) => ({
    id: 91_000 + index,
    number: 1 + index,
    title: `Stuck ${ms}`,
    body: `Stuck ${ms}.`,
    state: "open",
    updated_at: new Date(denseSecondMs + ms).toISOString(),
    html_url: `https://github.com/example/work/issues/${index + 1}`,
    repository_url: "https://api.github.com/repos/example/work",
    user: { login: "ana-work" },
    labels: [],
    assignees: [],
  }))
  const healthyCommit = {
    sha: "fedcba987654",
    html_url: "https://github.com/example/work/commit/fedcba987654",
    repository: { full_name: "example/work" },
    author: { login: "ana-work" },
    commit: {
      message: "Healthy commit during stuck searchSecond failure",
      committer: { date: "2026-11-21T10:05:00Z" },
      author: { date: "2026-11-21T10:05:00Z", name: "Ana", email: "ana@example.com" },
    },
  }
  const oversized = (): Response => {
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent > 33) {
            controller.close()
            return
          }
          sent++
          controller.enqueue(chunk)
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )
  }
  let failSingleSecond = true
  const queries: string[] = []
  const provider = createProvider({
    deviceSignIn: true,
    fetch: async (raw) => {
      const url = new URL(raw)
      if (url.pathname === "/search/issues" && (url.searchParams.get("q") ?? "").includes("is:issue")) {
        const query = url.searchParams.get("q") ?? ""
        const perPage = Number.parseInt(url.searchParams.get("per_page") ?? "30", 10)
        queries.push(query)
        const isSingle = query.includes(singleSecond)
        if (isSingle && failSingleSecond) {
          throw new Error("simulated searchSecond network failure")
        }
        const match = /updated:(\S+?)\.\.(\S+?)(?:\s|$)/.exec(query)
        const from = match ? Date.parse(match[1]!) : 0
        const to = match ? Date.parse(match[2]!) + 999 : Number.POSITIVE_INFINITY
        const matched = trio.filter((issue) => {
          const at = Date.parse(issue.updated_at)
          return at >= from && at <= to
        })
        if (!isSingle && perPage > 1) return oversized()
        return new Response(JSON.stringify({ total_count: matched.length, incomplete_results: false, items: isSingle ? matched : matched.slice(0, 1) }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      if (url.pathname === "/search/commits") {
        return new Response(JSON.stringify({ total_count: 1, incomplete_results: false, items: [healthyCommit] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      if (url.pathname === "/notifications") {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } })
      }
      return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })

  // Poll 1: wide search hands off to stuck searchSecond, which throws. Healthy commits still arrive, more is false, held is kept.
  const first = await provider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ since, limit: 10 }), now: NOW, service: "GitHub" },
  })
  assert.deepEqual(first.failed, [{ external_id: "github:issues", code: "UNAVAILABLE", kept: true }])
  assert.equal(first.more, false, "stuck searchSecond failure alone does not force more: true")
  assert.deepEqual(first.events.map((event) => event.external_id), ["example/work@fedcba987654"])
  const source = findSource(manifest, "github.activity")!
  const acceptedFirst = acceptAnswer(source, "work", first)
  assert.equal(acceptedFirst.ok, true, acceptedFirst.ok ? "" : acceptedFirst.failure.message)
  const decodedFirst = decodeBoundCursor({ plugin: "github", source: "github", account: "work" }, first.cursor)
  assert.equal(decodedFirst.ok, true)
  if (!decodedFirst.ok) return
  assert.ok(Array.isArray(decodedFirst.state["h"]), "cursor preserves held second for failed stuck searchSecond")
  assert.equal((decodedFirst.state["h"] as unknown[])[0], 0, "held second targets stream i")

  // Poll 2: held-second retry in firsts also throws; cursor must keep held second and kept: true with more: false.
  queries.length = 0
  const second = await provider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ cursor: first.cursor, limit: 10 }), now: NOW, service: "GitHub" },
  })
  assert.ok(queries[0]?.includes(singleSecond), `expected retry to query ${singleSecond} first, got ${queries[0]}`)
  assert.deepEqual(second.failed, [{ external_id: "github:issues", code: "UNAVAILABLE", kept: true }])
  assert.equal(second.more, false, "failed held-second retry does not force more: true")
  assert.deepEqual(second.events, [])
  const decodedSecond = decodeBoundCursor({ plugin: "github", source: "github", account: "work" }, second.cursor)
  assert.equal(decodedSecond.ok, true)
  if (!decodedSecond.ok) return
  assert.ok(Array.isArray(decodedSecond.state["h"]), "cursor still preserves held second after failed firsts retry")
  assert.equal((decodedSecond.state["h"] as unknown[])[0], 0, "held second still targets stream i")

  // Poll 3: provider recovers; held second is retried first and delivers all three issues without duplicates.
  failSingleSecond = false
  queries.length = 0
  const third = await provider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ cursor: second.cursor, limit: 10 }), now: NOW, service: "GitHub" },
  })
  assert.ok(queries[0]?.includes(singleSecond), `expected recovery poll to query ${singleSecond} first, got ${queries[0]}`)
  assert.equal(third.failed, undefined)
  assert.deepEqual(
    third.events.map((event) => event.external_id),
    trio.map((issue) => `example/work#${issue.number}@${issue.updated_at}`),
  )
  const decodedThird = decodeBoundCursor({ plugin: "github", source: "github", account: "work" }, third.cursor)
  assert.equal(decodedThird.ok, true)
  if (!decodedThird.ok) return
  assert.equal(decodedThird.state["h"], undefined, "held second clears once recovered second finishes")
  assert.equal(third.more, true)
  const fourth = await provider.page({
    credential: work,
    request: { alias: "work", login: work.login, request: request({ cursor: third.cursor, limit: 10 }), now: NOW, service: "GitHub" },
  })
  assert.equal(fourth.failed, undefined)
  assert.deepEqual(fourth.events, [])
  assert.equal(fourth.more, false)
})
