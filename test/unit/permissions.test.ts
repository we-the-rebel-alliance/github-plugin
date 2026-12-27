import assert from "node:assert/strict"
import { test } from "node:test"
import { effectFor, rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { manifest } from "../../src/manifest.ts"
import { classifyMcpCall } from "../../src/mcp-classify.ts"

const api = manifest.methods["api"]!
const mcpRead = manifest.methods["mcp:get_me"]!

test("api asks on every call at all and ask-changes, and is off at read-only", () => {
  assert.equal(api.class, "admin")
  assert.equal(api.effect, "ask")
  assert.equal(effectFor(api, "all"), "ask")
  assert.equal(effectFor(api, "ask-changes"), "ask")
  assert.equal(effectFor(api, "read-only"), "deny")
})

test("the generated rules carry the api ask at every level where it runs", () => {
  for (const level of ["all", "ask-changes"] as const) {
    const rule = rulesFor(manifest, level, ["default"]).find((held) => held.action === "github.api" && held.resource === "*")
    assert.equal(rule?.effect, "ask", level)
  }
  const readOnly = rulesFor(manifest, "read-only", ["default"]).find((held) => held.action === "github.api" && held.resource === "*")
  assert.equal(readOnly?.effect, "deny")
})

test("a declared pass-through MCP read still runs at read-only", () => {
  assert.equal(mcpRead.class, "read")
  assert.equal(effectFor(mcpRead, "read-only"), "allow")
  const rule = rulesFor(manifest, "read-only", ["default"]).find((held) => held.action === "github_get_me" && held.resource === "*")
  assert.equal(rule?.effect, "allow")
})

test("the api action's preview is a read and its commit keeps the api ask", () => {
  const plan = manifest.methods["plan_api"]!
  const commit = manifest.methods["commit_api"]!
  assert.equal(plan.class, "read")
  assert.equal(effectFor(plan, "read-only"), "allow")
  assert.equal(commit.class, "admin")
  assert.equal(commit.effect, "ask")
  assert.equal(effectFor(commit, "all"), "ask")
  assert.equal(effectFor(commit, "ask-changes"), "ask")
  assert.equal(effectFor(commit, "read-only"), "deny")
  const rule = rulesFor(manifest, "all", ["default"]).find((held) => held.action === "github.commit_api" && held.resource === "*")
  assert.equal(rule?.effect, "ask")
})

test("every non-read method is denied at read-only and asks at ask-changes, while previews stay reads", () => {
  const rules = rulesFor(manifest, "read-only", ["work", "personal"])
  for (const [name, item] of Object.entries(manifest.methods)) {
    if (item.class === "read") {
      assert.equal(effectFor(item, "read-only"), "allow", name)
      continue
    }
    assert.equal(effectFor(item, "read-only"), "deny", name)
    if (name.startsWith("mcp:")) {
      const strict = ["send", "share", "delete", "admin", "export"].includes(item.class)
      assert.equal(item.effect, strict ? "ask" : undefined, name)
      assert.equal(effectFor(item, "ask-changes"), "ask", `${name} at ask-changes`)
      assert.equal(effectFor(item, "all"), strict ? "ask" : "allow", `${name} at all`)
      continue
    }
    assert.equal(effectFor(item, "ask-changes"), "ask", name)
    assert.equal(rules.find((rule) => rule.action === `github.${name}` && rule.resource === "*")?.effect, "deny", name)
  }
  for (const [name, item] of Object.entries(manifest.methods)) {
    if (item.plans !== true) continue
    assert.equal(effectFor(item, "read-only"), "allow", name)
    assert.equal(rules.find((rule) => rule.action === `github.${name}` && rule.resource === "*")?.effect, "allow", name)
  }
})

test("every raw MCP mutation works by class, while a raw MCP read remains allowed in read-only", () => {
  const mutations = Object.entries(manifest.methods).filter(([name, item]) => name.startsWith("mcp:") && item.class !== "read")
  assert.equal(mutations.length, 37)
  for (const [name, item] of mutations) {
    const strict = ["send", "share", "delete", "admin", "export"].includes(item.class)
    assert.equal(item.effect, strict ? "ask" : undefined, name)
    assert.equal(effectFor(item, "all"), strict ? "ask" : "allow", `${name} at all`)
    assert.equal(effectFor(item, "ask-changes"), "ask", `${name} at ask-changes`)
    assert.equal(effectFor(item, "read-only"), "deny", `${name} at read-only`)
    const rule = rulesFor(manifest, "read-only", ["work"]).find((held) => held.action === `github-work_${name.slice(4)}` && held.resource === "*")
    assert.equal(rule?.effect, "deny", `${name} at read-only`)
  }
  assert.equal(effectFor(manifest.methods["mcp:list_issues"]!, "read-only"), "allow")
})

test("forced raw tools ask every time while private repository creation and ordinary writes stay unclassified", () => {
  for (const tool of [
    "actions_run_trigger",
    "assign_copilot_to_issue",
    "assign_copilot_to_issue_with_intent",
    "create_pull_request_with_copilot",
    "request_copilot_review",
    "merge_pull_request",
    "create_pull_request",
    "issue_write",
  ]) {
    assert.deepEqual(classifyMcpCall(tool), { class: "write", forced: true }, tool)
  }
  assert.deepEqual(classifyMcpCall("create_gist"), { class: "share", forced: true })
  assert.deepEqual(classifyMcpCall("create_repository"), { class: "share", forced: true })
  assert.deepEqual(classifyMcpCall("create_repository", {}), { class: "share", forced: true })
  assert.deepEqual(classifyMcpCall("create_repository", { private: false }), { class: "share", forced: true })
  assert.equal(classifyMcpCall("create_repository", { private: true }), undefined)
  for (const tool of ["create_branch", "star_repository"]) {
    assert.equal(classifyMcpCall(tool), undefined, tool)
  }
})
