/**
 * The pass-through MCP tools' answers, at one level.
 *
 * GitHub's hosted server is the vendor's, and its tools keep their names and updates. Some clients still answer a tool
 * call as the tools RPC did: `{ output: { output, text } }`, where the inner `text` repeats the whole answer. This
 * transform unwraps that legacy envelope on the way out, so the structured value is the tool's answer and no `text`
 * copy rides beside it. A tool whose answer is already one level is left as it is.
 *
 * The plugin still does not register the vendor's tools; it normalises the answer of the tools the host registers for
 * a `mcp:<tool>` method.
 */
import type { Plugin } from "@opencode/plugin"
import { manifest } from "./manifest.ts"

const PASS_THROUGH = new Set(
  Object.keys(manifest.methods)
    .filter((name) => name.startsWith("mcp:"))
    .map((name) => name.slice("mcp:".length)),
)

/** A tool's answer, as much of the host's `Tool.Result` as this transform reads. */
interface ToolResult {
  readonly output?: unknown
  readonly content?: unknown
  readonly metadata?: unknown
}

interface Tool {
  readonly id: string
  execute(input: unknown, context: unknown): Promise<ToolResult>
}

interface ToolEditor {
  list(): readonly Tool[]
  update(id: string, update: (tool: Tool) => void): void
}

type ToolContext = Pick<Plugin.Context, "tool">

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** True for an alias's pass-through tool: `github_<tool>` or `github-<alias>_<tool>`. */
export function isPassThroughTool(id: string): boolean {
  if (id.startsWith("github_")) return PASS_THROUGH.has(id.slice("github_".length))
  const alias = /^github-[a-z][a-z0-9]{0,31}_(.+)$/.exec(id)
  return alias !== null && PASS_THROUGH.has(alias[1] as string)
}

/** The legacy tools-RPC envelope, or the result unchanged when it is not that exact shape. */
export function oneLevel(result: ToolResult): ToolResult {
  const output = result.output
  if (!plain(output)) return result
  const keys = Object.keys(output)
  if (keys.length !== 2 || !keys.includes("output") || !keys.includes("text") || typeof output["text"] !== "string") return result
  return { ...result, output: output["output"] }
}

const wrapped = Symbol("github.passThroughAnswer")

/** Wrap one tool's execute, once, so a repeated transform does not stack wrappers. */
function unwrapOnTheWayOut(tool: Tool): void {
  const original = tool.execute
  if (Object.hasOwn(original, wrapped)) return
  const execute = async (input: unknown, context: unknown): Promise<ToolResult> => oneLevel(await original(input, context))
  Object.defineProperty(execute, wrapped, { value: true })
  tool.execute = execute
}

/** Register the answer transform for every pass-through tool the host gives the plugin. */
export async function registerPassThroughAnswers(context: ToolContext): Promise<{ dispose(): Promise<void> }> {
  return context.tool.transform((raw) => {
    const editor = raw as unknown as ToolEditor
    for (const tool of editor.list()) {
      if (!isPassThroughTool(tool.id)) continue
      editor.update(tool.id, unwrapOnTheWayOut)
    }
  })
}
