/** `runs`: one repository's Actions workflow runs as the contract's `table` output in a snapshot envelope. */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { credentialFor, refuseSource, type HandlerRuntime } from "./shared.ts"
import { SOURCE } from "../provider/events.ts"
import { checkRepositoryScope, parseRepoTable, repoTableInput, TABLE_SNAPSHOT } from "./table-read.ts"

/** `runs`: a repository's Actions workflow runs as a table snapshot, newest first. */
export function runsHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "List one repository's Actions workflow runs as a table snapshot, newest first, at most 100 rows: id, name, workflow, branch, status, conclusion, event, timestamps and URL. Inputs: owner, repo, limit (1-100, default 50), scope, source. Use get_job_logs for logs.",
    input: repoTableInput("The most workflow runs to answer, newest first."),
    output: TABLE_SNAPSHOT,
    async run(input, call) {
      if (input.source !== undefined && (typeof input.source !== "string" || input.source !== SOURCE)) refuseSource(runtime.plugin, String(input.source))
      const request = parseRepoTable(input)
      checkRepositoryScope(runtime, call.account, input)
      const credential = await credentialFor(runtime, call)
      try {
        const snapshot = await runtime.provider.runs({ credential, request, now: runtime.clock(), signal: call.signal })
        return { account: call.account, ...snapshot }
      } catch (error) {
        if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") await runtime.accounts.mark(call.account, error.what)
        throw error
      }
    },
  }
}
