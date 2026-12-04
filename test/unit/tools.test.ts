import assert from "node:assert/strict"
import { test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { isPassThroughTool, registerPassThroughAnswers } from "../../src/tools.ts"

interface FakeResult {
  readonly output?: unknown
  readonly content?: unknown
  readonly metadata?: unknown
}

interface FakeTool {
  readonly id: string
  execute(input: unknown, context: unknown): Promise<FakeResult>
}

function editorFor(tools: FakeTool[]) {
  return {
    list: () => tools,
    update(id: string, update: (tool: FakeTool) => void) {
      const tool = tools.find((item) => item.id === id)
      if (tool !== undefined) update(tool)
    },
  }
}

function contextFor(editor: ReturnType<typeof editorFor>): Pick<Plugin.Context, "tool"> {
  return {
    tool: {
      transform: async (callback: (value: typeof editor) => void) => {
        callback(editor)
        return { dispose: async () => undefined }
      },
    },
  } as unknown as Pick<Plugin.Context, "tool">
}

const legacyEnvelope = async (): Promise<FakeResult> => ({
  output: { output: { issues: [{ number: 1 }] }, text: '{"issues":[{"number":1}]}' },
  content: '{"output":{"issues":[{"number":1}]},"text":"{\\"issues\\":[]}"}',
})

test("a pass-through tool's legacy envelope is one level, with no text copy", async () => {
  const tool: FakeTool = { id: "github_list_issues", execute: legacyEnvelope }
  const context = contextFor(editorFor([tool]))
  const registration = await registerPassThroughAnswers(context)
  try {
    const answer = await tool.execute({}, {})
    assert.deepEqual(answer.output, { issues: [{ number: 1 }] })
    assert.equal(Object.hasOwn(answer.output as object, "text"), false)
    assert.equal(answer.content, '{"output":{"issues":[{"number":1}]},"text":"{\\"issues\\":[]}"}')
  } finally {
    await registration.dispose()
  }
})

test("an alias's pass-through tool is unwrapped, and an own method or a one-level answer is left alone", async () => {
  const alias: FakeTool = { id: "github-work_search_pull_requests", execute: legacyEnvelope }
  const own: FakeTool = { id: "github_issues", execute: legacyEnvelope }
  const already: FakeTool = {
    id: "github_get_me",
    execute: async () => ({ output: { login: "ana-work" }, content: '{"login":"ana-work"}' }),
  }
  const context = contextFor(editorFor([alias, own, already]))
  const registration = await registerPassThroughAnswers(context)
  try {
    assert.deepEqual((await alias.execute({}, {})).output, { issues: [{ number: 1 }] })
    assert.deepEqual((await own.execute({}, {})).output, { output: { issues: [{ number: 1 }] }, text: '{"issues":[{"number":1}]}' })
    assert.deepEqual((await already.execute({}, {})).output, { login: "ana-work" })
    // A second transform must not stack another wrapper.
    const again = await registerPassThroughAnswers(context)
    try {
      assert.deepEqual((await alias.execute({}, {})).output, { issues: [{ number: 1 }] })
    } finally {
      await again.dispose()
    }
  } finally {
    await registration.dispose()
  }
})

test("only a pass-through tool id is wrapped", () => {
  for (const id of ["github_list_issues", "github-work_list_issues", "github-personal_search_issues"]) {
    assert.equal(isPassThroughTool(id), true, id)
  }
  for (const id of ["github_issues", "github_api", "github_events_list", "github_status", "other_list_issues"]) {
    assert.equal(isPassThroughTool(id), false, id)
  }
})
