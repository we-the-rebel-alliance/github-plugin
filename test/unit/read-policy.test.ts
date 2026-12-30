// The v2 read-policy declarations and local enforcement for the GitHub snapshot sources. Everything uses the installed
// contract, the manifest, the actual handlers and synthetic params; no provider account, host or network is touched.
import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { checkManifest, findSource, type SourceItem } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { ParamsContext } from "@we-the-rebel-alliance/plugin-contract/params"
import {
  compileReadPolicySource,
  type PolicyResult,
  type ReadPolicyManifestSource,
  type ReadPolicySelection,
  type ReadPolicySource,
  resolveReadPolicyParams,
  resolveSelection,
} from "@we-the-rebel-alliance/plugin-contract/read-policy"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest } from "../../src/manifest.ts"
import { createProvider } from "../../src/provider/client.ts"
import { createFakeGitHub, NOW } from "../support/github-fake.ts"
import { run, runtimeFor } from "../support/runtime.ts"

const context: ParamsContext = { now: NOW, timeZone: "UTC" }

/** One installed source and its compiled read-policy form, refusing if either does not validate. */
function actualSource(id: string): { readonly declared: SourceItem; readonly source: ReadPolicySource } {
  const declared = findSource(manifest, id)
  if (declared === undefined) throw new Error(`${id} is not a declared source`)
  const compiled = compileReadPolicySource(declared)
  if (!compiled.ok) throw new Error(`${id}: ${compiled.failure.message}`)
  return { declared, source: compiled.value }
}

/** The named authority capabilities the compiled source requires. */
function authoritiesOf(source: ReadPolicySource): string[] {
  const capabilities: string[] = []
  for (const param of Object.values(source.params ?? {})) {
    if (param.binding.kind === "authority") capabilities.push(param.binding.capability)
  }
  return capabilities
}

/** Assert a policy refusal with its code and optional message fragment. */
function refuse(result: PolicyResult<unknown>, code: string, pattern?: RegExp): void {
  assert.equal(result.ok, false, "expected a refusal")
  if (result.ok) return
  assert.equal(result.failure.code, code, result.failure.message)
  if (pattern !== undefined) assert.match(result.failure.message, pattern)
}

/** A restricted selection for one repository set, optionally requesting a different selection. */
function selectionFor(
  source: ReadPolicySource,
  repositories: readonly string[],
  requested: unknown = undefined,
): Extract<ReadPolicySelection, { readonly kind: "restricted" }> {
  const resolved = resolveSelection(source.scope, { kind: "restricted", values: { repositories } }, requested)
  if (!resolved.ok) throw new Error(resolved.failure.message)
  if (resolved.value.kind !== "restricted") throw new Error("expected a restricted selection")
  return resolved.value
}

test("every source compiles with explicit scope semantics and param bindings", () => {
  const checked = checkManifest(manifest)
  assert.equal(checked.ok, true, checked.ok ? "" : checked.problems.join("; "))
  const expected = {
    "github.issues": {
      owner: "github.issues.owner",
      repo: "github.issues.repo",
      state: "github.issues.state",
      kind: "github.issues.kind",
      limit: "github.issues.limit",
    },
    "github.pulls": {
      owner: "github.pulls.owner",
      repo: "github.pulls.repo",
      state: "github.pulls.state",
      limit: "github.pulls.limit",
    },
    "github.notifications": { limit: "github.notifications.limit" },
    "github.releases": {
      owner: "github.releases.owner",
      repo: "github.releases.repo",
      limit: "github.releases.limit",
    },
    "github.runs": {
      owner: "github.runs.owner",
      repo: "github.runs.repo",
      limit: "github.runs.limit",
    },
    "github.workflows": {
      owner: "github.workflows.owner",
      repo: "github.workflows.repo",
      limit: "github.workflows.limit",
    },
    "github.repos": { limit: "github.repos.limit" },
  } as const
  for (const [id, bindings] of Object.entries(expected)) {
    const { declared, source } = actualSource(id)
    assert.equal(declared.kind, "snapshot", id)
    assert.equal(source.kind, "snapshot", id)
    assert.deepEqual(Object.keys(source.params ?? {}).sort(), Object.keys(bindings).sort(), id)
    for (const [param, capability] of Object.entries(bindings)) {
      const compiledParam = source.params?.[param]
      assert.ok(compiledParam !== undefined, `${id}.${param}`)
      assert.deepEqual(compiledParam.binding, { kind: "authority", capability }, `${id}.${param}`)
      const manifestBinding: unknown = declared.kind === "snapshot" ? declared.params?.[param]?.binding : undefined
      assert.deepEqual(manifestBinding, { kind: "authority", capability }, `${id}.${param}`)
    }
  }
  const repositories = {
    key: "repositories",
    kind: "set",
    independent: false,
    dynamic: false,
    describe: "Repositories the person selected, each written owner/repo; a read must name one of them.",
  }
  for (const id of ["github.issues", "github.pulls", "github.releases", "github.runs", "github.workflows"]) {
    const { declared, source } = actualSource(id)
    if (declared.kind !== "snapshot") throw new Error(`${id} is not a snapshot`)
    assert.deepEqual(declared.scope, { keys: [repositories], describe: "Repositories to read, each written as owner/repo." })
    assert.deepEqual(source.scope?.keys, [repositories])
  }
  const activity = actualSource("github.activity")
  assert.equal(activity.declared.scope, undefined)
  assert.equal(activity.source.scope, undefined)
  assert.deepEqual(activity.source.params, undefined)
  const notifications = actualSource("github.notifications")
  assert.equal(notifications.declared.scope, undefined)
  assert.equal(notifications.source.scope, undefined)
  assert.deepEqual(notifications.source.params?.["limit"]?.binding, { kind: "authority", capability: "github.notifications.limit" })
  const repos = actualSource("github.repos")
  assert.equal(repos.declared.scope, undefined)
  assert.equal(repos.source.scope, undefined)
  assert.deepEqual(repos.source.params?.["limit"]?.binding, { kind: "authority", capability: "github.repos.limit" })
})

test("selection preserves exact selected repositories and refuses missing, changed or narrower grants", () => {
  for (const id of ["github.issues", "github.pulls"]) {
    const scope = actualSource(id).source.scope
    const whole = resolveSelection(scope, { kind: "whole" }, undefined)
    assert.equal(whole.ok, true)
    if (whole.ok) assert.deepEqual(whole.value, { kind: "whole" })

    const inherited = resolveSelection(scope, { kind: "restricted", values: { repositories: ["other-project/elsewhere", "example/work", "example/work"] } }, undefined)
    assert.equal(inherited.ok, true, inherited.ok ? "" : inherited.failure.message)
    if (inherited.ok) {
      assert.deepEqual(inherited.value, { kind: "restricted", values: { repositories: ["example/work", "other-project/elsewhere"] } })
    }
    const reordered = resolveSelection(
      scope,
      { kind: "restricted", values: { repositories: ["example/work", "other-project/elsewhere"] } },
      { kind: "restricted", values: { repositories: ["other-project/elsewhere", "example/work"] } },
    )
    assert.equal(reordered.ok, true)
    if (reordered.ok && inherited.ok) assert.deepEqual(reordered.value, inherited.value)

    const exact = resolveSelection(
      scope,
      { kind: "restricted", values: { repositories: ["example/work"] } },
      { kind: "restricted", values: { repositories: ["example/work"] } },
    )
    assert.equal(exact.ok, true)

    refuse(
      resolveSelection(scope, { kind: "restricted", values: { repositories: ["example/work"] } }, { kind: "restricted", values: { repositories: ["example/work", "example/other"] } }),
      "PERMISSION_DENIED",
    )
    refuse(
      resolveSelection(scope, { kind: "restricted", values: { repositories: ["example/work", "example/other"] } }, { kind: "restricted", values: { repositories: ["example/work"] } }),
      "PERMISSION_DENIED",
      /equal the granted value/,
    )
    refuse(
      resolveSelection(scope, { kind: "restricted", values: { repositories: ["example/work"] } }, { kind: "restricted", values: { repositories: ["example/other"] } }),
      "PERMISSION_DENIED",
    )
    refuse(resolveSelection(scope, { kind: "restricted", values: { repositories: ["example/work"] } }, { kind: "whole" }), "PERMISSION_DENIED")
    refuse(resolveSelection(scope, { kind: "whole" }, { kind: "restricted", values: { repositories: ["example/work"] } }), "PERMISSION_DENIED")
    refuse(resolveSelection(scope, { kind: "restricted", values: {} }, undefined), "SCHEMA_VIOLATION")
    refuse(resolveSelection(scope, { kind: "restricted", values: { repositories: [] } }, undefined), "SCHEMA_VIOLATION")
    refuse(resolveSelection(scope, { kind: "restricted", values: { owner: ["example"] } }, undefined), "SCHEMA_VIOLATION")
    refuse(resolveSelection(scope, { kind: "restricted", values: { repositories: ["example/work"] } }, { kind: "restricted", values: {} }), "SCHEMA_VIOLATION")
    refuse(resolveSelection(scope, undefined, undefined), "SCHEMA_VIOLATION", /grant selection must be declared/)
  }
  for (const id of ["github.notifications", "github.repos"]) {
    const wholeSource = actualSource(id).source
    const whole = resolveSelection(wholeSource.scope, { kind: "whole" }, undefined)
    assert.equal(whole.ok, true, id)
    refuse(resolveSelection(wholeSource.scope, { kind: "restricted", values: { limit: [20] } }, undefined), "PERMISSION_DENIED")
  }
  const activity = actualSource("github.activity").source
  const activityWhole = resolveSelection(activity.scope, { kind: "whole" }, undefined)
  assert.equal(activityWhole.ok, true)
  refuse(resolveSelection(activity.scope, { kind: "restricted", values: { repositories: ["example/work"] } }, undefined), "PERMISSION_DENIED")
})

test("snapshot params require named authority capabilities for defaults, filters and bounds", () => {
  const issues = actualSource("github.issues").source
  const issuesSelection = selectionFor(issues, ["example/work", "other-project/elsewhere"])
  const issuesAuthorities = authoritiesOf(issues)
  assert.deepEqual(issuesAuthorities, ["github.issues.owner", "github.issues.repo", "github.issues.state", "github.issues.kind", "github.issues.limit"])
  const issuesAuthorised = { owner: "example", repo: "work", state: "open", kind: "both", limit: 50 }
  const defaults = resolveReadPolicyParams(issues, issuesSelection, { owner: "example", repo: "work" }, context, issuesAuthorities, issuesAuthorised)
  assert.equal(defaults.ok, true, defaults.ok ? "" : defaults.failure.message)
  if (defaults.ok) assert.deepEqual(defaults.value, { owner: "example", repo: "work", state: "open", kind: "both", limit: 50 })
  const explicitAuthorised = { owner: "example", repo: "work", state: "closed", kind: "pull_requests", limit: 100 }
  const explicit = resolveReadPolicyParams(
    issues,
    issuesSelection,
    explicitAuthorised,
    context,
    issuesAuthorities,
    explicitAuthorised,
  )
  assert.equal(explicit.ok, true)
  if (explicit.ok) assert.deepEqual(explicit.value, { owner: "example", repo: "work", state: "closed", kind: "pull_requests", limit: 100 })
  refuse(resolveReadPolicyParams(issues, issuesSelection, { owner: "example", repo: "work" }, context, [], issuesAuthorised), "PERMISSION_DENIED", /github\.issues\.owner/)
  refuse(
    resolveReadPolicyParams(issues, issuesSelection, { owner: "example", repo: "work" }, context, issuesAuthorities.filter((one) => one !== "github.issues.limit"), issuesAuthorised),
    "PERMISSION_DENIED",
    /params\.limit needs the host-verified capability github\.issues\.limit/,
  )
  refuse(
    resolveReadPolicyParams(
      issues,
      issuesSelection,
      { owner: "example", repo: "work" },
      context,
      ["github.pulls.owner", "github.issues.repo", "github.issues.state", "github.issues.kind", "github.issues.limit"],
      issuesAuthorised,
    ),
    "PERMISSION_DENIED",
    /github\.issues\.owner/,
  )
  refuse(
    resolveReadPolicyParams(issues, issuesSelection, { owner: "example", repo: "work" }, context, issuesAuthorities),
    "PERMISSION_DENIED",
    /explicit host authorisation for its exact value/,
  )
  refuse(
    resolveReadPolicyParams(issues, issuesSelection, { owner: "example", repo: "work" }, context, issuesAuthorities, { ...issuesAuthorised, owner: "other" }),
    "PERMISSION_DENIED",
    /does not match the host-verified authorisation/,
  )
  for (const params of [
    { repo: "work" },
    { owner: "", repo: "work" },
    { owner: "example", repo: "work", state: "merged" },
    { owner: "example", repo: "work", kind: "all" },
    { owner: "example", repo: "work", limit: 0 },
    { owner: "example", repo: "work", limit: 101 },
    { owner: "example", repo: "work", limit: 1.5 },
    { owner: "example", repo: "work", extra: "x" },
  ]) {
    refuse(resolveReadPolicyParams(issues, issuesSelection, params, context, issuesAuthorities), "SCHEMA_VIOLATION")
  }

  const pulls = actualSource("github.pulls").source
  const pullsSelection = selectionFor(pulls, ["example/work"])
  const pullsAuthorities = authoritiesOf(pulls)
  assert.deepEqual(pullsAuthorities, ["github.pulls.owner", "github.pulls.repo", "github.pulls.state", "github.pulls.limit"])
  const pullsAuthorised = { owner: "example", repo: "work", state: "open", limit: 50 }
  const pullsDefaults = resolveReadPolicyParams(pulls, pullsSelection, { owner: "example", repo: "work" }, context, pullsAuthorities, pullsAuthorised)
  assert.equal(pullsDefaults.ok, true)
  if (pullsDefaults.ok) assert.deepEqual(pullsDefaults.value, { owner: "example", repo: "work", state: "open", limit: 50 })
  refuse(
    resolveReadPolicyParams(pulls, pullsSelection, { owner: "example", repo: "work" }, context, pullsAuthorities.filter((one) => one !== "github.pulls.limit"), pullsAuthorised),
    "PERMISSION_DENIED",
  )
  for (const params of [
    { owner: "example", repo: "work", kind: "issues" },
    { owner: "example", repo: "work", limit: 101 },
    { owner: "example", repo: "work", state: "merged" },
  ]) {
    refuse(resolveReadPolicyParams(pulls, pullsSelection, params, context, pullsAuthorities), "SCHEMA_VIOLATION")
  }

  const notifications = actualSource("github.notifications").source
  const whole = resolveSelection(notifications.scope, { kind: "whole" }, undefined)
  if (!whole.ok) throw new Error(whole.failure.message)
  const limitAuthorities = authoritiesOf(notifications)
  assert.deepEqual(limitAuthorities, ["github.notifications.limit"])
  const inboxDefault = resolveReadPolicyParams(notifications, whole.value, {}, context, limitAuthorities, { limit: 20 })
  assert.equal(inboxDefault.ok, true)
  if (inboxDefault.ok) assert.deepEqual(inboxDefault.value, { limit: 20 })
  const inboxMax = resolveReadPolicyParams(notifications, whole.value, { limit: 30 }, context, limitAuthorities, { limit: 30 })
  assert.equal(inboxMax.ok, true)
  if (inboxMax.ok) assert.deepEqual(inboxMax.value, { limit: 30 })
  refuse(resolveReadPolicyParams(notifications, whole.value, {}, context, [], { limit: 20 }), "PERMISSION_DENIED", /github\.notifications\.limit/)
  for (const params of [{ limit: 0 }, { limit: 31 }, { limit: 1.5 }, { limit: 20, extra: true }, { owner: "example" }]) {
    refuse(resolveReadPolicyParams(notifications, whole.value, params, context, limitAuthorities), "SCHEMA_VIOLATION")
  }

  const activity = actualSource("github.activity").source
  const activityWhole = resolveSelection(activity.scope, { kind: "whole" }, undefined)
  if (!activityWhole.ok) throw new Error(activityWhole.failure.message)
  const noParams = resolveReadPolicyParams(activity, activityWhole.value, undefined, context, [])
  assert.equal(noParams.ok, true)
  if (noParams.ok) assert.deepEqual(noParams.value, {})
  refuse(resolveReadPolicyParams(activity, activityWhole.value, { limit: 10 }, context, []), "SCHEMA_VIOLATION")
})

test("a param colliding with a source fixed input is refused", () => {
  const pulls = actualSource("github.pulls").declared
  const colliding = {
    ...pulls,
    params: {
      ...(pulls.kind === "snapshot" ? pulls.params : {}),
      kind: {
        type: "string",
        enum: ["issues", "pull_requests", "both"],
        default: "pull_requests",
        describe: "Whether to list issues or pull requests.",
        binding: { kind: "authority", capability: "github.pulls.kind" },
      },
    },
  } as ReadPolicyManifestSource
  refuse(compileReadPolicySource(colliding), "SCHEMA_VIOLATION", /params\.kind may not replace the source fixed input/)
  const actual = actualSource("github.pulls").source
  const selection = selectionFor(actual, ["example/work"])
  refuse(
    resolveReadPolicyParams(actual, selection, { owner: "example", repo: "work", kind: "issues" }, context, authoritiesOf(actual)),
    "SCHEMA_VIOLATION",
  )

  const issues = actualSource("github.issues").declared
  const sourceCollision = {
    ...issues,
    params: {
      ...(issues.kind === "snapshot" ? issues.params : {}),
      source: {
        type: "string",
        default: "github",
        describe: "A replacement fixed source.",
        binding: { kind: "authority", capability: "github.issues.source" },
      },
    },
  } as ReadPolicyManifestSource
  refuse(compileReadPolicySource(sourceCollision), "SCHEMA_VIOLATION", /params\.source may not replace the source fixed input/)
})

test("the handlers accept resolved values and refuse substituted owner/repo pairs before any provider call", async () => {
  const issues = actualSource("github.issues")
  const selection = selectionFor(issues.source, ["example/work", "other-project/elsewhere"])
  const resolvedParams = { owner: "example", repo: "work", state: "all", kind: "both", limit: 10 }
  const resolved = resolveReadPolicyParams(
    issues.source,
    selection,
    resolvedParams,
    context,
    authoritiesOf(issues.source),
    resolvedParams,
  )
  if (!resolved.ok) throw new Error(resolved.failure.message)
  const fake = createFakeGitHub()
  const runtime = runtimeFor({ overrides: { provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }) } })
  const accepted = { ...(issues.declared.input ?? {}), ...resolved.value, scope: selection.values }
  const answer = (await run(runtime, "issues", accepted, "work")) as { data?: { rows?: unknown[] } }
  assert.ok(Array.isArray(answer.data?.rows) && answer.data.rows.length > 0)
  assert.equal(fake.calls.length, 1)
  for (const [owner, repo] of [
    ["example", "elsewhere"],
    ["other-project", "work"],
    ["example", "other"],
  ]) {
    await assert.rejects(
      () => run(runtime, "issues", { ...accepted, owner, repo }, "work"),
      (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
      `${owner}/${repo}`,
    )
  }
  assert.equal(fake.calls.length, 1)

  const pulls = actualSource("github.pulls")
  const pullsSelection = selectionFor(pulls.source, ["example/work"])
  const pulledValues = { owner: "example", repo: "work", state: "all", limit: 50 }
  const pulled = resolveReadPolicyParams(pulls.source, pullsSelection, { owner: "example", repo: "work", state: "all" }, context, authoritiesOf(pulls.source), pulledValues)
  if (!pulled.ok) throw new Error(pulled.failure.message)
  const pulledAnswer = (await run(
    runtime,
    "issues",
    { ...(pulls.declared.input ?? {}), ...pulled.value, scope: pullsSelection.values },
    "work",
  )) as { data?: { rows?: { kind?: string }[] } }
  assert.ok((pulledAnswer.data?.rows ?? []).length > 0)
  assert.ok((pulledAnswer.data?.rows ?? []).every((row) => row.kind === "pull_request"))
  const pullsBefore = fake.calls.length
  await assert.rejects(
    () =>
      run(
        runtime,
        "issues",
        {
          ...(pulls.declared.input ?? {}),
          ...pulled.value,
          owner: "example",
          repo: "elsewhere",
          scope: pullsSelection.values,
        },
        "work",
      ),
    (error: unknown) => error instanceof SourceError && error.code === "PERMISSION_DENIED",
  )
  assert.equal(fake.calls.length, pullsBefore)

  const notifications = actualSource("github.notifications")
  const whole = resolveSelection(notifications.source.scope, { kind: "whole" }, undefined)
  if (!whole.ok) throw new Error(whole.failure.message)
  const inboxParams = resolveReadPolicyParams(notifications.source, whole.value, {}, context, authoritiesOf(notifications.source), { limit: 20 })
  if (!inboxParams.ok) throw new Error(inboxParams.failure.message)
  const inbox = (await run(runtime, "notifications", { ...(notifications.declared.input ?? {}), ...inboxParams.value }, "work")) as {
    data?: { items?: unknown[] }
  }
  assert.ok((inbox.data?.items ?? []).length > 0)
})

test("the handler input schemas declare the same bounds and defaults as the manifest", () => {
  const handlers = handlersFor(runtimeFor())
  const issuesHandler = handlers["issues"]
  const notificationsHandler = handlers["notifications"]
  assert.ok(issuesHandler !== undefined && notificationsHandler !== undefined)
  for (const [id, method] of [
    ["github.releases", "releases"],
    ["github.runs", "runs"],
    ["github.workflows", "workflows"],
    ["github.repos", "repos"],
  ] as const) {
    const handler = handlers[method]
    assert.ok(handler !== undefined, method)
    const declared = actualSource(id).declared
    if (declared.kind !== "snapshot") throw new Error(`${id} is not a snapshot`)
    const properties = ((handler.input as { properties?: Record<string, Record<string, unknown>> }).properties ?? {})
    for (const name of Object.keys(declared.params ?? {})) {
      const param = declared.params?.[name] as Readonly<Record<string, unknown>> | undefined
      const held = properties[name]
      assert.ok(param !== undefined && held !== undefined, `${id}.${name}`)
      assert.equal(held["type"], param["type"], `${id}.${name}`)
      assert.equal(held["minimum"], param["minimum"], `${id}.${name}`)
      assert.equal(held["maximum"], param["maximum"], `${id}.${name}`)
      assert.equal(held["default"], param["default"], `${id}.${name}`)
    }
    assert.equal(properties["scope"] !== undefined, declared.scope !== undefined, `${id}.scope`)
  }
  const issuesProperties = ((issuesHandler.input as { properties?: Record<string, Record<string, unknown>> }).properties ?? {})
  const issues = actualSource("github.issues").declared
  if (issues.kind !== "snapshot") throw new Error("github.issues is not a snapshot")
  for (const name of Object.keys(issues.params ?? {})) {
    const declared = issues.params?.[name] as Readonly<Record<string, unknown>> | undefined
    const handler = issuesProperties[name]
    assert.ok(declared !== undefined && handler !== undefined, name)
    assert.equal(handler["type"], declared["type"], name)
    assert.deepEqual(handler["enum"], declared["enum"], name)
    assert.equal(handler["minimum"], declared["minimum"], name)
    assert.equal(handler["maximum"], declared["maximum"], name)
    assert.equal(handler["default"], declared["default"], name)
    assert.equal(handler["minLength"], declared["minLength"], name)
    assert.equal(handler["maxLength"], declared["maxLength"], name)
  }
  assert.ok(issuesProperties["scope"] !== undefined)
  const notificationsProperties = ((notificationsHandler.input as { properties?: Record<string, Record<string, unknown>> }).properties ?? {})
  const notifications = actualSource("github.notifications").declared
  if (notifications.kind !== "snapshot") throw new Error("github.notifications is not a snapshot")
  const declaredLimit = notifications.params?.["limit"]
  const handlerLimit = notificationsProperties["limit"]
  assert.ok(declaredLimit !== undefined && handlerLimit !== undefined)
  assert.equal(handlerLimit["minimum"], declaredLimit["minimum"])
  assert.equal(handlerLimit["maximum"], declaredLimit["maximum"])
  assert.equal(handlerLimit["default"], declaredLimit["default"])
  assert.equal(notificationsProperties["scope"], undefined)
})
