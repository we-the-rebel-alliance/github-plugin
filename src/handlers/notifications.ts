/**
 * `notifications`: the signed-in user's inbox as the contract's `inbox` snapshot.
 *
 * A dashboard reads this through the `github.notifications` source; an agent may read the same inbox directly. The
 * answer is the snapshot envelope `{ account, data, asOf, trust }` with the contract's `inbox` output in `data`, and no
 * copy of it in text.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { credentialFor, refuseInput, refuseSource, type HandlerRuntime } from "./shared.ts"
import { SOURCE } from "../provider/events.ts"
import { endpointsFor } from "../provider/endpoints.ts"

const INBOX = outputValidator("inbox")?.jsonSchema()
if (INBOX === undefined) throw new Error("the contract has no inbox output")

/** The snapshot envelope around the contract's `inbox` output. */
const SNAPSHOT: JsonSchema = {
  type: "object",
  properties: {
    account: { type: "string" },
    data: INBOX,
    asOf: { type: "string" },
    trust: { type: "string", const: "untrusted" },
  },
  required: ["account", "data", "asOf", "trust"],
  additionalProperties: false,
}

const INPUT: JsonSchema = {
  type: "object",
  properties: {
    source: { type: "string", description: "The source to read; only github." },
    limit: { type: "integer", minimum: 1, maximum: 30, default: 20, description: "The most notifications to list, newest first; default 20." },
  },
  additionalProperties: false,
}

/** `notifications`: the signed-in user's newest notifications as the contract's `inbox`. */
export function notificationsHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Read the signed-in user's GitHub notifications as an inbox snapshot, newest first: id, title, repository, time, URL and important marker; unread counts only a whole inbox. Inputs: source (\"github\"), limit (1-30, default 20). Use list_notifications for filters.",
    input: INPUT,
    output: SNAPSHOT,
    async run(input, call) {
      const source = input.source
      if (source !== undefined && (typeof source !== "string" || source !== SOURCE)) refuseSource(runtime.plugin, String(source))
      if (Object.hasOwn(input, "scope")) refuseInput(["scope is not a filter of github.notifications; the inbox source is read whole"])
      const limit = input.limit
      if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 30)) {
        refuseInput(["limit must be an integer from 1 to 30"])
      }
      if (runtime.repositories(call.account) !== undefined) {
        throw new SourceError({
          code: "PERMISSION_DENIED",
          what: "the notifications inbox spans every repository and cannot be restricted to a repositories ceiling",
          next: "Remove the account's repositories ceiling, or use a repository-scoped method.",
        })
      }
      const credential = await credentialFor(runtime, call)
      try {
        const snapshot = await runtime.provider.notifications({
          credential,
          request: { ...(limit === undefined ? {} : { limit }) },
          web: endpointsFor(credential.host).web,
          now: runtime.clock(),
          signal: call.signal,
        })
        return { account: call.account, ...snapshot }
      } catch (error) {
        if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") await runtime.accounts.mark(call.account, error.what)
        throw error
      }
    },
  }
}
