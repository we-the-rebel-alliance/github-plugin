/**
 * `accounts_list`: every signed-in GitHub account alias, in options order, marked untrusted.
 */
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { EMPTY, type HandlerRuntime } from "./shared.ts"

const ACCOUNTS_LIST_OUTPUT = {
  type: "object",
  properties: {
    accounts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          account: { type: "string", minLength: 1 },
          login: { type: "string", minLength: 1 },
          host: { type: "string", minLength: 1 },
          active: { type: "boolean" },
        },
        required: ["account", "login", "active"],
        additionalProperties: false,
      },
    },
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["accounts", "trust"],
  additionalProperties: false,
} as const

/** List every signed-in GitHub alias without failing on signed-out aliases. */
export function accountsListHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description: "List every signed-in GitHub alias with its login, host and active flag; takes no input and omits signed-out aliases. Use status to see every alias state, problems and next step, or probe to verify one alias token.",
    input: EMPTY,
    output: ACCOUNTS_LIST_OUTPUT,
    async run(_input, call: MethodCall) {
      const accounts: Array<Record<string, unknown>> = []
      for (const profile of runtime.accounts.accounts) {
        try {
          const credential = await runtime.accounts.read(profile.alias, call.signal)
          accounts.push({
            account: profile.alias,
            login: credential.login,
            ...(credential.host === undefined ? {} : { host: credential.host }),
            active: true,
          })
        } catch {
          // A signed-out or unavailable alias is omitted; `status` reports its state.
        }
      }
      return { accounts, trust: TRUST }
    },
  }
}
