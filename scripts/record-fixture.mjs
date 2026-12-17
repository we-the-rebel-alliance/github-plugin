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
import { NOW } from "../test/support/github-fake.ts"
import { recordAction, runtimeFor, run } from "../test/support/runtime.ts"

const runtime = runtimeFor()
const activitySource = manifest.sources.find((item) => item.id === "github.activity")
const issuesSource = manifest.sources.find((item) => item.id === "github.issues")
if (activitySource === undefined || issuesSource === undefined) throw new Error("the manifest does not declare both GitHub sources")
const sourceName = typeof activitySource.input?.source === "string" ? activitySource.input.source : activitySource.id
const since = "2026-11-01T00:00:00.000Z"

/** The api action's input: one write, as a person would confirm it. */
const apiWrite = { method: "POST", path: "/repos/example/work/issues", body: { title: "A test issue" } }
/** The plan input T1 replays for the action, and the read input it refuses for the api method itself. */
const rpcInputs = { api: { method: "GET", path: "/repos/example/work" }, plan_api: apiWrite, plan_revoke: {} }
const actions = []
for (const action of manifest.actions) {
  const targetRuntime = action.id === "github.revoke" ? runtimeFor() : runtime
  actions.push(await recordAction(targetRuntime, action, action.id === "github.revoke" ? {} : apiWrite))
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
const sent = []
const status = await run(runtime, "status", {}, "work", sent)
// One change, so the fixture names every event the manifest declares: changed after the write, status and account from
// the status read.
await run(runtime, "api", { method: "POST", path: "/repos/example/work/issues", body: { title: "A test issue" } }, "work", sent)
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
