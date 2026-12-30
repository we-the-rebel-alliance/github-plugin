/**
 * Per-call classification for GitHub's pass-through tools that spend quota, overlap declared actions, delete data, or
 * publish content to other people.
 *
 * Triggering Actions workflow work uses Actions minutes, and Copilot assignments or reviews use Copilot capacity.
 * `merge_pull_request`, `create_pull_request` and `issue_write` overlap declared GitHub actions (which use the API
 * directly). `create_or_update_file` and `push_files` write directly to a branch. `create_gist` publishes content
 * anyone with the link can open; `create_repository` is public unless `private: true`. `label_write` and
 * `projects_write` delete when `method` starts with `delete`. The classifier gives each tool its exact class for the
 * access rules and the per-call checks; v0.8.3's allow-by-default policy lets them run under `all`, while
 * `ask-changes` asks before every mutating call and `read-only` denies every non-read call.
 */
type MethodClass = "read" | "write" | "send" | "share" | "delete" | "admin" | "export"

const FORCED_WRITE_TOOLS: ReadonlySet<string> = new Set([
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
])

const FORCED_SHARE_TOOLS: ReadonlySet<string> = new Set(["create_gist"])

const DELETE_METHOD_TOOLS: ReadonlySet<string> = new Set(["label_write", "projects_write"])

function isPrivateRepoInput(input: unknown): boolean {
  return typeof input === "object" && input !== null && !Array.isArray(input) && (input as Record<string, unknown>)["private"] === true
}

function isDeleteMethodInput(input: unknown): boolean {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false
  const method = (input as Record<string, unknown>)["method"]
  return typeof method === "string" && method.startsWith("delete")
}

/** Classify one forced raw tool so a rule alone never runs it silently. */
export function classifyMcpCall(toolName: string, input?: unknown): { readonly class: MethodClass; readonly forced: true } | undefined {
  if (DELETE_METHOD_TOOLS.has(toolName) && isDeleteMethodInput(input)) return { class: "delete", forced: true }
  if (FORCED_SHARE_TOOLS.has(toolName)) return { class: "share", forced: true }
  if (toolName === "create_repository") return isPrivateRepoInput(input) ? undefined : { class: "share", forced: true }
  return FORCED_WRITE_TOOLS.has(toolName) ? { class: "write", forced: true } : undefined
}
