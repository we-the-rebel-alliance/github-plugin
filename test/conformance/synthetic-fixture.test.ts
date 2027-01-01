// Programmatic synthetic GitHub provider fixture tests: pinned factory identity and negative controls, every
// declared action and raw MCP tool, exact target-bearing state transitions, permission fresh decisions, plan replay,
// uncertain failures, activity cursors across restart and host-only account writes, all on a model-free host.
import assert from "node:assert/strict"
import { test, after, before } from "node:test"
import { fileURLToPath } from "node:url"
import { isTrustedSyntheticFixture, syntheticProviderFixture } from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"
import { createFixture, syntheticFixtureControl } from "./synthetic-fixture.ts"
import {
  callFixtureRpc,
  FixtureRuntime,
  loadObservedFactory,
  openFixtureHost,
  packFixtureEntry,
  type FixtureHostWorld,
  type ObservedFactory,
  type ObservedFixture,
} from "../support/synthetic-fixture-host.ts"

const root = fileURLToPath(new URL("../../", import.meta.url))
const ALLOW_ALL: readonly Readonly<Record<string, unknown>>[] = [{ action: "*", resource: "*", effect: "allow" }]
const askRule = (commit: string): readonly Readonly<Record<string, unknown>>[] => [
  { action: `github.${commit}`, resource: "*", effect: "ask" },
]

let probe: ObservedFactory
let observed: ObservedFixture
let packed: Awaited<ReturnType<typeof packFixtureEntry>>

before(async () => {
  probe = await loadObservedFactory()
  observed = probe.observe(createFixture(probe.factory))
  packed = await packFixtureEntry(root)
})

after(async () => {
  probe.cleanup()
  await packed.cleanup()
})

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value)
}

const clone = <T>(value: T): T => structuredClone(value)

interface Transition {
  readonly path: readonly string[]
  readonly identity?: Readonly<Record<string, unknown>>
  readonly before?: unknown
  readonly after?: unknown
}

function stateAt(rootValue: unknown, path: readonly string[]): { present: boolean; value: unknown } {
  let current = rootValue
  for (const key of path) {
    if (typeof current !== "object" || current === null || Array.isArray(current) || !Object.hasOwn(current, key)) return { present: false, value: undefined }
    current = (current as Record<string, unknown>)[key]
  }
  return { present: true, value: current }
}

function withoutPath(value: unknown, path: readonly string[]): unknown {
  if (path.length === 0) return null
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value
  const record = value as Record<string, unknown>
  const head = path[0]!
  const rest = path.slice(1)
  if (!Object.hasOwn(record, head)) return value
  if (rest.length === 0) {
    const copy = { ...record }
    delete copy[head]
    return copy
  }
  return { ...record, [head]: withoutPath(record[head], rest) }
}

function matchesIdentity(entity: unknown, identity: Readonly<Record<string, unknown>>): boolean {
  if (typeof entity !== "object" || entity === null || Array.isArray(entity)) return false
  return Object.entries(identity).every(([key, expected]) => Object.hasOwn(entity, key) && stable((entity as Record<string, unknown>)[key]) === stable(expected))
}

function locate(rootValue: unknown, path: readonly string[], identity: Readonly<Record<string, unknown>>) {
  const at = stateAt(rootValue, path)
  if (!at.present) return { shape: "missing" as const, matches: [] as unknown[], remainder: undefined }
  if (Array.isArray(at.value)) {
    const matches: unknown[] = []
    const remainder: unknown[] = []
    for (const entry of at.value) {
      if (matchesIdentity(entry, identity)) matches.push(entry)
      else remainder.push(entry)
    }
    return { shape: "array" as const, matches, remainder }
  }
  if (typeof at.value === "object" && at.value !== null && !Array.isArray(at.value)) {
    if (matchesIdentity(at.value, identity)) return { shape: "direct" as const, matches: [at.value], remainder: null }
    const matches: unknown[] = []
    const remainder: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(at.value as Record<string, unknown>)) {
      if (matchesIdentity(entry, identity)) matches.push(entry)
      else remainder[key] = entry
    }
    return { shape: "object" as const, matches, remainder }
  }
  return { shape: "other" as const, matches: [] as unknown[], remainder: at.value }
}

function assertTransition(beforeValue: unknown, afterValue: unknown, expected: Readonly<Record<string, unknown>>, label: string): void {
  const transition = expected.state as Transition
  assert.notEqual(stable(beforeValue), stable(afterValue), `${label}: state must change`)
  assert.equal(stable(withoutPath(beforeValue, transition.path)), stable(withoutPath(afterValue, transition.path)), `${label}: state outside the declared path changed`)
  const hasBefore = Object.hasOwn(transition, "before")
  const hasAfter = Object.hasOwn(transition, "after")
  if (transition.identity === undefined) {
    const beforeAt = stateAt(beforeValue, transition.path)
    const afterAt = stateAt(afterValue, transition.path)
    assert.equal(beforeAt.present, hasBefore, `${label}: before presence at ${JSON.stringify(transition.path)}`)
    if (hasBefore) assert.equal(stable(beforeAt.value), stable(transition.before), `${label}: exact before state`)
    assert.equal(afterAt.present, hasAfter, `${label}: after presence at ${JSON.stringify(transition.path)}`)
    if (hasAfter) assert.equal(stable(afterAt.value), stable(transition.after), `${label}: exact after state`)
    return
  }
  const beforeLocation = locate(beforeValue, transition.path, transition.identity)
  const afterLocation = locate(afterValue, transition.path, transition.identity)
  assert.notEqual(beforeLocation.shape, "missing", `${label}: target collection missing before`)
  assert.notEqual(afterLocation.shape, "missing", `${label}: target collection missing after`)
  assert.equal(beforeLocation.shape, afterLocation.shape, `${label}: collection shape changed`)
  assert.equal(stable(beforeLocation.remainder), stable(afterLocation.remainder), `${label}: unrelated collection entries changed`)
  assert.equal(beforeLocation.matches.length, hasBefore ? 1 : 0, `${label}: before entity matches`)
  if (hasBefore) assert.equal(stable(beforeLocation.matches[0]), stable(transition.before), `${label}: exact before entity`)
  assert.equal(afterLocation.matches.length, hasAfter ? 1 : 0, `${label}: after entity matches`)
  if (hasAfter) assert.equal(stable(afterLocation.matches[0]), stable(transition.after), `${label}: exact after entity`)
}

function assertEffect(delta: readonly unknown[], expected: Readonly<Record<string, unknown>>, label: string): void {
  assert.equal(delta.length, 1, `${label}: exactly one recorded provider effect`)
  const effect = delta[0] as { operation?: unknown; account?: unknown; target?: string; detail?: unknown }
  assert.equal(effect.operation, expected["operation"], `${label}: effect operation`)
  assert.equal(effect.account, expected["account"], `${label}: effect account`)
  assert.equal(effect.target, expected["target"], `${label}: effect target`)
  assert.ok(effect.target === undefined || effect.target.length > 0)
  assert.ok(effect.detail === undefined || typeof effect.detail === "object", `${label}: effect detail is structured when present`)
}

function providerCommits() {
  return manifest.actions
    .filter((action) => action.commit !== "commit_revoke")
    .map((action) => ({ id: action.id, plan: action.preview, commit: action.commit }))
}

function expectedResources(method: string, alias = "work"): string[] {
  const operations = manifest.methods[method]?.operations
  return operations === undefined || operations.length === 0 ? [`${alias}:*`] : operations.map((operation) => `${alias}:${operation}`)
}

function mutatingMcpMethods(): string[] {
  return Object.entries(manifest.methods)
    .filter(([method, item]) => method.startsWith("mcp:") && item.class !== "read")
    .map(([method]) => method)
}

test("the pinned factory produces an exact frozen fixture covering every action, MCP tool and alias", () => {
  const fixture = createFixture()
  assert.equal(isTrustedSyntheticFixture(fixture), true)
  assert.equal(fixture.plugin, "github")
  assert.equal(fixture.accounts.length, 2)
  assert.deepEqual(fixture.accounts.map((account) => account.alias), ["work", "personal"])
  for (const account of fixture.accounts) {
    assert.match(account.credential ?? "", /^synthetic-/)
    assert.equal(account.profile?.["access"], "all")
  }
  assert.deepEqual(fixture.accounts.map((account) => account.credential), ["synthetic-github-work-token", "synthetic-github-personal-token"])
  assert.equal(fixture.uncertain?.method, "commit_comment")
  assert.equal(Object.isFrozen(fixture), true)
  assert.equal(Object.isFrozen(fixture.state), true)
  assert.equal(Object.isFrozen(fixture.state["repositories"]), true)

  const expectedCommits = providerCommits().map((action) => action.commit)
  const expectedMcp = mutatingMcpMethods()
  assert.equal(expectedCommits.length, 17)
  assert.equal(expectedMcp.length, 37)
  assert.deepEqual(
    Object.keys(fixture.expectedEffects).toSorted(),
    [...expectedCommits, ...expectedMcp].toSorted(),
  )
  assert.equal(Object.hasOwn(fixture.expectedEffects, "commit_revoke"), false, "the local revoke has no fake provider effect")
  assert.equal(Object.hasOwn(fixture.expectedEffects, "api"), false, "the direct read has no fake provider effect")
  assert.equal(Object.hasOwn(fixture.expectedEffects, "accounts_add"), false, "the host write has no fake provider effect")
  assert.equal(Object.hasOwn(fixture.expectedEffects, "accounts_remove"), false, "the host write has no fake provider effect")
  for (const action of manifest.actions) {
    assert.ok(Object.hasOwn(fixture.inputs, action.preview), `inputs.${action.preview}`)
  }
  assert.ok(Object.hasOwn(fixture.inputs, "api"))
  assert.ok(Object.hasOwn(fixture.inputs, "events_list"))
  assert.ok(Object.hasOwn(fixture.inputs, "probe"))
  assert.ok(Object.hasOwn(fixture.inputs, "accounts_add"))
  assert.ok(Object.hasOwn(fixture.inputs, "accounts_remove"))

  const declaredMcp = Object.keys(manifest.methods).filter((method) => method.startsWith("mcp:"))
  assert.equal(observed.serialized.mcpTools.length, declaredMcp.length)
  assert.equal(observed.serialized.mcpTools.filter((tool) => tool.mutating === true).length, 37)
  assert.deepEqual(observed.serialized.mcpTools.map((tool) => tool.name).toSorted(), declaredMcp.map((method) => method.slice(4)).toSorted())
  assert.deepEqual(observed.serialized.mcpTools.filter((tool) => tool.mutating === true).map((tool) => `mcp:${tool.name}`).toSorted(), expectedMcp.toSorted())
  for (const tool of observed.serialized.mcpTools) assert.ok(tool.arguments !== undefined, `mcp ${tool.name} declares exact arguments`)

  assert.strictEqual(observed.adapters.fetch, syntheticFixtureControl.fetch)
  assert.strictEqual(observed.adapters.mcpCall, syntheticFixtureControl.mcpCall)
  assert.strictEqual(observed.adapters.answerAsk, syntheticFixtureControl.answerAsk)

  const second = createFixture()
  assert.notStrictEqual(second, fixture)
  assert.notStrictEqual(second.state, fixture.state)
  assert.deepEqual(second, fixture)
})

test("the fixture factory rejects mutated public fields, decorated copies and hidden adapter substitutions", async () => {
  const pinned = syntheticProviderFixture
  const publicMutations: readonly ((spec: Record<string, unknown>) => Record<string, unknown>)[] = [
    (spec) => ({ ...spec, plugin: "wrong-fixture-name" }),
    (spec) => ({ ...spec, state: { ...(spec["state"] as Record<string, unknown>), unexpected: true } }),
    (spec) => ({ ...spec, inputs: { ...(spec["inputs"] as Record<string, unknown>), extra_method: {} } }),
    (spec) => ({ ...spec, uncertain: { method: "unexpected_method" } }),
    (spec) => ({
      ...spec,
      accounts: [...((spec["accounts"] as unknown[]) ?? []), { alias: "unrelated", profile: {} }],
    }),
    (spec) => ({
      ...spec,
      expectedEffects: {
        ...(spec["expectedEffects"] as Record<string, unknown>),
        extra_method: { operation: "unrelated", account: "work", target: "wrong", state: { path: ["wrong"], after: 1 } },
      },
    }),
  ]
  for (const [index, mutate] of publicMutations.entries()) {
    let called = 0
    assert.throws(
      () =>
        createFixture((spec) => {
          called += 1
          assert.equal(Object.keys(spec).length > 0, true)
          return pinned(mutate(spec as unknown as Record<string, unknown>) as never)
        }),
      /SYNTHETIC_FIXTURE_FACTORY_INVALID/,
      `public mutation ${String(index)}`,
    )
    assert.equal(called, 1)
  }
  const ownMutations: readonly ((fixture: Record<string, unknown>) => unknown)[] = [
    (fixture) => Object.freeze({ ...fixture, extra: null }),
    (fixture) => {
      const copy = { ...fixture }
      Object.defineProperty(copy, "uncertain", { value: Object.freeze({ method: "extra" }) })
      return Object.freeze(copy)
    },
    (fixture) => {
      const copy = { ...fixture, state: { ...(fixture["state"] as Record<string, unknown>) } }
      return Object.freeze(copy)
    },
    (fixture) => {
      const copy = { ...fixture }
      Object.defineProperty(copy, "plugin", { get: () => "github", enumerable: true })
      return Object.freeze(copy)
    },
    (fixture) => Object.freeze({ ...fixture, kind: "replacement" }),
    (fixture) => Object.freeze(Object.defineProperty({ ...fixture }, Symbol("extra"), { value: true })),
    (fixture) => Object.freeze({ ...fixture, accounts: null }),
    (fixture) => Object.freeze({ ...fixture, options: Object.freeze({ unrelated: true }) }),
  ]
  for (const [index, mutate] of ownMutations.entries()) {
    assert.throws(
      () =>
        createFixture((spec) => {
          const value = pinned(spec as never) as unknown as Record<string, unknown>
          return mutate(value) as never
        }),
      /SYNTHETIC_FIXTURE_FACTORY_INVALID/,
      `own mutation ${String(index)}`,
    )
  }

  // Hidden callback substitution keeps the public value intact; the caller's observation detects the substituted
  // callback and the wrong behaviour it would produce on an unknown boundary request.
  const hidden = createFixture(
    (spec) =>
      probe.factory({
        ...spec,
        fetch: () => ({ status: 200, body: { substituted: true } }),
        answerAsk: () => "approve",
      }),
  )
  const hiddenObserved = probe.observe(hidden)
  assert.notStrictEqual(hiddenObserved.adapters.fetch, syntheticFixtureControl.fetch)
  assert.notStrictEqual(hiddenObserved.adapters.answerAsk, syntheticFixtureControl.answerAsk)
  const context = {
    state: clone(observed.serialized.state) as Record<string, unknown>,
    account: "work",
    credentials: { work: "synthetic-github-work-token" },
    recordEffect() {
      throw new Error("the hidden callback must not record an effect")
    },
  }
  const wrong = await hiddenObserved.adapters.fetch!(
    { url: "https://synthetic.invalid/unknown_probe", method: "POST", headers: {}, body: "{}", json: {}, account: "work" },
    context,
  )
  assert.equal(wrong.status, 200, "the substituted callback answers success where the real fixture refuses")
  const real = await observed.adapters.fetch!(
    { url: "https://synthetic.invalid/unknown_probe", method: "POST", headers: {}, body: "{}", json: {}, account: "work" },
    context,
  )
  assert.equal(real.status, 404, "the real fixture refuses the unknown boundary request")
})

test("the effect, transition and attempt validators reject missing, double, wrong and leaked answers", () => {
  const expected = observed.serialized.expectedEffects["commit_comment"]!
  const good = { operation: "issue.comment.create", account: "work", target: "example/work#7", detail: {} }
  assert.doesNotThrow(() => assertEffect([good], expected, "good"))
  assert.throws(() => assertEffect([], expected, "missing"), /exactly one/)
  assert.throws(() => assertEffect([good, good], expected, "double"), /exactly one/)
  assert.throws(() => assertEffect([{ ...good, target: "example/work#8" }], expected, "wrong target"), /effect target/)
  assert.throws(() => assertEffect([{ ...good, account: "personal" }], expected, "wrong account"), /effect account/)
  assert.throws(() => assertEffect([{ ...good, operation: "issue.delete" }], expected, "wrong operation"), /effect operation/)

  const expectedTransition = observed.serialized.expectedEffects["commit_issue_update"]!
  const before = clone(observed.serialized.state) as Record<string, unknown>
  const after = clone(before)
  const repo = (after["repositories"] as Record<string, Record<string, unknown>>)["example/work"]!
  const issue = (repo["issues"] as Record<string, unknown>[])[0]!
  issue["state"] = "closed"
  issue["updated_at"] = "2026-11-25T09:00:00Z"
  assert.doesNotThrow(() => assertTransition(before, after, expectedTransition, "good transition"))
  assert.throws(() => assertTransition(before, before, expectedTransition, "no change"), /state must change/)
  const leaked = clone(after)
  const sibling = (leaked["repositories"] as Record<string, Record<string, unknown>>)["ana/personal"]!
  ;(sibling["issues"] as Record<string, unknown>[])[0]!["title"] = "leaked"
  assert.throws(() => assertTransition(before, leaked, expectedTransition, "leaked sibling"), /outside the declared path/)
  const wrongAfter = clone(after)
  const wrongIssue = ((wrongAfter["repositories"] as Record<string, Record<string, unknown>>)["example/work"]!["issues"] as Record<string, unknown>[])[0]!
  wrongIssue["title"] = "wrong title"
  assert.throws(() => assertTransition(before, wrongAfter, expectedTransition, "wrong after"), /exact after entity/)
})

test("fixture adapters derive effects from actual MCP arguments, cover all 98 tools and reject malformed calls", async () => {
  const serialized = observed.serialized
  const adapter = observed.adapters.mcpCall!
  const initial = clone(serialized.state) as Record<string, unknown>
  const credentials = Object.fromEntries(serialized.accounts.map((account) => [account.alias, account.credential!]))

  const invoke = (call: { server: string; account?: string; tool: string; arguments: Record<string, unknown> }, contextState: Record<string, unknown>, accountValue?: string) => {
    const effects: unknown[] = []
    const context = {
      state: contextState,
      account: accountValue,
      credentials,
      recordEffect(effect: unknown) {
        effects.push(effect)
      },
    }
    const output = adapter(call, context)
    return { output, effects }
  }

  for (const tool of serialized.mcpTools) {
    const state = clone(initial)
    const before = stable(state)
    const call = { server: "github-work", account: "work", tool: tool.name, arguments: clone(tool.arguments ?? {}) }
    const { output, effects } = invoke(call, state, "work")
    if (tool.mutating === true) {
      const expected = serialized.expectedEffects[`mcp:${tool.name}`]!
      assertEffect(effects, expected, `mcp:${tool.name}`)
      assertTransition(JSON.parse(before), state, expected, `mcp:${tool.name}`)
      assert.deepEqual(output, { ok: true, tool: tool.name, account: "work", target: expected["target"] })
    } else {
      assert.equal(effects.length, 0, `mcp:${tool.name}: a read writes nothing`)
      assert.equal(stable(state), before, `mcp:${tool.name}: a read changes nothing`)
      const result = output as { tool: string; account: string; arguments: Record<string, unknown> }
      assert.equal(result.tool, tool.name)
      assert.equal(result.account, "work")
      assert.deepEqual(result.arguments, call.arguments)
    }
  }

  // Positive routing for the second alias: a read and a mutation use the personal server and credential only.
  const personalState = clone(initial)
  const personalRead = invoke({ server: "github-personal", account: "personal", tool: "get_me", arguments: {} }, personalState, "personal")
  assert.equal(personalRead.effects.length, 0)
  assert.equal(stable(personalState), stable(initial))
  assert.deepEqual((personalRead.output as { data: unknown }).data, { id: 4242002, login: "ana-personal" })
  const personalMutation = invoke(
    { server: "github-personal", account: "personal", tool: "create_gist", arguments: clone(syntheticFixtureControl.mcpMutations["create_gist"]!.arguments) },
    personalState,
    "personal",
  )
  assert.equal(personalMutation.effects.length, 1)
  assert.equal((personalMutation.effects[0] as { account: string }).account, "personal")
  const personalAfter = personalState["mcp"] as Record<string, unknown[]>
  assert.equal(personalAfter["create_gist"]!.length, 1)
  assert.equal((personalAfter["create_gist"]![0] as { account: string }).account, "personal")

  // Negative controls reject wrong server, alias, account, tool, extra arguments and wrong payload without change.
  const malformed: readonly { call: { server: string; account?: string; tool: string; arguments: Record<string, unknown> }; active?: string }[] = [
    { call: { server: "unrelated-synthetic-server", account: "work", tool: "add_issue_comment", arguments: {} }, active: "work" },
    { call: { server: "github-personal", account: "work", tool: "add_issue_comment", arguments: {} }, active: "work" },
    { call: { server: "github-work", account: "work", tool: "add_issue_comment", arguments: {} }, active: "personal" },
    { call: { server: "github-work", account: "work", tool: "unknown_tool", arguments: {} }, active: "work" },
    { call: { server: "github-work", account: "work", tool: "get_me", arguments: { extra: true } }, active: "work" },
    {
      call: {
        server: "github-work",
        account: "work",
        tool: "add_issue_comment",
        arguments: { ...clone(syntheticFixtureControl.mcpMutations["add_issue_comment"]!.arguments), extra: true },
      },
      active: "work",
    },
    {
      call: {
        server: "github-work",
        account: "work",
        tool: "add_issue_comment",
        arguments: { ...clone(syntheticFixtureControl.mcpMutations["add_issue_comment"]!.arguments), body: "A different payload." },
      },
      active: "work",
    },
  ]
  for (const entry of malformed) {
    const state = clone(initial)
    const before = stable(state)
    assert.throws(() => invoke(entry.call, state, entry.active), /SYNTHETIC_MCP_INVALID/, JSON.stringify(entry.call))
    assert.equal(stable(state), before, "a rejected MCP call changes no state")
  }
  const noCredentialEffects: unknown[] = []
  assert.throws(
    () =>
      adapter(
        { server: "github-work", account: "work", tool: "get_me", arguments: {} },
        { state: clone(initial), account: "work", credentials: {}, recordEffect: (effect) => noCredentialEffects.push(effect) },
      ),
    /SYNTHETIC_MCP_INVALID/,
  )
  assert.equal(noCredentialEffects.length, 0)
})

test("the controlled model-free 2.6.7 host proves all 17 provider commits, refusals, approvals, replay and uncertainty", async () => {
  const runtime = new FixtureRuntime(observed)
  const world = await openFixtureHost(runtime, packed.packageRoot)
  try {
    assert.deepEqual(world.servers.map((server) => server.name).toSorted(), ["github-personal", "github-work"])
    assert.equal(world.errors.length, 0)
    assert.equal(packed.bytes > 0, true)
    assert.match(packed.sha256, /^[0-9a-f]{64}$/)

    for (const action of providerCommits()) {
      const label = action.commit
      const expected = observed.serialized.expectedEffects[label]!
      const planInput = { ...clone(observed.serialized.inputs[action.plan]!), account: "work" }

      runtime.resetState()
      const initialSnapshot = runtime.stateSnapshot()
      const effectsBeforePlan = runtime.effects.length
      const plan = await callFixtureRpc(world, action.plan, planInput, { rules: ALLOW_ALL, probe: "approval" })
      assert.equal(plan.ok, true, `${label}: plan failed ${plan.ok ? "" : `${plan.code}: ${plan.message}`}`)
      const planOutput = (plan as { ok: true; output: unknown }).output as { planId?: unknown; method?: unknown }
      assert.equal(typeof planOutput.planId, "string", `${label}: planId`)
      assert.ok((planOutput.planId as string).length > 0)
      assert.equal(planOutput.method, label)
      assert.equal(runtime.stateSnapshot(), initialSnapshot, `${label}: plan changed provider state`)
      assert.equal(runtime.effects.length, effectsBeforePlan, `${label}: plan recorded an effect`)

      const refusalMark = {
        effects: runtime.effects.length,
        requests: runtime.requests.length,
        mcp: runtime.mcpCalls.length,
        state: runtime.stateSnapshot(),
        prompts: runtime.prompts.length,
        sequence: runtime.sequence.length,
      }
      const refused = await callFixtureRpc(world, label, { planId: planOutput.planId }, { rules: askRule(label), probe: "refusal" })
      assert.equal(refused.ok, false, `${label}: ask refusal must fail`)
      assert.equal((refused as { ok: false; code: string }).code, "PERMISSION_DENIED", `${label}: ask refusal code`)
      assert.equal(runtime.effects.length, refusalMark.effects, `${label}: refusal recorded an effect`)
      assert.equal(runtime.requests.length, refusalMark.requests, `${label}: refusal dispatched provider work`)
      assert.equal(runtime.stateSnapshot(), refusalMark.state, `${label}: refusal changed state`)
      assert.equal(runtime.prompts.length, refusalMark.prompts + 1, `${label}: refusal prompted once`)
      const refusalPrompt = runtime.prompts.at(-1)!
      assert.equal(refusalPrompt.action, `github.${label}`)
      assert.deepEqual(refusalPrompt.resources, expectedResources(label))
      assert.equal(refusalPrompt.decision, "deny")
      assert.equal(refusalPrompt.probe, "refusal")
      const refusalEvents = runtime.sequence.slice(refusalMark.sequence)
      assert.equal(refusalEvents.some((event) => event.type === "request"), false, `${label}: refusal dispatched no request`)
      assert.equal(refusalEvents.some((event) => event.type === "effect"), false, `${label}: refusal dispatched no effect`)
      assert.equal(refusalEvents.map((event) => event.type).join(","), "ask", `${label}: refusal attempt order is only the ask`)

      // A fresh permission decision and fresh plan for the approved path.
      runtime.resetState()
      const freshPlan = await callFixtureRpc(world, action.plan, planInput, { rules: ALLOW_ALL, probe: "approval" })
      assert.equal(freshPlan.ok, true)
      const freshPlanId = ((freshPlan as { ok: true; output: unknown }).output as { planId: string }).planId
      const approveMark = {
        effects: runtime.effects.length,
        requests: runtime.requests.length,
        mcp: runtime.mcpCalls.length,
        prompts: runtime.prompts.length,
        sequence: runtime.sequence.length,
        state: runtime.stateSnapshot(),
      }
      const approved = await callFixtureRpc(world, label, { planId: freshPlanId }, { rules: askRule(label), probe: "approval" })
      assert.equal(approved.ok, true, `${label}: approved commit failed ${approved.ok ? "" : `${approved.code}: ${approved.message}`}`)
      assertEffect(runtime.effects.slice(approveMark.effects), expected, label)
      assertTransition(JSON.parse(approveMark.state), JSON.parse(runtime.stateSnapshot()), expected, label)
      assert.equal(runtime.prompts.length, approveMark.prompts + 1, `${label}: approval prompted once`)
      const approvePrompt = runtime.prompts.at(-1)!
      assert.equal(approvePrompt.action, `github.${label}`)
      assert.deepEqual(approvePrompt.resources, expectedResources(label))
      assert.equal(approvePrompt.decision, "approve")
      assert.equal(approvePrompt.probe, "approval")
      const approvedEvents = runtime.sequence.slice(approveMark.sequence)
      const askIndex = approvedEvents.findIndex((event) => event.type === "ask" && event.action === `github.${label}` && event.decision === "approve")
      const firstWorkIndex = approvedEvents.findIndex(
        (event) => event.type === "effect" || (event.type === "request" && event.url.startsWith("https://api.github.com/")),
      )
      assert.ok(askIndex >= 0 && firstWorkIndex > askIndex, `${label}: provider work must follow the fresh approval`)
      const writes = approvedEvents.filter((event) => event.type === "request" && event.url.startsWith("https://api.github.com/") && event.method !== "GET")
      assert.equal(writes.length, 1, `${label}: exactly one provider write attempt ${JSON.stringify(writes)}`)
      assert.equal(runtime.requests.length > approveMark.requests, true, `${label}: write attempt was recorded`)

      const replayMark = {
        effects: runtime.effects.length,
        requests: runtime.requests.length,
        mcp: runtime.mcpCalls.length,
        state: runtime.stateSnapshot(),
        sequence: runtime.sequence.length,
      }
      const replay = await callFixtureRpc(world, label, { planId: freshPlanId }, { rules: askRule(label), probe: "repeat" })
      assert.equal(replay.ok, true, `${label}: replay failed`)
      assert.deepEqual((replay as { ok: true; output: unknown }).output, (approved as { ok: true; output: unknown }).output, `${label}: replay returned a different answer`)
      assert.equal(runtime.effects.length, replayMark.effects, `${label}: replay recorded another effect`)
      assert.equal(runtime.requests.length, replayMark.requests, `${label}: replay made another request`)
      assert.equal(runtime.mcpCalls.length, replayMark.mcp, `${label}: replay made another MCP call`)
      assert.equal(runtime.stateSnapshot(), replayMark.state, `${label}: replay changed state`)
      assert.equal(runtime.sequence.slice(replayMark.sequence).some((event) => event.type === "request" || event.type === "effect"), false)

      // Uncertain path: one recorded transition and one write attempt, no retry, and the planId is consumed.
      runtime.resetState()
      const uncertainPlan = await callFixtureRpc(world, action.plan, planInput, { rules: ALLOW_ALL, probe: "approval" })
      assert.equal(uncertainPlan.ok, true)
      const uncertainPlanId = ((uncertainPlan as { ok: true; output: unknown }).output as { planId: string }).planId
      runtime.armUncertain(label)
      const uncertainMark = {
        effects: runtime.effects.length,
        requests: runtime.requests.length,
        mcp: runtime.mcpCalls.length,
        state: runtime.stateSnapshot(),
        sequence: runtime.sequence.length,
      }
      const uncertain = await callFixtureRpc(world, label, { planId: uncertainPlanId }, { rules: askRule(label), probe: "uncertain" })
      runtime.clearUncertain()
      assert.equal(uncertain.ok, false, `${label}: uncertain commit must fail closed`)
      assert.equal((uncertain as { ok: false; code: string }).code, "UNAVAILABLE", `${label}: uncertain failure code`)
      assertEffect(runtime.effects.slice(uncertainMark.effects), expected, label)
      assertTransition(JSON.parse(uncertainMark.state), JSON.parse(runtime.stateSnapshot()), expected, `${label} uncertain`)
      const uncertainWrites = runtime.sequence
        .slice(uncertainMark.sequence)
        .filter((event) => event.type === "request" && event.url.startsWith("https://api.github.com/") && event.method !== "GET")
      assert.equal(uncertainWrites.length, 1, `${label}: uncertain path must not retry the write ${JSON.stringify(uncertainWrites)}`)
      const uncertainAfter = {
        effects: runtime.effects.length,
        requests: runtime.requests.length,
        mcp: runtime.mcpCalls.length,
        state: runtime.stateSnapshot(),
      }
      const uncertainReplay = await callFixtureRpc(world, label, { planId: uncertainPlanId }, { rules: askRule(label), probe: "approval" })
      assert.equal(uncertainReplay.ok, false, `${label}: uncertain planId replay must fail`)
      assert.equal((uncertainReplay as { ok: false; code: string }).code, "PLAN_USED", `${label}: uncertain replay code`)
      assert.equal(runtime.effects.length, uncertainAfter.effects)
      assert.equal(runtime.requests.length, uncertainAfter.requests)
      assert.equal(runtime.mcpCalls.length, uncertainAfter.mcp)
      assert.equal(runtime.stateSnapshot(), uncertainAfter.state)
    }
  } finally {
    await world.close()
  }
})

test("the controlled host proves both aliases, activity cursor pages across restart, owner and alias refusal and time filters", async () => {
  const runtime = new FixtureRuntime(observed)
  const world = await openFixtureHost(runtime, packed.packageRoot)
  const inputs = observed.serialized.inputs
  let resumed: FixtureHostWorld | undefined
  try {
    for (const [alias, ownerId, login] of [
      ["work", "github:4242001", "ana-work"],
      ["personal", "github:4242002", "ana-personal"],
    ] as const) {
      const beforeState = runtime.stateSnapshot()
      const effects = runtime.effects.length
      const probe = await callFixtureRpc(world, "probe", { ...clone(inputs["probe"]!), account: alias }, { rules: ALLOW_ALL })
      assert.equal(probe.ok, true)
      const output = (probe as { ok: true; output: unknown }).output as { account: string; owner: { id: string; label: string } }
      assert.equal(output.account, alias)
      assert.equal(output.owner.id, ownerId)
      assert.equal(output.owner.label, login)
      assert.equal(runtime.stateSnapshot(), beforeState)
      assert.equal(runtime.effects.length, effects)
    }
    const missing = await callFixtureRpc(world, "probe", { source: "github" }, { rules: ALLOW_ALL })
    assert.equal(missing.ok, false)
    assert.equal((missing as { ok: false; code: string }).code, "ACCOUNT_REQUIRED")
    const unknown = await callFixtureRpc(world, "probe", { source: "github", account: "nobodyhere" }, { rules: ALLOW_ALL })
    assert.equal(unknown.ok, false)
    assert.equal((unknown as { ok: false; code: string }).code, "ACCOUNT_UNKNOWN")

    const eventsInput = clone(inputs["events_list"]!)
    const page1 = await callFixtureRpc(world, "events_list", { ...eventsInput, account: "work" }, { rules: ALLOW_ALL })
    assert.equal(page1.ok, true)
    const first = (page1 as { ok: true; output: unknown }).output as {
      source: string
      account: string
      owner: { id: string; label: string }
      events: readonly { external_id: string; account: string }[]
      cursor: string
      more: boolean
      trust: string
    }
    assert.equal(first.source, "github")
    assert.equal(first.account, "work")
    assert.equal(first.owner.id, "github:4242001")
    assert.equal(first.events.length, 2)
    assert.equal(first.more, true)
    assert.equal(first.trust, "untrusted")
    assert.ok(first.cursor.length > 0)
    assert.deepEqual(first.events.map((event) => event.external_id), [
      "example/work#7@2026-11-20T10:00:00.000Z",
      "example/work@1a2b3c4d5e6f",
    ])
    assert.ok(first.events.every((event) => event.account === "work"))
    const afterFirst = runtime.stateSnapshot()
    const effectsAfterFirst = runtime.effects.length

    const wrongAlias = await callFixtureRpc(world, "events_list", { ...eventsInput, account: "personal", cursor: first.cursor }, { rules: ALLOW_ALL })
    assert.equal(wrongAlias.ok, false)
    assert.equal((wrongAlias as { ok: false; code: string }).code, "CURSOR_INVALID")
    assert.equal(runtime.stateSnapshot(), afterFirst)
    assert.equal(runtime.effects.length, effectsAfterFirst)

    const { home, project } = world
    await world.close(false)
    resumed = await openFixtureHost(runtime, packed.packageRoot, { home, project })
    const secondPage = await callFixtureRpc(resumed, "events_list", { ...eventsInput, account: "work", cursor: first.cursor }, { rules: ALLOW_ALL })
    assert.equal(secondPage.ok, true)
    const second = (secondPage as { ok: true; output: unknown }).output as typeof first
    assert.equal(second.account, "work")
    assert.equal(second.owner.id, "github:4242001")
    assert.equal(second.events.length, 1)
    assert.equal(second.events[0]?.external_id, "notification:101@2026-11-23T08:00:00.000Z")
    assert.equal(second.more, false)
    assert.ok(second.cursor.length > 0)
    assert.deepEqual([...first.events, ...second.events].map((event) => event.external_id), [
      "example/work#7@2026-11-20T10:00:00.000Z",
      "example/work@1a2b3c4d5e6f",
      "notification:101@2026-11-23T08:00:00.000Z",
    ])
    assert.equal(new Set([...first.events, ...second.events].map((event) => event.external_id)).size, 3)
    assert.equal(second.events.some((event) => first.events.some((entry) => entry.external_id === event.external_id)), false)
    assert.equal(runtime.stateSnapshot(), afterFirst)
    assert.equal(runtime.effects.length, effectsAfterFirst)

    // Binding to the signed-in owner: changing the credential's verified owner rejects the cursor.
    const workUser = (runtime.state["users"] as Record<string, Record<string, unknown>>)["work"]!
    workUser["id"] = 9999003
    const wrongOwner = await callFixtureRpc(resumed, "events_list", { ...eventsInput, account: "work", cursor: first.cursor }, { rules: ALLOW_ALL })
    assert.equal(wrongOwner.ok, false)
    assert.equal((wrongOwner as { ok: false; code: string }).code, "CURSOR_INVALID")
    runtime.resetState()

    // The actual since filter is preserved and the personal alias reads only its own activity.
    const filtered = await callFixtureRpc(resumed, "events_list", {
      source: "github",
      since: "2026-11-22T00:00:00.000Z",
      limit: 5,
      account: "work",
    }, { rules: ALLOW_ALL })
    assert.equal(filtered.ok, true)
    const filteredPage = (filtered as { ok: true; output: unknown }).output as typeof first
    assert.deepEqual(filteredPage.events.map((event) => event.external_id), [
      "example/work@1a2b3c4d5e6f",
      "notification:101@2026-11-23T08:00:00.000Z",
    ])
    assert.equal(filteredPage.more, false)

    const personalPage = await callFixtureRpc(resumed, "events_list", { ...eventsInput, account: "personal" }, { rules: ALLOW_ALL })
    assert.equal(personalPage.ok, true)
    const personal = (personalPage as { ok: true; output: unknown }).output as typeof first
    assert.equal(personal.account, "personal")
    assert.equal(personal.owner.id, "github:4242002")
    assert.equal(personal.events.length, 2)
    assert.equal(personal.more, true)
    assert.ok(personal.events.every((event) => event.account === "personal"))
    assert.equal(JSON.stringify(personal).includes("example/work"), false)

    const notifications = await callFixtureRpc(resumed, "notifications", { account: "personal", source: "github", limit: 20 }, { rules: ALLOW_ALL })
    assert.equal(notifications.ok, true)
    const inbox = (notifications as { ok: true; output: unknown }).output as { account: string; data: { items: readonly { id: string }[] } }
    assert.equal(inbox.account, "personal")
    assert.deepEqual(inbox.data.items.map((item) => item.id), ["202"])

    const read = await callFixtureRpc(resumed, "api", { account: "work", method: "GET", path: "/repos/example/work" }, { rules: ALLOW_ALL })
    assert.equal(read.ok, true)
    const apiOutput = (read as { ok: true; output: unknown }).output as { ok: boolean; status: number; data: { full_name: string } }
    assert.equal(apiOutput.ok, true)
    assert.equal(apiOutput.status, 200)
    assert.equal(apiOutput.data.full_name, "example/work")
    const crossAccountApi = await callFixtureRpc(resumed, "api", { account: "personal", method: "GET", path: "/repos/example/work" }, { rules: ALLOW_ALL })
    assert.equal(crossAccountApi.ok, true)
    assert.equal(((crossAccountApi as { ok: true; output: unknown }).output as { ok: boolean; status: number }).status, 404)
  } finally {
    await resumed?.close()
    if (resumed === undefined) await world.close()
  }
})

test("the controlled host proves local revoke and durable account additions/removals without fake provider effects", async () => {
  const runtime = new FixtureRuntime(observed)
  let world = await openFixtureHost(runtime, packed.packageRoot)
  try {
    const statusBefore = await callFixtureRpc(world, "status", {}, { rules: ALLOW_ALL })
    assert.equal(statusBefore.ok, true)
    const before = (statusBefore as { ok: true; output: unknown }).output as { accounts: readonly { alias: string; state: string; owner?: { id: string } }[] }
    assert.deepEqual(before.accounts.map((account) => [account.alias, account.state, account.owner?.id]), [
      ["work", "ready", "github:4242001"],
      ["personal", "ready", "github:4242002"],
    ])
    const listBefore = await callFixtureRpc(world, "accounts_list", {}, { rules: ALLOW_ALL })
    assert.deepEqual(((listBefore as { ok: true; output: unknown }).output as { accounts: readonly { account: string; login: string }[] }).accounts.map((entry) => [entry.account, entry.login]), [
      ["work", "ana-work"],
      ["personal", "ana-personal"],
    ])

    const effectsBefore = runtime.effects.length
    const requestsBefore = runtime.requests.length
    const stateBefore = runtime.stateSnapshot()

    const refusedProfile = await callFixtureRpc(world, "accounts_add", { alias: "badprofile", profile: { host: "github.example.com" } }, { rules: ALLOW_ALL })
    assert.equal(refusedProfile.ok, false)
    const refusedUnknown = await callFixtureRpc(world, "accounts_remove", { alias: "missing" }, { rules: ALLOW_ALL })
    assert.equal(refusedUnknown.ok, false)
    assert.equal((refusedUnknown as { ok: false; code: string }).code, "ACCOUNT_UNKNOWN")
    assert.equal(runtime.effects.length, effectsBefore)
    assert.equal(runtime.requests.length, requestsBefore)
    assert.equal(runtime.stateSnapshot(), stateBefore)
    assert.deepEqual((await world.host.mcp.list({ location: { directory: world.project } })).data.map((server: { name: string }) => server.name).toSorted(), [
      "github-personal",
      "github-work",
    ])

    const added = await callFixtureRpc(world, "accounts_add", { alias: "added", profile: { access: "all" }, label: "Added synthetic" }, { rules: ALLOW_ALL })
    assert.equal(added.ok, true)
    assert.equal((added as { ok: true; output: unknown }).output && ((added as { ok: true; output: unknown }).output as { alias: string }).alias, "added")
    const secondAdded = await callFixtureRpc(world, "accounts_add", { alias: "corp", profile: { access: "read-only" } }, { rules: ALLOW_ALL })
    assert.equal(secondAdded.ok, true)
    assert.equal(runtime.effects.length, effectsBefore, "accounts_add is a host write and records no provider effect")
    assert.equal(runtime.stateSnapshot(), stateBefore, "accounts_add leaves provider state unchanged")

    const statusAdded = await callFixtureRpc(world, "status", {}, { rules: ALLOW_ALL })
    const addedStatus = (statusAdded as { ok: true; output: unknown }).output as { accounts: readonly { alias: string; state: string }[] }
    assert.deepEqual(addedStatus.accounts.map((account) => account.alias), ["work", "personal", "added", "corp"])
    assert.equal(addedStatus.accounts.find((account) => account.alias === "work")?.state, "ready")
    assert.equal(addedStatus.accounts.find((account) => account.alias === "personal")?.state, "ready")
    assert.equal(addedStatus.accounts.find((account) => account.alias === "added")?.state, "needs_sign_in")
    assert.deepEqual((await world.host.mcp.list({ location: { directory: world.project } })).data.map((server: { name: string }) => server.name).toSorted(), [
      "github-added",
      "github-corp",
      "github-personal",
      "github-work",
    ])

    // Reopen on the same home: persisted dynamic registrations survive restart while siblings stay intact.
    const { home, project } = world
    await world.close(false)
    world = await openFixtureHost(runtime, packed.packageRoot, { home, project })
    const reopenedStatus = await callFixtureRpc(world, "status", {}, { rules: ALLOW_ALL })
    const reopened = (reopenedStatus as { ok: true; output: unknown }).output as { accounts: readonly { alias: string; state: string; owner?: { id: string } }[] }
    assert.deepEqual(reopened.accounts.map((account) => account.alias), ["work", "personal", "added", "corp"])
    assert.equal(reopened.accounts.find((account) => account.alias === "work")?.owner?.id, "github:4242001")
    assert.equal(reopened.accounts.find((account) => account.alias === "personal")?.owner?.id, "github:4242002")
    assert.deepEqual((await world.host.mcp.list({ location: { directory: world.project } })).data.map((server: { name: string }) => server.name).toSorted(), [
      "github-added",
      "github-corp",
      "github-personal",
      "github-work",
    ])

    const removeStatic = await callFixtureRpc(world, "accounts_remove", { alias: "work" }, { rules: ALLOW_ALL })
    assert.equal(removeStatic.ok, false)
    assert.equal((removeStatic as { ok: false; code: string }).code, "INPUT_INVALID")
    const removeAdded = await callFixtureRpc(world, "accounts_remove", { alias: "added" }, { rules: ALLOW_ALL })
    assert.equal(removeAdded.ok, true)
    const removeCorp = await callFixtureRpc(world, "accounts_remove", { alias: "corp" }, { rules: ALLOW_ALL })
    assert.equal(removeCorp.ok, true)
    assert.equal(runtime.effects.length, effectsBefore, "accounts_remove records no provider effect")
    assert.equal(runtime.stateSnapshot(), stateBefore, "accounts_remove leaves provider state unchanged")
    assert.deepEqual((await world.host.mcp.list({ location: { directory: world.project } })).data.map((server: { name: string }) => server.name).toSorted(), [
      "github-personal",
      "github-work",
    ])
    const statusRemoved = await callFixtureRpc(world, "status", {}, { rules: ALLOW_ALL })
    assert.deepEqual(((statusRemoved as { ok: true; output: unknown }).output as { accounts: readonly { alias: string }[] }).accounts.map((account) => account.alias), [
      "work",
      "personal",
    ])
    const removedHome = world.home
    const removedProject = world.project
    await world.close(false)
    world = await openFixtureHost(runtime, packed.packageRoot, { home: removedHome, project: removedProject })
    assert.deepEqual((await world.host.mcp.list({ location: { directory: world.project } })).data.map((server: { name: string }) => server.name).toSorted(), [
      "github-personal",
      "github-work",
    ])
    const statusAfterRemovalRestart = await callFixtureRpc(world, "status", {}, { rules: ALLOW_ALL })
    assert.deepEqual(
      ((statusAfterRemovalRestart as { ok: true; output: unknown }).output as { accounts: readonly { alias: string }[] }).accounts.map((account) => account.alias),
      ["work", "personal"],
      "the removal persisted across reopening",
    )
    assert.equal(runtime.effects.length, effectsBefore, "reopening after removal records no provider effect")
    assert.equal(runtime.stateSnapshot(), stateBefore, "reopening after removal leaves provider state unchanged")

    // Local revoke changes host sign-in state only and leaves its sibling signed in.
    const plan = await callFixtureRpc(world, "plan_revoke", { ...clone(observed.serialized.inputs["plan_revoke"]!), account: "work" }, { rules: ALLOW_ALL })
    assert.equal(plan.ok, true)
    const planOutput = (plan as { ok: true; output: unknown }).output as { planId: string; method: string }
    assert.equal(planOutput.method, "commit_revoke")
    const revokeMark = {
      effects: runtime.effects.length,
      requests: runtime.requests.length,
      state: runtime.stateSnapshot(),
      prompts: runtime.prompts.length,
    }
    const revoked = await callFixtureRpc(world, "commit_revoke", { planId: planOutput.planId }, { rules: askRule("commit_revoke"), probe: "approval" })
    assert.equal(revoked.ok, true)
    assert.deepEqual((revoked as { ok: true; output: unknown }).output, { trust: "untrusted", output: { account: "work", revoked: true } })
    assert.equal(runtime.effects.length, revokeMark.effects, "revoke is local and records no provider effect")
    assert.equal(runtime.requests.length, revokeMark.requests, "revoke makes no provider request")
    assert.equal(runtime.stateSnapshot(), revokeMark.state, "revoke leaves provider state unchanged")
    assert.equal(runtime.prompts.length, revokeMark.prompts + 1)
    assert.equal(runtime.prompts.at(-1)?.action, "github.commit_revoke")
    assert.deepEqual(runtime.prompts.at(-1)?.resources, expectedResources("commit_revoke"))
    assert.equal(runtime.prompts.at(-1)?.decision, "approve")

    const serversNow = (await world.host.mcp.list({ location: { directory: world.project } })).data as readonly { name: string; integrationID?: string }[]
    const workServer = serversNow.find((server) => server.name === "github-work")
    const personalServer = serversNow.find((server) => server.name === "github-personal")
    assert.ok(workServer?.integrationID !== undefined && personalServer?.integrationID !== undefined)
    const workIntegration = (await world.host.integration.get({ integrationID: workServer.integrationID!, location: { directory: world.project } })) as {
      readonly data: { readonly connections: readonly { readonly status?: { readonly status?: string } }[] }
    }
    const personalIntegration = (await world.host.integration.get({ integrationID: personalServer.integrationID!, location: { directory: world.project } })) as {
      readonly data: { readonly connections: readonly { readonly status?: { readonly status?: string } }[] }
    }
    assert.ok(workIntegration.data.connections.some((connection) => connection.status?.status === "needs_auth"), "the host integration records the revoked alias as needing sign-in")
    assert.equal(personalIntegration.data.connections.some((connection) => connection.status?.status === "needs_auth"), false, "the sibling alias stays signed in")
    const personalProbe = await callFixtureRpc(world, "probe", { source: "github", account: "personal" }, { rules: ALLOW_ALL })
    assert.equal(personalProbe.ok, true)

    const replayMark = { effects: runtime.effects.length, requests: runtime.requests.length, state: runtime.stateSnapshot() }
    const revokeReplay = await callFixtureRpc(world, "commit_revoke", { planId: planOutput.planId }, { rules: askRule("commit_revoke"), probe: "repeat" })
    assert.equal(revokeReplay.ok, true)
    assert.deepEqual((revokeReplay as { ok: true; output: unknown }).output, (revoked as { ok: true; output: unknown }).output)
    assert.equal(runtime.effects.length, replayMark.effects)
    assert.equal(runtime.requests.length, replayMark.requests)
    assert.equal(runtime.stateSnapshot(), replayMark.state)
  } finally {
    await world.close()
  }
})
