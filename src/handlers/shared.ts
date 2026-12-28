/** The shapes, refusals and bus nudges the handlers share. */
import type { AccountStatus, AccountTelemetry } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema, Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { UnguardedAgentsResult } from "@we-the-rebel-alliance/plugin-contract/access"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Access, AccountWiring } from "../accounts.ts"
import type { Provider, Credential } from "../provider/client.ts"
import { allowedRepositories, inputRepositories } from "../repositories.ts"

/** A method that takes no input. */
export const EMPTY: JsonSchema = { type: "object", properties: {}, additionalProperties: false }

/** Refuse an input the contract's parser rejected, in the contract's one form. */
export function refuseInput(problems: readonly string[]): never {
  throw new SourceError({ code: "INPUT_INVALID", what: problems.join("; "), next: "Pass only the input the method's schema describes." })
}

/** Refuse a source this plugin does not have. */
export function refuseSource(plugin: string, source: string): never {
  throw new SourceError({ code: "SOURCE_UNKNOWN", what: `${source} is not a source of ${plugin}`, next: "Read the github source, or omit source." })
}

/** The plugin state the handlers may read, built once in `setup`. */
export interface HandlerRuntime {
  /** The plugin's id, as the manifest names it. */
  readonly plugin: string
  /** The installed manifest, for the status answer. */
  readonly manifest: Manifest
  /** The package version, which `status` reports. */
  readonly version: string
  /** The OpenCode release the plugin runs on. */
  readonly hostVersion: string
  /** The accounts and their sign-ins. */
  readonly accounts: AccountWiring
  /** The account events of the contract's envelope: each status list records the sign-in changes. */
  readonly accountEvents: AccountTelemetry
  readonly provider: Provider
  /** The repositories an account's configured ceiling allows, or undefined for all the sign-in can see. */
  readonly repositories: (account: string) => readonly string[] | undefined
  /** The effective access level for an account alias when known (profile override or top-level). */
  readonly access?: (account: string) => Access
  /** The project folder a download writes inside. */
  readonly root: string
  /** The clock a page's `asOf` is stamped with; tests pass a fixed one. */
  readonly clock: () => number
  /** The first account problem, for `status.nextStep`, or null. */
  nextStep(): string | null
  /** The last state status answered, so a change is one `status` nudge. */
  statusState: { last: string | undefined; lastAccounts: Map<string, string> }
  /** Called with the latest account statuses so optional surfaces (such as quiet skills) stay in sync. */
  readonly onStatuses?: ((statuses: readonly AccountStatus[]) => Promise<void> | void) | undefined
}

/**
 * The agents whose rules no longer hold the generated ones, as `status` reports them. The call answers
 * `{ ok: true, agents } | { ok: false, error }` and never throws; `statusAnswer` turns the failure into a problem and
 * the empty list into unknown, never zero.
 */
export function unguardedOf(call: MethodCall): Promise<UnguardedAgentsResult> {
  return call.unguardedAgents()
}

/** The name a next step shows for the sign-in: the MCP server, or the integration of the plugin's own. */
export function serviceOf(credential: Credential): string {
  return credential.service ?? (credential.host === undefined ? "github" : "GitHub")
}

/**
 * The repositories a call may touch: the configured ceiling plus an input scope, each narrowing the call. Malformed
 * scope input is INPUT_INVALID before any provider call.
 */
export function repositoriesForCall(runtime: HandlerRuntime, account: string, input: Readonly<Record<string, unknown>>): ReadonlySet<string> | undefined {
  try {
    inputRepositories(input)
    return allowedRepositories(runtime.repositories(account), input)
  } catch (error) {
    if (error instanceof SourceError) throw error
    refuseInput([error instanceof Error ? error.message : "scope is not valid"])
  }
}

/** A deterministic fingerprint of the host-asserted grant binding and revision, for cursor fencing. */
export function grantRevisionOf(principal: MethodCall["principal"]): string {
  if (principal === undefined) return "none"
  if (Array.isArray(principal.grants) && principal.grants.length > 0) {
    return principal.grants
      .map((grant) => `${grant.grantId}@${grant.grantRev}`)
      .toSorted()
      .join(",")
  }
  if (typeof principal.grantId === "string" && principal.grantId !== "") return `${principal.grantId}@${principal.grantRev ?? 0}`
  return "none"
}

/**
 * The alias's sign-in, with the contract's `account` nudge on a change: a call that finds an alias needing sign-in says
 * so once, and a call that finds it ready after that says so too.
 */
export async function credentialFor(runtime: HandlerRuntime, call: MethodCall): Promise<Credential> {
  try {
    const readOptions = call.sessionID === undefined || call.sessionID === "" ? undefined : { sessionID: call.sessionID }
    const credential = await runtime.accounts.read(call.account, call.signal, readOptions)
    if (runtime.statusState.lastAccounts.get(call.account) === "needs_sign_in") {
      runtime.statusState.lastAccounts.set(call.account, "ready")
      await call.bus.emit("account", { account: call.account, state: "ready" })
    }
    return credential
  } catch (error) {
    if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") {
      if (runtime.statusState.lastAccounts.get(call.account) !== "needs_sign_in") {
        runtime.statusState.lastAccounts.set(call.account, "needs_sign_in")
        await call.bus.emit("account", { account: call.account, state: "needs_sign_in" })
      }
    }
    throw error
  }
}
