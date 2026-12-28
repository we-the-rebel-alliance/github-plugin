/**
 * `accounts_add` and `accounts_remove`: runtime management of dynamic accounts through the contract's
 * `createDynamicAccountsManager`, without editing `opencode.json` or restarting the plugin.
 */
import { ACCOUNTS_ADD_SCHEMA, ACCOUNTS_REMOVE_SCHEMA, type DynamicAccountAddInput, type DynamicAccountErrorCode, type DynamicAccountRemoveInput } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError, type ErrorCode } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import type { HandlerRuntime } from "./shared.ts"

const ADD_OUTPUT: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    addedAt: { type: "string", minLength: 1 },
    label: { type: "string", minLength: 1 },
    ownerId: { type: "string", minLength: 1 },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "addedAt", "problems"],
  additionalProperties: false,
}

const REMOVE_OUTPUT: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    removed: { type: "boolean", const: true },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "removed", "problems"],
  additionalProperties: false,
}

function errorCodeFor(code: DynamicAccountErrorCode): ErrorCode {
  if (code === "ACCOUNT_UNKNOWN") return "ACCOUNT_UNKNOWN"
  if (code === "UNSUPPORTED") return "UNAVAILABLE"
  return "INPUT_INVALID"
}

const DYNAMIC_PROFILE_KEYS = new Set(["access"])

/** Build the closed `accounts_add` input schema exposing only `capabilities.accounts.dynamicProfile` (`access`). */
function accountsAddInput(dynamicProfileSchema: JsonSchema | undefined): JsonSchema {
  const properties = (ACCOUNTS_ADD_SCHEMA["properties"] ?? {}) as Record<string, JsonSchema>
  const sourceProps = (dynamicProfileSchema?.["properties"] ?? {}) as Record<string, JsonSchema>
  const allowedProps: Record<string, JsonSchema> = {}
  for (const key of DYNAMIC_PROFILE_KEYS) {
    if (sourceProps[key] !== undefined) allowedProps[key] = sourceProps[key]
  }
  return {
    ...ACCOUNTS_ADD_SCHEMA,
    properties: {
      ...properties,
      profile: {
        type: "object",
        properties: allowedProps,
        additionalProperties: false,
      },
    },
  }
}

/** Add a dynamic GitHub account alias at runtime and reload its host registration. */
export function accountsAddHandler(runtime: HandlerRuntime): MethodHandler {
  const dynamicProfile = (runtime.manifest.accounts as { dynamicProfile?: JsonSchema } | undefined)?.dynamicProfile
  const rawOptions = runtime.manifest.options as { properties?: { accounts?: { additionalProperties?: JsonSchema } } } | undefined
  const profileSource = dynamicProfile ?? rawOptions?.properties?.accounts?.additionalProperties ?? runtime.manifest.accounts?.profile
  return {
    description:
      "Add a dynamic GitHub account alias at runtime without restarting the plugin. Inputs: optional alias, profile (access only), label, ownerId. Persists to plugin storage, inherits toolsets and repositories from the first account, and leaves existing accounts untouched.",
    input: accountsAddInput(profileSource),
    output: ADD_OUTPUT,
    async run(input) {
      const rawProfile = (input as Record<string, unknown>)["profile"]
      if (rawProfile !== undefined) {
        if (typeof rawProfile !== "object" || rawProfile === null || Array.isArray(rawProfile)) {
          throw new SourceError({
            code: "INPUT_INVALID",
            what: "profile must be an object",
            next: "Pass only access in profile.",
          })
        }
        for (const key of Object.keys(rawProfile as Record<string, unknown>)) {
          if (!DYNAMIC_PROFILE_KEYS.has(key)) {
            throw new SourceError({
              code: "INPUT_INVALID",
              what:
                key === "host"
                  ? "profile.host is not accepted by accounts_add"
                  : `profile.${key} is not accepted by accounts_add`,
              next:
                key === "host"
                  ? "Configure custom GitHub Enterprise hosts in top-level operator settings (options.host or options.accounts.<alias>.host)."
                  : "Pass only access in profile; toolsets and repositories are inherited from the first configured account.",
            })
          }
        }
      }
      if (runtime.accounts.add === undefined) {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: "dynamic account management is not enabled in this runtime",
          next: "Configure accounts in opencode.json, or start the plugin with storage support.",
        })
      }
      const result = await runtime.accounts.add(input as DynamicAccountAddInput)
      if (!result.ok) {
        throw new SourceError({
          code: errorCodeFor(result.code),
          what: result.what,
          next: result.next,
        })
      }
      await callOnStatuses(runtime)
      return result.value
    },
  }
}

/** Remove one dynamic GitHub account alias at runtime without disturbing sibling accounts. */
export function accountsRemoveHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Remove one dynamic GitHub account alias at runtime without disturbing other accounts. Input: alias. Static accounts from opencode.json cannot be removed here. Credentials remain owned by OpenCode and are removed separately.",
    input: ACCOUNTS_REMOVE_SCHEMA,
    output: REMOVE_OUTPUT,
    async run(input) {
      if (runtime.accounts.remove === undefined) {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: "dynamic account management is not enabled in this runtime",
          next: "Configure accounts in opencode.json, or start the plugin with storage support.",
        })
      }
      const result = await runtime.accounts.remove(input as unknown as DynamicAccountRemoveInput)
      if (!result.ok) {
        throw new SourceError({
          code: errorCodeFor(result.code),
          what: result.what,
          next: result.next,
        })
      }
      await callOnStatuses(runtime)
      return result.value
    },
  }
}

async function callOnStatuses(runtime: HandlerRuntime): Promise<void> {
  if (runtime.onStatuses === undefined) return
  const statuses = []
  for (const account of runtime.accounts.accounts) {
    const signal = await runtime.accounts.state(account.alias)
    statuses.push({ alias: account.alias, ...signal })
  }
  await runtime.onStatuses(statuses)
}
