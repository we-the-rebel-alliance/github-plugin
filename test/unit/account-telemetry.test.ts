// The account events of the contract's envelope (contract §19): every status list goes to the one recorder the plugin
// builds, so an account that signs in, signs out or needs sign-in writes its event once, and a repeated state writes
// nothing.
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { createAccountTelemetry, type AccountTelemetry } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { createEventLog, type TelemetryEvent } from "@we-the-rebel-alliance/plugin-contract/telemetry"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"
import { callFor, fakeAccounts, run, runtimeFor, type Sent } from "../support/runtime.ts"

const temp = mkdtempSync(join(tmpdir(), "github-account-telemetry-"))
after(() => rmSync(temp, { recursive: true, force: true }))

let logs = 0

/** A recorder on its own log, as `setup` builds the plugin's one recorder. */
function recorder(): { readonly telemetry: AccountTelemetry; readonly path: string } {
  const path = join(temp, `events-${++logs}.jsonl`)
  return { telemetry: createAccountTelemetry(manifest, { path, version }), path }
}

function events(path: string): TelemetryEvent[] {
  return createEventLog({ path }).read()
}

function named(event: TelemetryEvent): unknown[] {
  return [event.type, event.data["account"], event.data["state"]]
}

test("a status that changes an account writes its one event, and a repeated status writes none", async () => {
  const { telemetry, path } = recorder()
  const runtime = runtimeFor({ missing: ["personal"], overrides: { accountEvents: telemetry } })

  await run(runtime, "status", {}, "work")
  assert.deepEqual(events(path).map(named), [
    ["account.signed_in@1", "work", "ready"],
    ["account.needs_sign_in@1", "personal", "needs_sign_in"],
  ])

  await run(runtime, "status", {}, "work")
  assert.equal(events(path).length, 2, "the unchanged status wrote no new event")
})

test("a ready account that needs sign-in writes its sign-out event", async () => {
  const base = fakeAccounts()
  let expired = false
  const { telemetry, path } = recorder()
  const runtime = runtimeFor({
    overrides: {
      accounts: {
        ...base,
        state: async (alias: string) =>
          expired && alias === "personal" ? { state: "needs_sign_in", reason: "The sign-in expired." } : base.state(alias),
      },
      accountEvents: telemetry,
    },
  })

  await run(runtime, "status", {}, "work")
  expired = true
  await run(runtime, "status", {}, "work")

  assert.deepEqual(events(path).map(named), [
    ["account.signed_in@1", "work", "ready"],
    ["account.signed_in@1", "personal", "ready"],
    ["account.signed_out@1", "personal", "needs_sign_in"],
  ])
})

test("an alias in error writes no account event", async () => {
  const base = fakeAccounts()
  const { telemetry, path } = recorder()
  const runtime = runtimeFor({
    overrides: {
      accounts: { ...base, state: async () => ({ state: "error", reason: "the connection failed" }) },
      accountEvents: telemetry,
    },
  })

  await run(runtime, "status", {}, "work")
  assert.deepEqual(events(path), [])
})

test("a status carries the call's trace context into its account events", async () => {
  const { telemetry, path } = recorder()
  const runtime = runtimeFor({ missing: ["personal"], overrides: { accountEvents: telemetry } })
  const handler = handlersFor(runtime)["status"]
  assert.ok(handler !== undefined, "the handler table has status")
  const call = { ...callFor("work"), tracestate: "vendor=value" }

  await handler.run({}, call)
  const written = events(path)
  assert.equal(written.length, 2)
  for (const event of written) {
    assert.equal(event.traceparent, call.traceparent)
    assert.equal(event.tracestate, "vendor=value")
  }
})

test("a server that reconnects writes no further account event and no nudge, and status says to ask again", async () => {
  const base = fakeAccounts()
  let connecting = false
  const { telemetry, path } = recorder()
  const runtime = runtimeFor({
    overrides: {
      accounts: {
        ...base,
        state: async (alias: string) => (connecting && alias === "work" ? { state: "error", reason: "the server is still connecting" } : base.state(alias)),
      },
      accountEvents: telemetry,
    },
  })
  await run(runtime, "status", {}, "work")
  const before = events(path).length
  const sent: Sent[] = []
  connecting = true
  const answer = (await run(runtime, "status", {}, "work", sent)) as Record<string, unknown>
  assert.deepEqual([answer["state"], answer["nextStep"]], ["error", "Ask again in a few seconds."])
  connecting = false
  assert.equal(((await run(runtime, "status", {}, "work", sent)) as Record<string, unknown>)["state"], "ready")
  assert.equal(events(path).length, before)
  assert.deepEqual(sent, [])
})
