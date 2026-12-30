/** `workflows`: one repository's Actions workflow definitions as the contract's `table` output in a snapshot envelope. */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { credentialFor, refuseSource, type HandlerRuntime } from "./shared.ts"
import { SOURCE } from "../provider/events.ts"
import { checkRepositoryScope, parseRepoTable, repoTableInput, TABLE_SNAPSHOT } from "./table-read.ts"

/** `workflows`: a repository's Actions workflow definitions as a table snapshot. */
export function workflowsHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "List one repository's Actions workflow definitions as a table snapshot, at most 100 rows: id, name, path, state, timestamps and URL. Inputs: owner, repo, limit (1-100, default 50), scope, source. Use runs for recent executions.",
    input: repoTableInput("The most workflows to answer."),
    output: TABLE_SNAPSHOT,
    async run(input, call) {
      if (input.source !== undefined && (typeof input.source !== "string" || input.source !== SOURCE)) refuseSource(runtime.plugin, String(input.source))
      const request = parseRepoTable(input)
      checkRepositoryScope(runtime, call.account, input)
      const credential = await credentialFor(runtime, call)
      try {
        const snapshot = await runtime.provider.workflows({ credential, request, now: runtime.clock(), signal: call.signal })
        return { account: call.account, ...snapshot }
      } catch (error) {
        if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") await runtime.accounts.mark(call.account, error.what)
        throw error
      }
    },
  }
}
