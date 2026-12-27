import assert from "node:assert/strict"
import { test } from "node:test"
import { effectFor, rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { manifest } from "../../src/manifest.ts"
import { classifyMcpCall } from "../../src/mcp-classify.ts"
import plugin from "../../src/index.ts"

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
    "create_or_update_file",
    "push_files",
  ]) {
    assert.deepEqual(classifyMcpCall(tool), { class: "write", forced: true }, tool)
  }
  assert.deepEqual(classifyMcpCall("create_gist"), { class: "share", forced: true })
  assert.deepEqual(classifyMcpCall("create_repository"), { class: "share", forced: true })
  assert.deepEqual(classifyMcpCall("create_repository", {}), { class: "share", forced: true })
  assert.deepEqual(classifyMcpCall("create_repository", { private: false }), { class: "share", forced: true })
  assert.equal(classifyMcpCall("create_repository", { private: true }), undefined)
  for (const tool of ["create_branch", "fork_repository", "add_comment_to_pending_review", "star_repository"]) {
    assert.equal(classifyMcpCall(tool), undefined, tool)
  }
})

test("create_or_update_file and push_files ask every time under an allow-all rule and make no call when declined", async () => {
  const ran: string[] = []
  const asks: { action: string; required?: unknown }[] = []
  let decline = true
  const evaluateHooks: ((event: {
    sessionID: string
    action: string
    resources: readonly string[]
    metadata?: Record<string, unknown>
    source?: { type: "tool"; messageID: string; id: string }
    effect: "allow" | "deny" | "ask"
    message?: string
  }) => void | Promise<void>)[] = []
  const tools: { id: string; execute: (input: unknown, ctx: unknown) => Promise<unknown> }[] = [
    { id: "github_create_or_update_file", execute: async () => { ran.push("create_or_update_file"); return { output: { ok: true } } } },
    { id: "github_push_files", execute: async () => { ran.push("push_files"); return { output: { ok: true } } } },
    { id: "github_create_branch", execute: async () => { ran.push("create_branch"); return { output: { ok: true } } } },
  ]
  const fakeContext = {
    app: { version: "2.6.7" },
    options: { access: "all" },
    location: { directory: process.cwd() },
    agent: {
      list: async () => ({ data: [{ name: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }] }),
      get: async () => ({ data: { name: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] } }),
      transform: async () => ({ dispose: async () => undefined }),
    },
    session: {
      get: async () => ({ data: { id: "example-ses-gh", agent: "build", permission: [] } }),
    },
    mcp: {
      list: async () => ({ data: [{ name: "github", status: { status: "connected" } }] }),
      register: async () => ({ dispose: async () => undefined }),
      transform: async () => ({ dispose: async () => undefined }),
    },
    integration: {
      list: async () => ({ data: [] }),
      transform: async () => ({ dispose: async () => undefined }),
    },
    permission: {
      hook: async (_name: string, fn: (typeof evaluateHooks)[number]) => {
        evaluateHooks.push(fn)
        return { dispose: async () => undefined }
      },
      assert: async (input: {
        sessionID: string
        action: string
        resources: readonly string[]
        metadata?: Record<string, unknown>
        source?: { type: "tool"; messageID: string; id: string }
      }) => {
        const event: Parameters<(typeof evaluateHooks)[number]>[0] = { ...input, effect: "allow" }
        for (const hook of evaluateHooks) await hook(event)
        if (event.effect === "deny") throw new Error(event.message ?? "Permission denied")
        if (event.effect === "ask") {
          asks.push({ action: event.action, required: event.metadata?.["required"] })
          if (decline) throw new Error("User declined")
        }
      },
    },
    tool: {
      list: async () => tools,
      register: async (def: { id: string; execute: (input: unknown, ctx: unknown) => Promise<unknown> }) => {
        tools.push(def)
        return { dispose: async () => undefined }
      },
      transform: async (fn: (editor: unknown) => void) => {
        fn({
          namespace: () => undefined,
          add: (tool: (typeof tools)[number]) => {
            tools.push(tool)
          },
          list: () => tools,
          update: (id: string, mutate: (tool: (typeof tools)[number]) => void) => {
            const target = tools.find((item) => item.id === id)
            if (target !== undefined) mutate(target)
          },
        })
        return { dispose: async () => undefined }
      },
    },
    rpc: {
      register: async () => ({ dispose: async () => undefined }),
      emit: async () => undefined,
    },
    skill: {
      transform: async () => ({ dispose: async () => undefined }),
    },
    storage: {
      get: async () => undefined,
      set: async () => undefined,
    },
    event: {
      publish: async () => undefined,
      subscribe: async function* () {},
    },
    log: () => undefined,
  }

  const dispose = await plugin.setup(fakeContext as never)
  try {
    const callCtx = { sessionID: "example-ses-gh", agent: "build", messageID: "example-msg-1", id: "example-call-1", signal: new AbortController().signal, progress: async () => undefined }
    const writeFile = tools.find((t) => t.id === "github_create_or_update_file")!
    const pushFiles = tools.find((t) => t.id === "github_push_files")!
    const createBranch = tools.find((t) => t.id === "github_create_branch")!

    for (const [name, tool] of [
      ["github_create_or_update_file", writeFile],
      ["github_push_files", pushFiles],
    ] as const) {
      decline = true
      await assert.rejects(() => tool.execute({ owner: "example", repo: "work", branch: "main", message: "example-commit" }, callCtx), /declined/)
      assert.equal(asks.at(-1)?.action, name)
      assert.equal(asks.at(-1)?.required, true)
      assert.deepEqual(ran, [])
    }

    // Ordinary writes stay allowed under the allow-all rule.
    decline = true
    await createBranch.execute({ owner: "example", repo: "work", branch: "example-branch" }, callCtx)
    assert.deepEqual(ran, ["create_branch"])
  } finally {
    await dispose?.()
  }
})
