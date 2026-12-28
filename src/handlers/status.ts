/**
 * `status`: what a person and an app read before anything else. It carries no content and no credential.
 *
 * The host range, the version and the account list come from the manifest and the options; `unguardedAgents` names an
 * agent that no longer holds the rules `register` generated, and is never patched. A change of state is one `status`
 * nudge and one `account` nudge per alias whose sign-in state changed, and the same list goes to the account events of
 * the contract's envelope.
 */
import { accountStatuses, STATUS_SCHEMA, statusAnswer, type AccountSignal } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { STILL_CONNECTING } from "../accounts.ts"
import { ADMIN_NOT_CONFIGURED_REASON } from "../provider/broker.ts"
import { EMPTY, unguardedOf, type HandlerRuntime } from "./shared.ts"

/** `status`: name, version, host, state, one entry per alias, unguarded agents and a next step. */
export function statusHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description: "Report plugin version, OpenCode host, each alias state and owner, unguarded agents and one next step. Takes no input. Read this first when setup or sign-in is uncertain; use probe to verify one alias with GitHub.",
    input: EMPTY,
    output: STATUS_SCHEMA,
    async run(_input, call) {
      const signals: Record<string, AccountSignal> = {}
      const problems: string[] = [...runtime.accounts.problems()]
      let connecting = false
      for (const account of runtime.accounts.accounts) {
        const stateOptions = call.sessionID === undefined || call.sessionID === "" ? undefined : { sessionID: call.sessionID }
        const signal = await runtime.accounts.state(account.alias, stateOptions)
        signals[account.alias] = signal
        // A server that is connecting says nothing about the account: no event, and the state last seen stays.
        if (signal.reason === STILL_CONNECTING) {
          connecting = true
          continue
        }
        // The status builder's overall state counts a problem, not an alias in error: report the alias's reason
        // as a problem too, so the plugin never says ready while an account cannot be read.
        if (signal.state === "error" && signal.reason !== undefined) problems.push(signal.reason)
        const held = runtime.statusState.lastAccounts.get(account.alias)
        if (held !== signal.state) {
          runtime.statusState.lastAccounts.set(account.alias, signal.state)
          await call.bus.emit("account", { account: account.alias, state: signal.state })
        }
      }
      const next = runtime.nextStep()
      if (next !== null && problems.length === 0) problems.push(next)
      const unguarded = await unguardedOf(call)
      const statuses = accountStatuses(runtime.accounts.accounts, signals)
      if (runtime.onStatuses !== undefined) await runtime.onStatuses(statuses)
      runtime.accountEvents.record(statuses.filter((status) => status.reason !== STILL_CONNECTING), {
        traceparent: call.traceparent,
        ...(call.tracestate === undefined ? {} : { tracestate: call.tracestate }),
      })
      const answer = statusAnswer({
        manifest: runtime.manifest,
        version: runtime.version,
        hostVersion: runtime.hostVersion,
        accounts: statuses,
        problems,
        unguardedAgents: unguarded,
      })
      if (connecting) {
        const onlyConnecting =
          problems.length === 0 &&
          unguarded.ok &&
          answer.accounts.every((account) => account.state !== "error" || account.reason === STILL_CONNECTING)
        return {
          ...answer,
          state: "error",
          nextStep:
            onlyConnecting || answer.nextStep === null
              ? "Ask again in a few seconds."
              : answer.nextStep,
        }
      }
      const waiting = answer.accounts.find((account) => account.state === "needs_sign_in")
      const resolvedAnswer =
        answer.state === "needs_sign_in" && waiting !== undefined && waiting.reason === ADMIN_NOT_CONFIGURED_REASON
          ? { ...answer, nextStep: ADMIN_NOT_CONFIGURED_REASON }
          : answer.state === "needs_sign_in" && waiting !== undefined && runtime.accounts.isBroker?.(waiting.alias) === true
            ? {
                ...answer,
                nextStep: `Authorise GitHub for the account "${waiting.alias}" in your workspace connector settings, then try again.`,
              }
            : answer
      if (runtime.statusState.last !== resolvedAnswer.state) {
        runtime.statusState.last = resolvedAnswer.state
        await call.bus.emit("status", { state: resolvedAnswer.state })
      }
      return resolvedAnswer
    },
  }
}
