/** The handlers, driven through their real entry, with a fixed clock, no host and a fake GitHub. */
import { accountsOf, type AccountTelemetry } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { UnguardedAgentsResult } from "@we-the-rebel-alliance/plugin-contract/access"
import type { AccountWiring } from "../../src/accounts.ts"
import { handlersFor, type HandlerRuntime } from "../../src/handlers/index.ts"
import { loadOptions, repositoriesFor } from "../../src/accounts.ts"
import { manifest, version } from "../../src/manifest.ts"
import { createProvider } from "../../src/provider/client.ts"
import { ownerOf } from "../../src/provider/events.ts"
import { ACCOUNTS, createFakeGitHub, NOW } from "./github-fake.ts"

/** The options the fixture and the tests use: two aliases. */
export const OPTIONS = { accounts: { work: {}, personal: {} } } as const

/** A recorder that writes nothing: a test that reads the event log passes its own. */
const SILENT_ACCOUNT_EVENTS: AccountTelemetry = { record() {} }

/** The events a call emitted, in order. */
export interface Sent {
  readonly event: string
  readonly data: unknown
}

/** The two aliases, with the fake sign-ins; `missing` names an alias that has no connection. */
export function fakeAccounts(options: Readonly<Record<string, unknown>> = OPTIONS, missing: readonly string[] = []): AccountWiring {
  const plan = accountsOf(manifest, options)
  if (!plan.ok) throw new Error(plan.problems.join("; "))
  const marked = new Set<string>()
  const credentials = (alias: string) => {
    if (missing.includes(alias)) throw new SourceError({ code: "NEEDS_SIGN_IN", what: `the ${alias} account is not signed in`, next: `Open /mcps, choose github-${alias} and sign in, or run: opencode mcp auth github-${alias}.` })
    if (marked.has(alias)) throw new SourceError({ code: "NEEDS_SIGN_IN", what: "GitHub rejected the saved sign-in", next: `Open /mcps, choose github-${alias} and sign in, or run: opencode mcp auth github-${alias}.` })
    const credential = ACCOUNTS[alias]
    if (credential === undefined) throw new SourceError({ code: "ACCOUNT_UNKNOWN", what: `${alias} is not an account of github`, next: "Use one of the aliases in the plugin's accounts option." })
    return credential
  }
  return {
    accounts: plan.value.accounts,
    problems: () => [],
    async mark(alias: string) {
      marked.add(alias)
    },
    async clear(alias: string) {
      marked.delete(alias)
    },
    async read(alias: string) {
      return credentials(alias)
    },
    async state(alias: string) {
      try {
        const credential = credentials(alias)
        return { state: "ready", owner: ownerOf(credential.id, credential.login, credential.host) }
      } catch (error) {
        return error instanceof SourceError && error.code === "NEEDS_SIGN_IN" ? { state: "needs_sign_in", reason: error.what } : { state: "error", reason: String(error) }
      }
    },
    async dispose() {},
  }
}

/** A runtime with the real manifest, the fake provider and a fixed clock. */
export function runtimeFor(input: { options?: Readonly<Record<string, unknown>>; missing?: readonly string[]; overrides?: Partial<HandlerRuntime> } = {}): HandlerRuntime {
  const fake = createFakeGitHub()
  const options = loadOptions(input.options ?? OPTIONS)
  return {
    plugin: manifest.plugin.name,
    manifest,
    version,
    hostVersion: "2.6.7",
    accounts: fakeAccounts(input.options ?? OPTIONS, input.missing ?? []),
    accountEvents: SILENT_ACCOUNT_EVENTS,
    provider: createProvider({ deviceSignIn: true, fetch: fake.fetch }),
    repositories: (account) => repositoriesFor(options, account),
    root: process.cwd(),
    clock: () => NOW,
    nextStep: () => null,
    statusState: { last: undefined, lastAccounts: new Map() },
    ...input.overrides,
  }
}

/** The call context a handler sees, as `register` builds it. */
export function callFor(account: string, sent: Sent[] = [], unguarded: UnguardedAgentsResult = { ok: true, agents: [] }): MethodCall {
  const bus = {
    async emit(event: string, data: unknown) {
      sent.push({ event, data })
      return { ok: true }
    },
  }
  return {
    sessionID: "ses_test",
    agent: "build",
    messageID: "msg_test",
    id: "call_test",
    signal: new AbortController().signal,
    progress: async () => undefined,
    account,
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    door: "tool",
    bus: bus as unknown as MethodCall["bus"],
    unguardedAgents: async () => unguarded,
  }
}

/** Run one handler with an account and the input `register` would pass. */
export async function run(runtime: HandlerRuntime, method: string, input: Readonly<Record<string, unknown>>, account = "work", sent: Sent[] = [], unguarded?: UnguardedAgentsResult): Promise<unknown> {
  const handler = handlersFor(runtime)[method]
  if (handler === undefined) throw new Error(`no handler for ${method}`)
  return handler.run(input, callFor(account, sent, unguarded))
}

/** One action's recorded preview and commit, in the fixture's shape. */
interface ActionRecording {
  readonly id: string
  readonly preview: { readonly answer: unknown }
  readonly commit: { readonly answer: unknown }
}

/** Plan and commit one action as a person would, so the fixture records both answers. */
export async function recordAction(runtime: HandlerRuntime, action: { readonly id: string; readonly preview: string; readonly commit: string }, input: Readonly<Record<string, unknown>>, account = "work"): Promise<ActionRecording> {
  const handlers = handlersFor(runtime)
  const previewHandler = handlers[action.preview]
  const commitHandler = handlers[action.commit]
  if (previewHandler === undefined || commitHandler === undefined) throw new Error(`no plan or commit handler for ${action.id}`)
  const preview = (await previewHandler.run(input, callFor(account))) as Record<string, unknown>
  const commit = await commitHandler.run({}, { ...callFor(account), plan: preview })
  return {
    id: action.id,
    preview: { answer: { output: preview["output"], ...(preview["changes"] === undefined ? {} : { changes: preview["changes"] }), trust: preview["trust"] } },
    commit: { answer: commit },
  }
}
