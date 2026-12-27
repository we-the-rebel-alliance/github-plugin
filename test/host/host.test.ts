import assert from "node:assert/strict"
import { test } from "node:test"
import { assertHost, hostTestStatus, missingHostApis } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../../src/manifest.ts"

const context = (version: string, options: Record<string, unknown> = {}) => ({ app: { version }, options })

test("the exact supported host starts the plugin and reports it untested pending binary proof", () => {
  const status = assertHost(context("2.6.7"), manifest)
  assert.deepEqual(status, hostTestStatus(context("2.6.7"), manifest))
  assert.equal(status.version, "2.6.7")
  assert.equal(status.range, "2.6.7")
  assert.equal(status.tested, false)
  assert.deepEqual(status.testedOn, [])
  assert.match(status.note ?? "", /has not been recorded as tested yet/)
})

test("every other host starts and reports untested status, naming the supported target", () => {
  for (const version of ["2.5.1", "2.6.4", "2.6.6", "2.7.0"]) {
    const status = assertHost(context(version), manifest)
    assert.equal(status.version, version, version)
    assert.equal(status.tested, false, version)
    assert.match(status.note ?? "", new RegExp(`OpenCode ${version.replaceAll(".", "\\.")} is untested`), version)
    assert.match(status.note ?? "", /supported target 2\.6\.7/, version)
  }
})

test("allowUntestedHost cannot widen the tested list and changes only the plugin option", () => {
  for (const value of [true, false]) {
    const status = assertHost(context("2.7.0", { allowUntestedHost: value }), manifest)
    assert.equal(status.tested, false)
    assert.match(status.note ?? "", /untested/)
  }
})

test("only a missing required API refuses, with UNAVAILABLE naming every missing API", () => {
  const partial = { app: { version: "2.6.7" }, tool: { transform() {} }, permission: { assert() {} } }
  const missing = missingHostApis(partial)
  assert.ok(missing.length > 0)
  assert.ok(missing.includes("ctx.agent.list"))
  assert.ok(missing.includes("ctx.rpc.register"))
  assert.throws(
    () => assertHost(partial, manifest),
    (error: unknown) => error instanceof Error && /^UNAVAILABLE: github needs /.test(error.message) && error.message.includes("ctx.agent.list") && error.message.includes("Next step: "),
  )
})
