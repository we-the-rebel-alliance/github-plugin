// Repository-owned contract v2 checks: the manifest, source filters and account fences, the generic and named
// write paths, dry-run isolation, recovery and the presentation fixture. Everything runs against the synthetic GitHub
// fake; no provider account or network is touched.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { effectFor, rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { parseEventsListInput, SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { checkManifest, consentHash, findSource, manifestHash, type ActionEventBinding } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { resolveParams } from "@we-the-rebel-alliance/plugin-contract/params"
import { connectionPage, connectionView, parsePresentation } from "@we-the-rebel-alliance/plugin-contract/presentation"
import { createProvider } from "../../src/provider/client.ts"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"
import { ACCOUNTS, createFakeGitHub, NOW } from "../support/github-fake.ts"
import { callFor, run, runtimeFor } from "../support/runtime.ts"

const work = ACCOUNTS["work"]!

function setup(options: Parameters<typeof createFakeGitHub>[0] = {}) {
  const fake = createFakeGitHub(options)
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } })
  return { fake, runtime, handlers: handlersFor(runtime) }
}

/** A fetch that records the JSON body each request sent, before the fake answers it. */
function recording(fetch: (url: string, init: RequestInit) => Promise<Response>) {
  const bodies: unknown[] = []
  return {
    bodies,
    fetch: async (url: string, init: RequestInit) => {
      bodies.push(typeof init.body === "string" ? JSON.parse(init.body) : undefined)
      return fetch(url, init)
    },
  }
}

test("the installed manifest is v2, private, exact-host and carries complete action metadata", () => {
  const checked = checkManifest(manifest)
  assert.equal(checked.ok, true, checked.ok ? "" : checked.problems.join("; "))
  assert.equal(manifest.version, 2)
  assert.equal(version, "0.0.14")
  assert.deepEqual(manifest.plugin.host, { opencode: "2.6.7", tested: [] })
  assert.equal(manifest.sources.length, 8)
  for (const source of manifest.sources) {
    assert.equal(source.private, true, source.id)
    assert.equal(source.category, "code", source.id)
    assert.deepEqual(source.cost, { class: "free" }, source.id)
    assert.ok(source.operations.length > 0, source.id)
    assert.ok(source.maxBytes !== undefined && source.maxBytes > 0 && source.maxBytes <= 1_048_576, source.id)
    assert.deepEqual(source.signals, ["bus"], source.id)
  }
  const repositories = {
    key: "repositories",
    kind: "set",
    independent: false,
    dynamic: false,
    describe: "Repositories the person selected, each written owner/repo; a read must name one of them.",
  }
  assert.deepEqual(findSource(manifest, "github.issues")?.scope, {
    keys: [repositories],
    describe: "Repositories to read, each written as owner/repo.",
  })
  assert.deepEqual(findSource(manifest, "github.pulls")?.scope, {
    keys: [repositories],
    describe: "Repositories to read, each written as owner/repo.",
  })
  assert.equal(findSource(manifest, "github.activity")?.scope, undefined)
  assert.equal(findSource(manifest, "github.notifications")?.scope, undefined)

  assert.equal(manifest.actions.length, 18)
  for (const action of manifest.actions) {
    assert.ok(action.title.length > 0 && action.title.length <= 80, action.id)
    assert.ok(action.description.length > 0 && action.description.length <= 300, action.id)
    assert.ok(!/[\r\n]/.test(action.description), action.id)
    assert.equal(action.reversible, false, action.id)
    assert.equal(Object.hasOwn(action, "undo"), false, action.id)
    assert.ok(action.effects.length > 0, action.id)
    assert.equal(new Set(action.effects).size, action.effects.length, action.id)
  }
  const effects = Object.fromEntries(manifest.actions.map((action) => [action.id, action.effects]))
  assert.deepEqual(effects, {
    "github.api": ["notify", "irreversible"],
    "github.revoke": ["local"],
    "github.comment": ["notify"],
    "github.issue-create": ["notify"],
    "github.issue-update": ["notify"],
    "github.pr-review": ["notify"],
    "github.pr-merge": ["notify", "irreversible"],
    "github.pr-create": ["notify"],
    "github.label-add": ["notify"],
    "github.notification-read": ["local"],
    "github.pr-automerge": ["notify", "irreversible"],
    "github.assign": ["notify"],
    "github.branch-create": ["notify"],
    "github.workflow-dispatch": ["notify"],
    "github.release-create": ["notify"],
    "github.pr-update": ["notify"],
    "github.issue-close": ["notify"],
    "github.pr-reviewer-request": ["notify"],
  })
})

test("consent covers every capability field except presentation copy and icon bytes", () => {
  const copy = JSON.parse(JSON.stringify(manifest))
  copy.plugin.title = "Another title"
  copy.plugin.summary = "Another summary."
  copy.plugin.icons[0].src = "assets/another.svg"
  copy.sources[0].service.label = "Another label"
  assert.equal(manifestHash(copy) === manifestHash(manifest), false)
  assert.equal(consentHash(copy), consentHash(manifest))

  const change = JSON.parse(JSON.stringify(manifest))
  change.actions[0].description = "A changed consequence."
  assert.notEqual(consentHash(change), consentHash(manifest))
})

test("repository scope narrows snapshot reads and a refusal reaches no provider", async () => {
  const { fake, runtime } = setup()
  const scoped = await run(runtime, "issues", { owner: "example", repo: "work", scope: { repositories: ["example/work", "example/other"] } }, "work")
  assert.ok(Array.isArray((scoped as { data: { rows: unknown[] } }).data.rows))
  assert.equal(fake.calls.length, 1)

  const beforeRefusal: number = fake.calls.length
  await assert.rejects(
    () => run(runtime, "issues", { owner: "example", repo: "work", scope: { repositories: ["example/other"] } }, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
  assert.equal(fake.calls.length, beforeRefusal)

  const repeated = await run(runtime, "issues", { owner: "example", repo: "work", scope: { repositories: ["example/work", "example/work"] } }, "work")
  assert.ok(Array.isArray((repeated as { data: { rows: unknown[] } }).data.rows))
  for (const scope of [{}, { repositories: [] }, { repositories: ["not a repo"] }, { repositories: [7] }, { other: ["example/work"] }]) {
    const before: number = fake.calls.length
    await assert.rejects(
      () => run(runtime, "issues", { owner: "example", repo: "work", scope }, "work"),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      JSON.stringify(scope),
    )
    assert.equal(fake.calls.length, before, JSON.stringify(scope))
  }
})

test("whole-source feeds refuse a scope and snapshot params hold their declared bounds", async () => {
  const { fake, runtime } = setup()
  const scope = { repositories: ["example/work"] }
  for (const [method, input] of [
    ["events_list", { since: "2026-11-01T00:00:00.000Z", scope }],
    ["notifications", { scope }],
  ] as const) {
    await assert.rejects(
      () => run(runtime, method, input, "work"),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      method,
    )
  }
  assert.deepEqual(fake.calls, [])

  for (const input of [
    {},
    { owner: "example" },
    { owner: "example", repo: "work", state: "merged" },
    { owner: "example", repo: "work", kind: "all" },
    { owner: "example", repo: "work", limit: 0 },
    { owner: "example", repo: "work", limit: 101 },
    { owner: "example", repo: "work", limit: 1.5 },
  ]) {
    await assert.rejects(
      () => run(runtime, "issues", input, "work"),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      JSON.stringify(input),
    )
  }
  for (const input of [{ limit: 0 }, { limit: 31 }, { limit: 1.5 }]) {
    await assert.rejects(
      () => run(runtime, "notifications", input, "work"),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      JSON.stringify(input),
    )
  }
  for (const input of [{ limit: 0 }, { limit: 501 }]) {
    await assert.rejects(
      () => run(runtime, "events_list", input, "work"),
      (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
      JSON.stringify(input),
    )
  }
  assert.deepEqual(fake.calls, [])

  const pulls = findSource(manifest, "github.pulls")
  assert.ok(pulls?.kind === "snapshot")
  const context = { now: NOW, timeZone: "Europe/Amsterdam" }
  assert.equal(resolveParams(pulls.params, { owner: "example", repo: "work", state: "all", limit: 100 }, context).ok, true)
  for (const params of [
    { owner: "example" },
    { owner: "example", repo: "work", kind: "issues" },
    { owner: "example", repo: "work", limit: 101 },
    { owner: "example", repo: "work", state: "merged" },
  ]) {
    assert.equal(resolveParams(pulls.params, params, context).ok, false, JSON.stringify(params))
  }
})

test("a repository boundary refuses another account's repository on both the generic and named paths", async () => {
  const { fake, runtime, handlers } = setup({ strictRepositories: true })
  const workRead = (await run(runtime, "api", { method: "GET", path: "/repos/example/work/issues" }, "work")) as { ok: boolean; status: number }
  assert.equal(workRead.ok, true)
  assert.equal(workRead.status, 200)

  const personalRead = (await run(runtime, "api", { method: "GET", path: "/repos/example/work/issues" }, "personal")) as { ok: boolean; status: number; data?: unknown }
  assert.equal(personalRead.ok, false)
  assert.equal(personalRead.status, 404)
  assert.equal(JSON.stringify(personalRead.data).includes("Queue migration"), false)

  await assert.rejects(
    () => run(runtime, "issues", { owner: "example", repo: "work" }, "personal"),
    (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE",
  )

  const preview = (await handlers["plan_comment"]!.run({ owner: "example", repo: "work", number: 7, body: "Boundary check." }, callFor("work"))) as Record<string, unknown>
  await assert.rejects(
    () => handlers["commit_comment"]!.run({}, { ...callFor("personal"), plan: preview }),
    (error: unknown) => error instanceof SourceError && error.code === "ACCOUNT_MISMATCH",
  )
  assert.equal(fake.calls.filter((call) => call.startsWith("POST /repos/example/work/issues/7/comments")).length, 0)

  const workInbox = (await run(runtime, "notifications", {}, "work")) as { data: { items: { id: string }[] } }
  const personalInbox = (await run(runtime, "notifications", {}, "personal")) as { data: { items: { id: string }[] } }
  assert.deepEqual(workInbox.data.items.map((item) => item.id), ["101", "102"])
  assert.deepEqual(personalInbox.data.items.map((item) => item.id), ["202"])
})

test("the generic api plan and named actions send the same review and comment, while a direct api write is refused", async () => {
  const { fake } = setup()
  let wrapped = recording(fake.fetch)
  const withBodies = createProvider({ deviceSignIn: true, fetch: wrapped.fetch })
  const bounded = runtimeFor({ overrides: { provider: withBodies } })
  const table = handlersFor(bounded)
  const comment = { owner: "example", repo: "work", number: 7, body: "The runbook is linked from the issue." }
  const commentPreview = (await table["plan_comment"]!.run(comment, callFor("work"))) as Record<string, unknown>
  assert.equal(fake.calls.length, 0)
  const commentNamed = (await table["commit_comment"]!.run({}, { ...callFor("work"), plan: commentPreview })) as { output: { ok: boolean; status: number; data: unknown } }
  const namedCommentCall = fake.calls.at(-1)
  const namedCommentBody = wrapped.bodies.at(-1)
  assert.equal(commentNamed.output.ok, true)
  assert.equal(commentNamed.output.status, 201)
  assert.equal(namedCommentCall, "POST /repos/example/work/issues/7/comments")
  assert.deepEqual(namedCommentBody, { body: comment.body })

  // A direct api write is refused before any request; the reviewed plan and commit path is the one that sends it.
  const directBefore = fake.calls.length
  await assert.rejects(
    () => run(bounded, "api", { method: "POST", path: "/repos/example/work/issues/7/comments", body: { body: comment.body } }, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "PLAN_INVALID",
  )
  assert.equal(fake.calls.length, directBefore)

  wrapped = recording(fake.fetch)
  const genericRuntime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: wrapped.fetch }) } })
  const genericTable = handlersFor(genericRuntime)
  const genericPlan = (await genericTable["plan_api"]!.run({ method: "POST", path: "/repos/example/work/issues/7/comments", body: { body: comment.body } }, callFor("work"))) as Record<string, unknown>
  assert.equal(fake.calls.length, directBefore, "the generic preview writes nothing")
  const genericComment = (await genericTable["commit_api"]!.run({}, { ...callFor("work"), plan: genericPlan })) as { output: { ok: boolean; status: number; data: unknown } }
  assert.equal(genericComment.output.ok, true)
  assert.equal(genericComment.output.status, 201)
  assert.equal(fake.calls.at(-1), namedCommentCall)
  assert.deepEqual(wrapped.bodies.at(-1), namedCommentBody)
  assert.deepEqual(genericComment.output.data, commentNamed.output.data)

  wrapped = recording(fake.fetch)
  const reviewBounded = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: wrapped.fetch }) } })
  const reviewTable = handlersFor(reviewBounded)
  const review = { owner: "example", repo: "work", number: 8, event: "APPROVE", body: "Reads well." }
  const reviewPreview = (await reviewTable["plan_pr_review"]!.run(review, callFor("work"))) as Record<string, unknown>
  const reviewNamed = (await reviewTable["commit_pr_review"]!.run({}, { ...callFor("work"), plan: reviewPreview })) as { output: { ok: boolean; status: number; data: unknown } }
  const namedReviewCall = fake.calls.at(-1)
  const namedReviewBody = wrapped.bodies.at(-1)
  assert.equal(reviewNamed.output.ok, true)
  assert.equal(reviewNamed.output.status, 200)
  assert.equal(namedReviewCall, "POST /repos/example/work/pulls/8/reviews")
  assert.deepEqual(namedReviewBody, { event: "APPROVE", body: "Reads well." })

  wrapped = recording(fake.fetch)
  const genericReviewRuntime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: wrapped.fetch }) } })
  const genericReviewTable = handlersFor(genericReviewRuntime)
  const genericReviewPlan = (await genericReviewTable["plan_api"]!.run({ method: "POST", path: "/repos/example/work/pulls/8/reviews", body: { event: "APPROVE", body: "Reads well." } }, callFor("work"))) as Record<string, unknown>
  const genericReview = (await genericReviewTable["commit_api"]!.run({}, { ...callFor("work"), plan: genericReviewPlan })) as { output: { ok: boolean; status: number; data: unknown } }
  assert.equal(genericReview.output.ok, true)
  assert.equal(genericReview.output.status, 200)
  assert.equal(fake.calls.at(-1), namedReviewCall)
  assert.deepEqual(wrapped.bodies.at(-1), namedReviewBody)
  assert.deepEqual(genericReview.output.data, reviewNamed.output.data)

  // A read-only policy denies every change on both paths; ask-changes asks, while previews remain reads.
  for (const [name, item] of Object.entries(manifest.methods)) {
    if (item.class === "read") continue
    assert.equal(effectFor(item, "read-only"), "deny", name)
    if (name.startsWith("mcp:")) assert.notEqual(effectFor(item, "all"), "deny", name)
    else assert.equal(effectFor(item, "ask-changes"), "ask", name)
  }
  const readOnlyRules = rulesFor(manifest, "read-only", ["work", "personal"])
  for (const action of ["github.api", "github.commit_comment", "github.commit_pr_review", "github.commit_pr_merge"]) {
    assert.equal(readOnlyRules.find((rule) => rule.action === action && rule.resource === "*")?.effect, "deny", action)
  }
  for (const method of ["plan_comment", "plan_pr_review", "plan_api"]) {
    assert.equal(effectFor(manifest.methods[method]!, "read-only"), "allow", method)
  }
  const strict = setup({ strictRepositories: true })
  const directDenied = await run(strict.runtime, "api", { method: "POST", path: "/repos/example/work/issues", body: { title: "Not allowed" } }, "personal").then(
    (answer) => ({ rejected: false as const, answer }),
    (error: unknown) => ({ rejected: true as const, error }),
  )
  assert.equal(directDenied.rejected, true)
  assert.ok(directDenied.error instanceof SourceError && directDenied.error.code === "PLAN_INVALID")
  assert.equal(strict.fake.calls.filter((call) => call.startsWith("POST /repos/example/work/issues")).length, 0)
})

test("a feed continues, lists a late notification once and does not overlap it on the next page", async () => {
  const fake = createFakeGitHub()
  let firstNotifications = true
  const late = {
    id: "late-1",
    updated_at: "2026-11-25T07:00:00Z",
    reason: "mention",
    unread: true,
    subject: { type: "Discussion", title: "A late notification" },
    repository: { full_name: "example/work", html_url: "https://github.com/example/work" },
  }
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const response = await fake.fetch(url, init)
    if (!url.includes("/notifications") || (init.method ?? "GET") !== "GET") return response
    if (firstNotifications) {
      firstNotifications = false
      return response
    }
    const data = (await response.clone().json()) as unknown[]
    return new Response(JSON.stringify([...data, late]), { status: 200, headers: { "content-type": "application/json" } })
  }
  const provider = createProvider({ deviceSignIn: true, fetch })
  const read = (input: Record<string, unknown>) => {
    const parsed = parseEventsListInput(input)
    if (!parsed.ok) throw new Error(parsed.problems.join("; "))
    return provider.page({
      credential: work,
      request: { alias: "work", login: work.login, request: parsed.value, now: NOW, service: "GitHub" },
    })
  }
  const first = await read({ since: "2026-11-01T00:00:00.000Z", limit: 2 })
  assert.equal(first.more, true)
  assert.equal(first.events.length, 2)
  const second = await read({ cursor: first.cursor, limit: 10 })
  const secondIds = second.events.map((event) => event.external_id)
  assert.ok(secondIds.includes("notification:late-1@2026-11-25T07:00:00.000Z"), secondIds.join(", "))
  const third = await read({ cursor: second.cursor, limit: 10 })
  const listed = [...first.events, ...second.events, ...third.events].map((event) => event.external_id)
  assert.equal(new Set(listed).size, listed.length)
  assert.equal(listed.filter((id) => id.startsWith("notification:late-1@")).length, 1)
})

test("a malformed or foreign cursor is refused with a restart step and a revoked account is NEEDS_SIGN_IN", async () => {
  const { fake, runtime } = setup()
  for (const cursor of ["not-a-cursor", Buffer.from(JSON.stringify({ v: 2, s: "github", b: "0000000000000000" })).toString("base64url")]) {
    await assert.rejects(
      () => run(runtime, "events_list", { cursor }, "work"),
      (error: unknown) => error instanceof SourceError && error.code === "CURSOR_INVALID" && /start again/i.test(error.message),
    )
  }
  const page = (await run(runtime, "events_list", { since: "2026-11-01T00:00:00.000Z" }, "work")) as { cursor: string }
  fake.revoke("ana-work")
  await assert.rejects(
    () => run(runtime, "events_list", { cursor: page.cursor }, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "NEEDS_SIGN_IN",
  )
})

test("the presentation fixture covers neutral, alternate brands, requested versus granted scopes and a wrong account", () => {
  const capabilities = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).capabilities as unknown
  const raw = JSON.parse(readFileSync(new URL("../../presentation.v1.json", import.meta.url), "utf8")) as unknown
  const presentation = parsePresentation(raw, capabilities)
  assert.equal(presentation.provider.id, manifest.plugin.name)
  const bytes = readFileSync(new URL("../../assets/icon-128.png", import.meta.url))
  const providerIcon = `data:image/png;base64,${bytes.toString("base64")}`
  interface Target {
    readonly host: string
    readonly subject: string
    readonly workspace: string
    readonly provider: string
    readonly alias: string
    readonly attempt: string
  }
  const fixture = JSON.parse(readFileSync(new URL("../../fixtures/presentation.json", import.meta.url), "utf8")) as {
    readonly neutral: { readonly stage: "review" | "waiting"; readonly account: string; readonly scopes: readonly string[] }
    readonly brands: readonly { readonly name: string; readonly accent: string; readonly stage: "review" | "waiting" }[]
    readonly target: Target
    readonly observation: { readonly target: Target; readonly state: "ready"; readonly grantedScopes: readonly string[] }
    readonly wrongAccount: { readonly target: Target; readonly state: "ready"; readonly grantedScopes: readonly string[] }
  }

  const neutral = connectionView({ presentation, providerIcon, stage: fixture.neutral.stage, scopes: fixture.neutral.scopes, account: fixture.neutral.account })
  assert.equal(neutral.stage, "review")
  assert.equal(neutral.accountLabel, "GitHub account")
  assert.equal(neutral.access.find((entry) => entry.scope === "repo")?.description, "Allow broad access to public and private repositories, including reading and changing code.")
  assert.equal(neutral.access.find((entry) => entry.scope === "read:user")?.description, "read:user")
  const neutralPage = connectionPage({ presentation, providerIcon, stage: fixture.neutral.stage, scopes: fixture.neutral.scopes })
  assert.ok(neutralPage.includes("Check the GitHub host and repositories"))
  assert.ok(neutralPage.includes("Requested access (3)"))
  assert.ok(neutralPage.includes("read:user"))
  for (const brand of fixture.brands) {
    const page = connectionPage({ presentation, providerIcon, stage: brand.stage, brand: { name: brand.name, accent: brand.accent } })
    assert.ok(page.includes(brand.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")), brand.name)
    assert.ok(page.includes(brand.accent), brand.name)
    assert.ok(!neutralPage.includes(brand.name), brand.name)
    const view = connectionView({ presentation, providerIcon, stage: brand.stage, brand: { name: brand.name, accent: brand.accent } })
    assert.equal(view.stage, brand.stage)
  }

  const connected = connectionView({
    presentation,
    providerIcon,
    stage: "connected",
    target: fixture.target,
    observation: fixture.observation,
  })
  assert.equal(connected.stage, "connected")
  assert.deepEqual(connected.access.map((entry) => entry.scope), ["repo", "read:user"])
  assert.equal(connected.access.some((entry) => entry.scope === "read:org"), false)

  const wrong = connectionView({
    presentation,
    providerIcon,
    stage: "connected",
    target: fixture.target,
    observation: fixture.wrongAccount,
    account: "ana-personal",
  })
  assert.equal(wrong.stage, "failed")
  assert.equal(wrong.account, undefined)
  assert.equal(wrong.access.length, 0)

  const changedAlias = connectionView({
    presentation,
    providerIcon,
    stage: "connected",
    target: fixture.target,
    observation: {
      ...fixture.observation,
      target: { ...fixture.observation.target, alias: "personal" },
    },
  })
  assert.equal(changedAlias.stage, "failed")
  assert.equal(changedAlias.account, undefined)

  for (const stage of ["waiting", "received", "cancelled", "expired", "unavailable"] as const) {
    const view = connectionView({ presentation, providerIcon, stage })
    assert.equal(view.stage, stage === "received" ? "received" : stage)
  }
  assert.equal(connectionView({ presentation, providerIcon, stage: "received" }).stage, "received")
  const pending = connectionView({ presentation, providerIcon, stage: "connected", target: fixture.target })
  assert.equal(pending.stage, "verifying")
})

const eventSince = "2026-11-01T00:00:00.000Z"

function bindingKinds(binding: ActionEventBinding): string[] {
  const kinds: string[] = []
  if (typeof binding.kind === "string") kinds.push(binding.kind)
  else if (Array.isArray(binding.kind)) kinds.push(...binding.kind)
  if (Array.isArray(binding.kinds)) kinds.push(...binding.kinds)
  return kinds
}

test("events_list emits issue, pr, commit and notification kinds with their bounded ids", async () => {
  const page = (await run(runtimeFor(), "events_list", { since: eventSince }, "work")) as { events: { kind: string; ids?: Record<string, unknown> }[] }
  const byKind = Object.fromEntries(page.events.map((event) => [event.kind, event]))
  assert.deepEqual(page.events.map((event) => event.kind).sort(), ["commit", "event", "issue", "pr"])
  assert.deepEqual(byKind["issue"]?.ids, { owner: "example", repo: "work", number: 7 })
  assert.deepEqual(byKind["pr"]?.ids, { owner: "example", repo: "work", number: 8 })
  assert.deepEqual(byKind["commit"]?.ids, { owner: "example", repo: "work", sha: "1a2b3c4d5e6f" })
  assert.deepEqual(byKind["event"]?.ids, { threadId: "101", owner: "example", repo: "work" })
})

test("events_list and notifications link issues, pull requests, commits and notifications to the exact item", async () => {
  const runtime = runtimeFor()
  const page = (await run(runtime, "events_list", { since: eventSince }, "work")) as { events: { kind: string; url: string | null; ids?: Record<string, unknown> }[] }
  const byKind = Object.fromEntries(page.events.map((event) => [event.kind, event]))
  assert.equal(byKind["issue"]?.url, "https://github.com/example/work/issues/7")
  assert.equal(byKind["pr"]?.url, "https://github.com/example/work/pull/8")
  const sha = String(byKind["commit"]?.ids?.["sha"])
  assert.equal(byKind["commit"]?.url, `https://github.com/example/work/commit/${sha}`)

  const inbox = (await run(runtime, "notifications", { source: "github" }, "work")) as { data: { items: { id: string; url?: string }[] } }
  const byId = Object.fromEntries(inbox.data.items.map((item) => [item.id, item]))
  assert.equal(byId["102"]?.url, "https://github.com/example/work/issues/7")
})

test("every appliesTo.events mapping names emitted kinds and ids the action input declares", async () => {
  const page = (await run(runtimeFor(), "events_list", { since: eventSince }, "work")) as { events: { kind: string; ids?: Record<string, unknown> }[] }
  const declared = new Set(manifest.actions.flatMap((action) => Object.keys(action.input?.properties ?? {})))
  let mapped = 0
  for (const action of manifest.actions) {
    for (const binding of action.appliesTo?.events ?? []) {
      mapped += 1
      const kinds = bindingKinds(binding)
      assert.ok(kinds.length > 0, `${action.id} names a kind`)
      assert.ok(kinds.every((kind) => kind !== "event" || action.id === "github.notification-read"), `${action.id} avoids generic event where a specific kind applies`)
      for (const [field, source] of Object.entries(binding.input)) {
        assert.ok(declared.has(field), `${action.id} maps declared field ${field}`)
        if (source.startsWith("ids.")) {
          const key = source.slice("ids.".length)
          for (const event of page.events.filter((item) => kinds.includes(item.kind))) {
            assert.ok(Object.hasOwn(event.ids ?? {}, key), `${action.id}: ${event.kind} event carries ids.${key}`)
          }
        }
      }
      if (binding.promptField !== undefined) assert.equal(Object.hasOwn(binding.input, binding.promptField), false)
    }
  }
  assert.ok(mapped >= 6, "GitHub maps its item actions")
  const comment = manifest.actions.find((action) => action.id === "github.comment")
  assert.deepEqual(comment?.appliesTo?.events, [
    { kinds: ["issue", "pr"], input: { owner: "ids.owner", repo: "ids.repo", number: "ids.number" }, promptField: "body" },
  ])
  const notificationRead = manifest.actions.find((action) => action.id === "github.notification-read")
  assert.deepEqual(notificationRead?.appliesTo?.events, [{ kind: "event", input: { threadId: "ids.threadId" } }])
  const issueUpdate = manifest.actions.find((action) => action.id === "github.issue-update")
  assert.deepEqual(issueUpdate?.appliesTo?.events, [
    { kinds: ["issue", "pr"], input: { owner: "ids.owner", repo: "ids.repo", number: "ids.number" } },
  ])
  const assign = manifest.actions.find((action) => action.id === "github.assign")
  assert.deepEqual(assign?.appliesTo?.events, [
    { kinds: ["issue", "pr"], input: { owner: "ids.owner", repo: "ids.repo", number: "ids.number" } },
  ])
  const automerge = manifest.actions.find((action) => action.id === "github.pr-automerge")
  assert.deepEqual(automerge?.appliesTo?.events, [
    { kind: "pr", input: { owner: "ids.owner", repo: "ids.repo", number: "ids.number" }, promptField: "message" },
  ])
})

test("unhosted status, events and probe claim no verified issuer, person, project or grant", async () => {
  const runtime = runtimeFor()
  const forbidden = new Set(["issuer", "issuer_verified", "principal", "person", "project", "project_id", "grant", "grants", "verified"])
  const page = (await run(runtime, "events_list", { since: eventSince }, "work")) as Record<string, unknown>
  const status = (await run(runtime, "status", {}, "work")) as Record<string, unknown>
  const probe = (await run(runtime, "probe", {}, "work")) as Record<string, unknown>
  const walk = (held: unknown, path: string): void => {
    if (Array.isArray(held)) {
      for (const [index, item] of held.entries()) walk(item, `${path}[${index}]`)
      return
    }
    if (typeof held !== "object" || held === null) return
    for (const [key, value] of Object.entries(held as Record<string, unknown>)) {
      assert.equal(forbidden.has(key), false, `${path}.${key} claims verified authority`)
      walk(value, `${path}.${key}`)
    }
  }
  walk({ page, status, probe }, "")
})
