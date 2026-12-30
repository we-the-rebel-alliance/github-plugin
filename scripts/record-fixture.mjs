// Rewrites fixtures/conformance.json from the fake GitHub behind test/support.
//
//   npm run fixtures
//
// The fake is deterministic and answers two invented accounts, work and personal. The commands the plugin sends are
// recorded as answers only, never as requests, and nothing here carries a credential. `npx plugin-kit record` then
// redacts the file and checks it, so the committed fixture is the one the conformance kit reads.
import { mkdirSync, writeFileSync } from "node:fs"
import { generateKeyPairSync } from "node:crypto"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifest, packageName } from "../src/manifest.ts"
import { handlersFor } from "../src/handlers/index.ts"
import { NOW } from "../test/support/github-fake.ts"
import { callFor, recordAction, runtimeFor, run } from "../test/support/runtime.ts"

const runtime = runtimeFor()
const activitySource = manifest.sources.find((item) => item.id === "github.activity")
const issuesSource = manifest.sources.find((item) => item.id === "github.issues")
const pullsSource = manifest.sources.find((item) => item.id === "github.pulls")
const notificationsSource = manifest.sources.find((item) => item.id === "github.notifications")
if (activitySource === undefined || issuesSource === undefined || pullsSource === undefined || notificationsSource === undefined) {
  throw new Error("the manifest does not declare every GitHub source")
}
const sourceName = typeof activitySource.input?.source === "string" ? activitySource.input.source : activitySource.id
const since = "2026-11-01T00:00:00.000Z"

/** The api action's input: one write, as a person would confirm it. */
const apiWrite = { method: "POST", path: "/repos/example/work/issues", body: { title: "A test issue" } }

/** One replayable input per action, so every preview answers a plan the commit can run. */
const ACTION_INPUTS = {
  "github.api": apiWrite,
  "github.revoke": {},
  "github.comment": { owner: "example", repo: "work", number: 7, body: "The runbook is linked from the issue." },
  "github.issue-create": { owner: "example", repo: "work", title: "A test issue", body: "Opened by a test.", labels: ["ops"] },
  "github.issue-update": { owner: "example", repo: "work", number: 7, state: "closed" },
  "github.pr-review": { owner: "example", repo: "work", number: 8, event: "APPROVE", body: "Reads well." },
  "github.pr-merge": { owner: "example", repo: "work", number: 8, method: "squash" },
  "github.pr-create": { owner: "example", repo: "work", title: "Retry the webhook delivery", head: "queue-retry", base: "main" },
  "github.label-add": { owner: "example", repo: "work", number: 7, labels: ["ops"] },
  "github.notification-read": { threadId: "101" },
  "github.pr-automerge": { owner: "example", repo: "work", number: 8, method: "squash" },
  "github.assign": { owner: "example", repo: "work", number: 7, assignees: ["ana-work"], operation: "add" },
  "github.branch-create": { owner: "example", repo: "work", name: "release/v1", sha: "1a2b3c4d5e6f" },
  "github.workflow-dispatch": { owner: "example", repo: "work", workflow: "ci.yml", ref: "main", inputs: { release: "v1" } },
  "github.release-create": { owner: "example", repo: "work", tag: "v1.2.0", name: "Retry release", body: "Notes.", draft: false },
  "github.pr-update": { owner: "example", repo: "work", number: 8, title: "Retry the webhook delivery again" },
  "github.issue-close": { owner: "example", repo: "work", number: 7, reason: "completed" },
  "github.pr-reviewer-request": { owner: "example", repo: "work", number: 8, reviewers: ["ana-work"] },
}

/** The plan input T1 replays for each action, and the read input it refuses for the api method itself. */
const rpcInputs = { api: { method: "GET", path: "/repos/example/work" } }
for (const action of manifest.actions) rpcInputs[action.preview] = ACTION_INPUTS[action.id]

const actions = []
for (const action of manifest.actions) {
  const input = ACTION_INPUTS[action.id]
  if (input === undefined) throw new Error(`no recorded input for ${action.id}`)
  const targetRuntime = action.id === "github.revoke" ? runtimeFor() : runtime
  actions.push(await recordAction(targetRuntime, action, input))
}

const page = (account, input) => run(runtime, "events_list", { source: sourceName, ...input }, account)

const workPage = await page("work", { since })
const personalPage = await page("personal", { since })
const emptyPage = await page("work", { since: "2026-11-24T00:00:00.000Z" })

async function refusal(account, input) {
  try {
    await page(account, input)
  } catch (error) {
    if (error instanceof Error) return error.message
    throw error
  }
  throw new Error("expected a refusal")
}

const cursorRefusal = await refusal("personal", { cursor: workPage.cursor })
const sourceRefusal = await refusal("work", { source: "other" })

const probe = await run(runtime, "probe", { source: sourceName }, "work")
const issues = await run(runtime, "issues", { source: "github", owner: "example", repo: "work", state: "all", kind: "both", limit: 50 }, "work")
const pulls = await run(runtime, "issues", { kind: "pull_requests", owner: "example", repo: "work", state: "all", limit: 50 }, "work")
const inbox = await run(runtime, "notifications", { source: "github", limit: 20 }, "work")
const releases = await run(runtime, "releases", { source: "github", owner: "example", repo: "work", limit: 50 }, "work")
const runs = await run(runtime, "runs", { source: "github", owner: "example", repo: "work", limit: 50 }, "work")
const workflows = await run(runtime, "workflows", { source: "github", owner: "example", repo: "work", limit: 50 }, "work")
const repos = await run(runtime, "repos", { source: "github", limit: 50 }, "work")
const sent = []
const status = await run(runtime, "status", {}, "work", sent)
// One change, so the fixture names every event the manifest declares: changed after the write, status and account from
// the status read. Direct api writes are refused, so the write goes through the reviewed plan and commit.
const apiTable = handlersFor(runtime)
const apiPlan = await apiTable["plan_api"].run(apiWrite, callFor("work"))
await apiTable["commit_api"].run({}, { ...callFor("work", sent), plan: apiPlan })
const emitted = [...new Set(sent.map((item) => item.event))]

// One non-local action proves the grant verifier: a valid grant and #40's four refusals. The key is the fixture's own,
// never a credential, and the claims bind one recorded tool input.
const action = manifest.actions.find((item) => item.id === "github.api")
if (action === undefined) throw new Error("the manifest does not declare github.api")
const grantInput = apiWrite
// A fresh host key for this recording, never committed: the fixture carries the public key and the signed cases only.
const { privateKey: key, publicKey } = generateKeyPairSync("ed25519")
const publicPem = publicKey.export({ type: "spki", format: "pem" })
const audience = packageName
const consumer = "consumer:github"
const manifestHash = `sha256:${"a".repeat(64)}`
const now = 1800000000
const base = { key, kid: "host_2026_12", audience, consumer, capability: action.commit, account: "work", act: action.id, manifest: manifestHash, cfm: true }
const token = signGrant({ ...base, input: grantInput, iat: now - 5, exp: now + 55, jti: "github_valid_1" })
const request = {
  act: action.id,
  actions: { [action.id]: "required" },
  audience,
  consumer,
  capability: action.commit,
  account: "work",
  scope: {},
  manifest: manifestHash,
  now,
}
const grants = {
  publicKey: publicPem,
  cases: [
    { name: "valid", token, input: grantInput, request, store: { used: [] }, expect: { ok: true } },
    {
      name: "wrong audience",
      token: signGrant({ ...base, audience: "@we-the-rebel-alliance/other-plugin", input: grantInput, iat: now - 5, exp: now + 55, jti: "github_wrong_aud_1" }),
      input: grantInput,
      request,
      store: { used: [] },
      expect: { ok: false, code: "GRANT_AUDIENCE_MISMATCH" },
    },
    {
      name: "replayed",
      token,
      input: grantInput,
      request,
      store: { used: ["github_valid_1"] },
      expect: { ok: false, code: "GRANT_REPLAYED" },
    },
    {
      name: "expired",
      token: signGrant({ ...base, input: grantInput, iat: 1799999000, exp: 1799999060, jti: "github_expired_1" }),
      input: grantInput,
      request,
      store: { used: [] },
      expect: { ok: false, code: "GRANT_EXPIRED" },
    },
    {
      name: "digest mismatch",
      token: signGrant({ ...base, input: { method: "POST", path: "/repos/example/other/issues", body: { title: "Another test issue" } }, iat: now - 5, exp: now + 55, jti: "github_digest_1" }),
      input: grantInput,
      request,
      store: { used: [] },
      expect: { ok: false, code: "GRANT_DIGEST_MISMATCH" },
    },
  ],
}

const fixture = {
  plugin: packageName,
  namespace: manifest.plugin.summary,
  accounts: {
    real: true,
    aliases: ["work", "personal"],
    required: { method: "events_list", code: "ACCOUNT_REQUIRED" },
    unknown: { method: "events_list", account: "nobodyhere", code: "ACCOUNT_UNKNOWN" },
    cursors: [{ method: "events_list", account: "work", other: "personal", code: "CURSOR_INVALID" }],
    ownerSwap: {
      method: "events_list",
      account: "work",
      previousOwner: "github:4242001",
      nextOwner: "github:9999003",
      code: "CURSOR_INVALID",
    },
    isolation: {
      method: "events_list",
      first: "work",
      second: "personal",
      isolated: true,
    },
  },
  sources: {
    [activitySource.id]: {
      cases: [
        { name: "a work page", input: { source: sourceName, account: "work", since }, expect: "page", answer: workPage },
        { name: "a personal page", input: { source: sourceName, account: "personal", since }, expect: "page", answer: personalPage },
        { name: "an empty window", input: { source: sourceName, account: "work", since: "2026-11-24T00:00:00.000Z" }, expect: "empty", answer: emptyPage },
        {
          name: "another account's cursor is refused",
          input: { source: sourceName, account: "personal", cursor: workPage.cursor },
          expect: "CURSOR_INVALID",
          refuses: cursorRefusal,
        },
        { name: "an unknown source is refused", input: { source: "other", account: "work" }, expect: "SOURCE_UNKNOWN", refuses: sourceRefusal },
      ],
      probe: { input: { source: sourceName, account: "work" }, answer: probe },
      atomicPages: { reason: "one page merges four provider reads under one cut, so a page is not one provider request" },
    },
    [issuesSource.id]: {
      snapshot: {
        input: { source: "github", account: "work", owner: "example", repo: "work", state: "all", kind: "both", limit: 50 },
        answer: issues,
      },
      probe: { input: { source: "github", account: "work" }, answer: probe },
    },
    [pullsSource.id]: {
      snapshot: {
        input: { kind: "pull_requests", account: "work", owner: "example", repo: "work", state: "all", limit: 50 },
        answer: pulls,
      },
      probe: { input: { source: "github", account: "work" }, answer: probe },
    },
    [notificationsSource.id]: {
      snapshot: {
        input: { source: "github", account: "work", limit: 20 },
        answer: inbox,
      },
      probe: { input: { source: "github", account: "work" }, answer: probe },
    },
    "github.releases": {
      snapshot: {
        input: { source: "github", account: "work", owner: "example", repo: "work", limit: 50 },
        answer: releases,
      },
      probe: { input: { source: "github", account: "work" }, answer: probe },
    },
    "github.runs": {
      snapshot: {
        input: { source: "github", account: "work", owner: "example", repo: "work", limit: 50 },
        answer: runs,
      },
      probe: { input: { source: "github", account: "work" }, answer: probe },
    },
    "github.workflows": {
      snapshot: {
        input: { source: "github", account: "work", owner: "example", repo: "work", limit: 50 },
        answer: workflows,
      },
      probe: { input: { source: "github", account: "work" }, answer: probe },
    },
    "github.repos": {
      snapshot: {
        input: { source: "github", account: "work", limit: 50 },
        answer: repos,
      },
      probe: { input: { source: "github", account: "work" }, answer: probe },
    },
  },
  events: { emitted, status },
  actions,
  grants,
  // Every action's preview is replayed by T1, so each commit reaches the register's grant check instead of an input
  // refusal. `api` is the one non-read method that is not an action commit.
  rpc: { inputs: rpcInputs },
}

mkdirSync("fixtures", { recursive: true })
writeFileSync("fixtures/conformance.json", `${JSON.stringify(fixture, null, 2)}\n`)
console.log(`recorded fixtures/conformance.json for ${packageName} at ${new Date(NOW).toISOString()}`)
