import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { createHash } from "node:crypto"
import { parseEventsListInput, SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { manifest } from "../../src/manifest.ts"
import { createProvider } from "../../src/provider/client.ts"
import type { ApiOutput } from "../../src/provider/api.ts"
import { issuesSnapshot } from "../../src/provider/issues.ts"
import { ACCOUNTS, createFakeGitHub, EXTRA_WORK_ISSUES, NOW, type FakeOptions } from "../support/github-fake.ts"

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
  assert.deepEqual(first.failed, [{ external_id: "github:commits", code: "UNAVAILABLE" }])
  assert.equal(first.more, true)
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
