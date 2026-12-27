/**
 * `events_list`: the activity source's one read (contract §7). The input, its normalization and the page come from the
 * contract's `events` module; this handler checks what only the plugin knows (the source) and asks the provider.
 */
import { EVENTS_LIST_INPUT_SCHEMA, parseEventsListInput, SourceError, PAGE_SCHEMA } from "@we-the-rebel-alliance/plugin-contract/events"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { credentialFor, grantRevisionOf, refuseInput, refuseSource, serviceOf, type HandlerRuntime } from "./shared.ts"
import { SOURCE } from "../provider/events.ts"

/** `events_list`: one account's page of GitHub activity, oldest first, with a cursor bound to the account and sign-in. */
export function eventsListHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "List one account's GitHub activity since a cursor or since (default 24h ago), oldest first: involved issues and pull requests, authored commits and readable notifications. Inputs: source (\"github\"), cursor, since, limit. Keep cursor with same account. Use issues or notifications for snapshots.",
    input: EVENTS_LIST_INPUT_SCHEMA,
    output: PAGE_SCHEMA,
    async run(input, call) {
      const parsed = parseEventsListInput(input)
      if (!parsed.ok) refuseInput(parsed.problems)
      if (Object.hasOwn(input, "scope") || parsed.value.scope !== undefined) {
        refuseInput(["scope is not a filter of github.activity; the activity source is read whole"])
      }
      if (parsed.value.source !== undefined && parsed.value.source !== SOURCE) refuseSource(runtime.plugin, parsed.value.source)
      if (runtime.repositories(call.account) !== undefined) {
        throw new SourceError({
          code: "PERMISSION_DENIED",
          what: "the activity source spans every repository the sign-in can see and cannot be restricted to a repositories ceiling",
          next: "Remove the account's repositories ceiling, or use a repository-scoped method.",
        })
      }
      const credential = await credentialFor(runtime, call)
      try {
        return await runtime.provider.page({
          credential,
          request: {
            alias: call.account,
            login: credential.login,
            userId: credential.id,
            host: credential.host,
            issuer: credential.issuer,
            request: parsed.value,
            now: runtime.clock(),
            service: serviceOf(credential),
            consent: manifestHash(runtime.manifest),
            grant: grantRevisionOf(call.principal),
            accountRevision: credential.revision ?? `${credential.host ?? "github.com"}|${credential.issuer ?? `https://${credential.host ?? "github.com"}`}|${credential.id}|${credential.login}`,
          },
          signal: call.signal,
        })
      } catch (error) {
        if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") await runtime.accounts.mark(call.account, error.what)
        throw error
      }
    },
  }
}
