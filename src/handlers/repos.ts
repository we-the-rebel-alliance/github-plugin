/** `repos`: the signed-in user's repositories as the contract's `table` output in a snapshot envelope. */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { credentialFor, refuseInput, refuseSource, type HandlerRuntime } from "./shared.ts"
import { SOURCE } from "../provider/events.ts"
import { TABLE_SNAPSHOT } from "./table-read.ts"

const INPUT: JsonSchema = {
  type: "object",
  properties: {
    source: { type: "string", description: "The source to read; only github." },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 50, description: "The most repositories to answer, most recently updated first." },
  },
  additionalProperties: false,
}

/** `repos`: the signed-in user's repositories as a table snapshot, most recently updated first. */
export function reposHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "List the signed-in user's accessible repositories as a table snapshot, most recently updated first, at most 100 rows: full name, owner, private, archived, fork, language, stars, updated and URL. Inputs: limit (1-50), source. An account with a repositories ceiling refuses this whole-account read.",
    input: INPUT,
    output: TABLE_SNAPSHOT,
    async run(input, call) {
      if (input.source !== undefined && (typeof input.source !== "string" || input.source !== SOURCE)) refuseSource(runtime.plugin, String(input.source))
      if (Object.hasOwn(input, "scope")) refuseInput(["scope is not a filter of github.repos; the repository list is read whole"])
      const limit = input.limit
      if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100)) {
        refuseInput(["limit must be an integer from 1 to 100"])
      }
      if (runtime.repositories(call.account) !== undefined) {
        throw new SourceError({
          code: "PERMISSION_DENIED",
          what: "the repositories source spans every repository the sign-in can see and cannot be restricted to a repositories ceiling",
          next: "Remove the account's repositories ceiling, or use a repository-scoped method.",
        })
      }
      const credential = await credentialFor(runtime, call)
      try {
        const snapshot = await runtime.provider.repos({ credential, request: { ...(limit === undefined ? {} : { limit }) }, now: runtime.clock(), signal: call.signal })
        return { account: call.account, ...snapshot }
      } catch (error) {
        if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") await runtime.accounts.mark(call.account, error.what)
        throw error
      }
    },
  }
}
