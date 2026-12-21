import assert from "node:assert/strict"
import { test } from "node:test"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest, packageName, version } from "../../src/manifest.ts"

const methods = Object.entries(manifest.methods)

test("the package is the github plugin at 0.0.10", () => {
  assert.equal(packageName, "@we-the-rebel-alliance/github-plugin")
  assert.equal(version, "0.0.10")
  assert.equal(manifest.plugin.name, "github")
  assert.equal(manifest.plugin.title, "GitHub")
  assert.equal(manifest.plugin.vendor.id, "github")
})

test("the manifest is the contract's, and the namespace line fits its budget", () => {
  const checked = checkManifest(manifest)
  assert.equal(checked.ok, true, checked.ok ? "" : checked.problems.join("; "))
  assert.ok(manifest.plugin.summary.length <= 400)
  assert.equal(manifest.plugin.host.opencode, ">=2.5.1 <2.7.0")
  assert.deepEqual(manifest.plugin.host.tested, ["2.6.4", "2.5.1"])
})

test("every callable is declared once: 125 methods, the inventory's classes", () => {
  assert.equal(methods.length, 125)
  const classes = methods.reduce<Record<string, number>>((counts, [, item]) => {
    counts[item.class] = (counts[item.class] ?? 0) + 1
    return counts
  }, {})
  assert.deepEqual(classes, { read: 77, write: 35, send: 7, delete: 2, admin: 4 })
  assert.equal(methods.filter(([name]) => name.startsWith("mcp:")).length, 98)
  assert.equal(new Set(methods.map(([name]) => name)).size, methods.length)
})

test("the methods that take an account say so, and only status, accounts_list and a commit take none", () => {
  for (const [name, item] of methods) {
    if (name === "status" || name === "accounts_list" || item.commits !== undefined) assert.equal(item.accounts, "none", name)
    else assert.equal(item.accounts, "optional", name)
  }
  assert.equal(manifest.methods["probe"]?.class, "read")
  assert.deepEqual(manifest.methods["probe"]?.operations, ["users.get"])
  assert.deepEqual(manifest.methods["events_list"]?.operations, ["search.issues", "search.commits", "notifications.list"])
  assert.equal(manifest.methods["api"]?.class, "admin")
  assert.deepEqual(manifest.methods["api"]?.operations, ["rest.read", "rest.write", "graphql.query", "graphql.mutation", "download", "upload"])
})

test("a pass-through tool's operation is its own name, and the dangerous names carry their class", () => {
  for (const [name, item] of methods) {
    if (!name.startsWith("mcp:")) continue
    assert.deepEqual(item.operations, [name.slice(4)], name)
  }
  assert.equal(manifest.methods["mcp:delete_file"]?.class, "delete")
  assert.equal(manifest.methods["mcp:delete_repository"]?.class, "delete")
  assert.equal(manifest.methods["mcp:add_issue_comment"]?.class, "send")
  assert.equal(manifest.methods["mcp:update_issue_comment"]?.class, "send")
  assert.equal(manifest.methods["mcp:create_repository_ruleset"]?.class, "admin")
  assert.equal(manifest.methods["mcp:custom_properties_write"]?.class, "admin")
})

test("the activity source is declared once, with its service, operations and limits", () => {
  assert.equal(manifest.sources.length, 4)
  const source = manifest.sources[0]!
  assert.equal(source.id, "github.activity")
  assert.equal(source.kind, "events")
  assert.equal(source.category, "code")
  assert.equal(source.method, "events_list")
  assert.deepEqual(source.input, { source: "github" })
  assert.equal(typeof source.service === "object" ? source.service.id : source.service, "github.activity")
  assert.equal(source.private, true)
  assert.equal(source.cost?.class, "free")
  assert.ok((source.maxBytes ?? 0) > 0 && (source.maxBytes ?? 0) <= 1_048_576)
  const operations = manifest.methods["events_list"]?.operations ?? []
  for (const operation of source.operations ?? []) assert.ok(operations.includes(operation), operation)
})

test("the issues source is a snapshot table with a repository's owner, repo, state, kind and limit", () => {
  const source = manifest.sources.find((item) => item.id === "github.issues")
  assert.ok(source !== undefined)
  assert.equal(source.kind, "snapshot")
  if (source.kind !== "snapshot") return
  assert.equal(source.output, "table")
  assert.equal(source.category, "code")
  assert.equal(source.method, "issues")
  assert.deepEqual(source.input, { source: "github" })
  assert.equal(typeof source.service === "object" ? source.service.id : source.service, "github.issues")
  assert.equal(source.private, true)
  assert.equal(source.cost?.class, "free")
  assert.ok((source.maxBytes ?? 0) > 0 && (source.maxBytes ?? 0) <= 1_048_576)
  assert.equal(source.params?.["owner"]?.required, true)
  assert.equal(source.params?.["repo"]?.required, true)
  assert.deepEqual(source.params?.["state"]?.enum, ["open", "closed", "all"])
  assert.deepEqual(source.params?.["kind"]?.enum, ["issues", "pull_requests", "both"])
  assert.equal(source.params?.["limit"]?.maximum, 100)
  const operations = manifest.methods["issues"]?.operations ?? []
  for (const operation of source.operations ?? []) assert.ok(operations.includes(operation), operation)
})

test("the pulls source shares the issues method, and its input selects pull requests alone", () => {
  const source = manifest.sources.find((item) => item.id === "github.pulls")
  assert.ok(source !== undefined)
  assert.equal(source.kind, "snapshot")
  if (source.kind !== "snapshot") return
  assert.equal(source.output, "table")
  assert.equal(source.category, "code")
  assert.equal(source.method, "issues")
  assert.deepEqual(source.input, { kind: "pull_requests" })
  assert.equal(typeof source.service === "object" ? source.service.id : source.service, "github.pulls")
  assert.equal(source.private, true)
  assert.equal(source.maxBytes, 262_144)
  assert.equal(source.params?.["owner"]?.required, true)
  assert.equal(source.params?.["repo"]?.required, true)
  assert.deepEqual(source.params?.["state"]?.enum, ["open", "closed", "all"])
  // The fixed input's own key cannot be a param, so the source says pull requests one way only.
  assert.equal(source.params?.["kind"], undefined)
  const operations = manifest.methods["issues"]?.operations ?? []
  for (const operation of source.operations ?? []) assert.ok(operations.includes(operation), operation)
})

test("the notifications source is an inbox snapshot read by the notifications method", () => {
  const source = manifest.sources.find((item) => item.id === "github.notifications")
  assert.ok(source !== undefined)
  assert.equal(source.kind, "snapshot")
  if (source.kind !== "snapshot") return
  assert.equal(source.output, "inbox")
  assert.equal(source.category, "code")
  assert.equal(source.method, "notifications")
  assert.deepEqual(source.input, { source: "github" })
  assert.equal(typeof source.service === "object" ? source.service.id : source.service, "github.notifications")
  assert.deepEqual(source.signals, ["bus"])
  assert.equal(source.private, true)
  assert.equal(source.cost?.class, "free")
  assert.equal(source.maxBytes, 65_536)
  assert.equal(source.params?.["limit"]?.maximum, 30)
  assert.equal(source.params?.["limit"]?.default, 20)
  assert.deepEqual(manifest.methods["notifications"]?.operations, ["notifications.list"])
  assert.equal(manifest.methods["notifications"]?.class, "read")
})

/** Every property an action's input schema declares, recursively, must carry a title. */
function untitledProperties(schema: unknown, path: string): string[] {
  if (typeof schema !== "object" || schema === null) return []
  const record = schema as Record<string, unknown>
  const problems: string[] = []
  const properties = record["properties"]
  if (typeof properties === "object" && properties !== null && !Array.isArray(properties)) {
    for (const [key, value] of Object.entries(properties as Record<string, unknown>)) {
      if (typeof value !== "object" || value === null || typeof (value as Record<string, unknown>)["title"] !== "string") problems.push(`${path}.${key}`)
      problems.push(...untitledProperties(value, `${path}.${key}`))
    }
  }
  const items = record["items"]
  if (typeof items === "object" && items !== null) problems.push(...untitledProperties(items, `${path}[]`))
  const anyOf = record["anyOf"]
  if (Array.isArray(anyOf)) for (const [index, item] of anyOf.entries()) problems.push(...untitledProperties(item, `${path}.anyOf[${index}]`))
  return problems
}

test("the plugin's own writes are declared as actions, and pass-through tools are not", () => {
  assert.deepEqual(Object.keys(manifest.events).sort(), ["account", "changed", "status"])
  assert.deepEqual(manifest.actions.map((item) => item.id), [
    "github.api",
    "github.revoke",
    "github.comment",
    "github.issue-create",
    "github.issue-update",
    "github.pr-review",
    "github.pr-merge",
    "github.pr-create",
    "github.label-add",
    "github.notification-read",
  ])
  const action = manifest.actions[0]!
  assert.equal(action.id, "github.api")
  assert.equal(action.effect, "irreversible")
  assert.equal(manifest.methods[action.preview]?.class, "read")
  assert.equal(manifest.methods[action.preview]?.plans, true)
  assert.equal(manifest.methods[action.commit]?.commits, action.preview)
  assert.equal(manifest.methods[action.commit]?.class, "admin")
  assert.notEqual(action.preview, action.commit)
  assert.equal(action.input["type"], "object")
  assert.deepEqual(untitledProperties(action.input, action.id), [])
  const revokeAction = manifest.actions[1]!
  assert.equal(revokeAction.effect, "local")
  assert.equal(manifest.methods[revokeAction.preview]?.plans, true)
  assert.equal(manifest.methods[revokeAction.commit]?.commits, revokeAction.preview)
  assert.deepEqual(untitledProperties(revokeAction.input, revokeAction.id), [])
  // D12: an mcp: write is the vendor's tool, so it is declared as a method and never as an action.
  const mcpWrites = methods.filter(([name, item]) => name.startsWith("mcp:") && item.class !== "read")
  assert.ok(mcpWrites.length > 0)
  for (const [name] of mcpWrites) assert.ok(!manifest.actions.some((held) => held.commit === `commit_${name.slice(4)}`), name)
  for (const [name, item] of methods) {
    if (item.plans !== true) continue
    assert.equal(Object.values(manifest.methods).filter((held) => held.commits === name).length, 1, name)
  }
})

test("every typed action names its own preview and commit, with a titled input, its effect and its sources", () => {
  for (const action of manifest.actions.slice(2)) {
    assert.match(action.id, /^github\.[a-z][a-z0-9-]*$/, action.id)
    assert.equal(manifest.methods[action.preview]?.class, "read", action.id)
    assert.equal(manifest.methods[action.preview]?.plans, true, action.id)
    assert.equal(manifest.methods[action.commit]?.commits, action.preview, action.id)
    assert.notEqual(manifest.methods[action.commit]?.class, "read", action.id)
    assert.notEqual(action.preview, action.commit, action.id)
    assert.equal(action.input["type"], "object", action.id)
    assert.deepEqual(untitledProperties(action.input, action.id), [], action.id)
    assert.ok(typeof action.title === "string" && action.title.length > 0, action.id)
    assert.ok(Array.isArray(action.appliesTo?.sources) && (action.appliesTo?.sources.length ?? 0) > 0, action.id)
    for (const prefix of action.appliesTo?.sources ?? []) {
      assert.ok(manifest.sources.some((source) => source.id === prefix || source.id.startsWith(`${prefix}.`)), `${action.id}: ${prefix}`)
    }
  }
  // A merge cannot be undone, and a label or a notification read can.
  const merge = manifest.actions.find((action) => action.id === "github.pr-merge")
  assert.equal(merge?.effect, "irreversible")
  assert.equal(merge?.reversible, undefined)
  for (const id of ["github.label-add", "github.notification-read"]) {
    const action = manifest.actions.find((held) => held.id === id)
    assert.equal(action?.effect, "local", id)
    assert.equal(action?.reversible, true, id)
  }
  for (const id of ["github.comment", "github.pr-review"]) {
    assert.equal(manifest.actions.find((held) => held.id === id)?.effect, "notify", id)
  }
})

test("every commit takes only { planId }, so it is declared accounts: none and refuses an account", () => {
  const commits = methods.filter(([, item]) => item.commits !== undefined)
  assert.equal(commits.length, 10)
  for (const [name, item] of commits) {
    assert.equal(item.accounts, "none", name)
    // The register's commit input is { planId } alone, so an account in it is a bad input, not an ignored field.
    assert.deepEqual(Object.keys(COMMIT_INPUT.properties ?? {}), ["planId"], name)
  }
})

test("a pull request action names github.pulls as well as github.issues, so a PR write nudges both", () => {
  const pulls = manifest.sources.find((item) => item.id === "github.pulls")
  assert.ok(pulls !== undefined)
  for (const id of ["github.pr-review", "github.pr-merge", "github.pr-create", "github.label-add", "github.issue-update", "github.comment"]) {
    const action = manifest.actions.find((held) => held.id === id)
    assert.ok(action !== undefined, id)
    assert.ok((action.appliesTo?.sources ?? []).includes("github.pulls"), `${id}: github.pulls`)
    assert.ok((action.appliesTo?.sources ?? []).includes("github.issues"), `${id}: github.issues`)
  }
})

test("the options carry access, accounts and the plugin's own settings, each with a default where it has one", () => {
  const options = manifest.options as { properties: Record<string, Record<string, unknown>> }
  assert.deepEqual(options.properties["access"]?.enum, ["all", "ask-changes", "read-only"])
  assert.equal(options.properties["access"]?.default, "all")
  assert.equal((options.properties["allowUntestedHost"] as { default?: unknown } | undefined)?.default, false)
  assert.ok(options.properties["accounts"] !== undefined)
  const profile = (options.properties["accounts"] as { additionalProperties?: { properties?: Record<string, unknown> } }).additionalProperties
  assert.ok(profile?.properties?.["host"] !== undefined)
  assert.deepEqual(manifest.accounts?.via, "mcp")
})
