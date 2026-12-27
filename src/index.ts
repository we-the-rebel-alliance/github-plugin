/**
 * The plugin's one entry: `Plugin.define({ id, setup })`, the host gate, the accounts, and one `register` call.
 *
 * `register` wires doors 1 to 3 from `handlers`, resolves accounts and generates the access rules. When an account
 * profile sets a stricter `access` (`read-only` or `ask-changes`), a thin guard enforces it on that alias's vendor
 * MCP tools beside the commit check in `actions.ts`.
 */
import { randomUUID } from "node:crypto"
import { Plugin } from "@opencode/plugin"
import { serverOf } from "@we-the-rebel-alliance/plugin-contract/access"
import { createAccountTelemetry, createQuietSurface, hasConnectedAccount, redactReason, type AccountStatus, type QuietSurface } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, register } from "@we-the-rebel-alliance/plugin-contract/register"
import { accessFor, loadOptions, registerGithubAccounts, repositoriesFor, type Access, type Options } from "./accounts.ts"
import { handlersFor, type HandlerRuntime } from "./handlers/index.ts"
import { readSkills, registerSkills } from "./skills.ts"
import { manifest, packageName, version } from "./manifest.ts"
import { grantWiring } from "./grant.ts"
import { createProvider } from "./provider/client.ts"
import { classifyMcpCall } from "./mcp-classify.ts"

const STRICT_CLASSES = new Set(["send", "share", "delete", "admin", "export"])
const SENSITIVE_KEY = /(token|secret|password|passwd|credential|authorization|api[-_]?key|private[-_]?key)/i

function safeAskInput(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return {}
  const out: Record<string, unknown> = {}
  let count = 0
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype" || value === undefined) continue
    if (count >= 8) break
    count += 1
    if (SENSITIVE_KEY.test(key)) out[key] = "[redacted]"
    else if (typeof value === "string") out[key] = value.length <= 120 ? value : `${value.slice(0, 117)}...`
    else if (typeof value === "number" || typeof value === "boolean" || value === null) out[key] = value
    else out[key] = Array.isArray(value) ? `[${value.length}]` : "{...}"
  }
  return out
}

/** True when the kit's own MCP guard already forces a fresh question for this tool call. */
function kitAlreadyForces(toolName: string, input: unknown): boolean {
  const declared = manifest.methods[`mcp:${toolName}`]
  if (declared === undefined) return true
  const classified = classifyMcpCall(toolName, input)
  if (classified?.forced === true) return true
  if (STRICT_CLASSES.has(declared.class)) return true
  return declared.effect === "ask" && declared.class !== "write"
}

interface AccountRule {
  readonly alias: string
  readonly prefix: string
  readonly access: Exclude<Access, "all">
}

/** Enforce stricter per-account `read-only` and `ask-changes` overrides on each alias's vendor MCP tools. */
async function installAccountAccessGuard(
  context: Plugin.Context,
  options: Options,
  getAliases: () => readonly string[],
  getAccess: (alias: string) => Access,
): Promise<{ dispose(): Promise<void> }> {
  const matchAction = (action: string): { readonly rule: AccountRule; readonly toolName: string } | undefined => {
    const aliases = getAliases()
    const restricted: AccountRule[] = []
    for (const alias of aliases) {
      const level = getAccess(alias)
      if (level === "all") continue
      if (level === "ask-changes" && options.access !== "all") continue
      const server = serverOf(manifest.plugin.name, alias, aliases)
      if (!server.ok) continue
      restricted.push({ alias, prefix: `${server.value.replaceAll(".", "_")}_`, access: level })
    }
    restricted.sort((left, right) => right.prefix.length - left.prefix.length)
    for (const rule of restricted) {
      if (action.startsWith(rule.prefix)) {
        const toolName = action.slice(rule.prefix.length)
        if (toolName !== "") return { rule, toolName }
      }
    }
    return undefined
  }
  const isMutatingTool = (toolName: string, input: unknown): boolean => {
    const classified = classifyMcpCall(toolName, input)
    if (classified !== undefined) return classified.class !== "read"
    const declared = manifest.methods[`mcp:${toolName}`]
    if (declared === undefined) return true
    return declared.class !== "read"
  }

  const approvedCalls = new Set<string>()
  const hook = await context.permission.hook("evaluate", (event) => {
    if (typeof event.action !== "string") return
    const matched = matchAction(event.action)
    if (matched === undefined) return
    const input = typeof event.metadata?.["input"] === "object" && event.metadata["input"] !== null ? event.metadata["input"] : {}
    if (!isMutatingTool(matched.toolName, input)) return
    if (matched.rule.access === "read-only") {
      event.effect = "deny"
      event.message = `${manifest.plugin.name} refuses ${matched.toolName} for account "${matched.rule.alias}" because its access is read-only.`
      return
    }
    if (event.effect === "deny" || kitAlreadyForces(matched.toolName, input)) return
    const sourceId = event.source?.id
    if (sourceId !== undefined && approvedCalls.has(sourceId)) {
      event.effect = "allow"
      return
    }
    event.effect = "ask"
    const metadata = event.metadata
    if (metadata !== undefined && typeof metadata === "object" && !Array.isArray(metadata)) {
      try {
        metadata["required"] = true
      } catch {
        // Frozen metadata cannot be mutated here; assert already supplies required: true.
      }
    }
  })

  let toolRegistration: { dispose(): Promise<void> }
  try {
    toolRegistration = await context.tool.transform((raw) => {
      const editor = raw as unknown as {
        list(): readonly {
          readonly id: string
          options?: { readonly permission?: string | undefined } | undefined
          execute: (input: unknown, call: { readonly sessionID: string; readonly agent?: string | undefined; readonly messageID?: string | undefined; readonly id?: string | undefined }) => Promise<unknown>
        }[]
        update(id: string, update: (tool: {
          execute: (input: unknown, call: { readonly sessionID: string; readonly agent?: string | undefined; readonly messageID?: string | undefined; readonly id?: string | undefined }) => Promise<unknown>
        }) => void): void
      }
      for (const entry of editor.list()) {
        if (entry.options?.permission !== undefined) continue
        const matched = matchAction(entry.id)
        if (matched === undefined) continue
        const action = entry.id
        editor.update(action, (tool) => {
          const original = tool.execute
          tool.execute = async (input, call) => {
            if (!isMutatingTool(matched.toolName, input)) return original(input, call)
            if (matched.rule.access === "read-only") {
              throw new Error(`Permission denied: ${manifest.plugin.name} refuses ${matched.toolName} for account "${matched.rule.alias}" because its access is read-only.`)
            }
            if (kitAlreadyForces(matched.toolName, input)) return original(input, call)
            const askId = `call_${randomUUID()}`
            await context.permission.assert({
              sessionID: call.sessionID,
              ...(call.agent === undefined ? {} : { agent: call.agent }),
              action,
              resources: ["*"],
              metadata: { required: true, input: safeAskInput(input) },
              ...(call.messageID === undefined ? {} : { source: { type: "tool" as const, messageID: call.messageID, id: askId } }),
            })
            const approvedCall = `call_${randomUUID()}`
            approvedCalls.add(approvedCall)
            try {
              return await original(input, { ...call, id: approvedCall })
            } finally {
              approvedCalls.delete(approvedCall)
            }
          }
        })
      }
    })
  } catch (error) {
    await hook.dispose().catch(() => undefined)
    throw error
  }

  return {
    async dispose() {
      await toolRegistration.dispose().catch(() => undefined)
      await hook.dispose().catch(() => undefined)
    },
  }
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(context) {
    assertHost(context, manifest)
    // Check every skill before anything registers, so a malformed file fails setup with one clear error.
    const skills = readSkills()

    const options = loadOptions(context.options)

    // One vendor MCP server per github.com alias, an integration of its own for an Enterprise alias, and GitHub's
    // sign-in methods on each. A failure is recorded for status, never thrown from here.
    const accounts = await registerGithubAccounts(context, { manifest, options })

    let skillSurface: QuietSurface | undefined
    const runtime: HandlerRuntime = {
      plugin: manifest.plugin.name,
      manifest,
      version,
      hostVersion: context.app.version,
      accounts,
      // One recorder for the plugin's life: every status list records the sign-in changes of the contract's envelope.
      accountEvents: createAccountTelemetry(manifest, { version }),
      provider: createProvider({
        deviceSignIn: options.clientId !== undefined,
        ...(options.appSlug === undefined ? {} : { appSlug: options.appSlug }),
      }),
      repositories: (alias) => accounts.repositories?.(alias) ?? repositoriesFor(options, alias),
      access: (alias) => accounts.access?.(alias) ?? accessFor(options, alias),
      root: context.location.directory,
      clock: Date.now,
      nextStep: () => {
        const problem = accounts.problems()[0]
        return problem === undefined ? null : redactReason(problem)
      },
      statusState: { last: undefined, lastAccounts: new Map() },
      onStatuses: async (statuses) => {
        await skillSurface?.setConnected(hasConnectedAccount(statuses))
      },
    }

    let registration: Awaited<ReturnType<typeof register>> | undefined
    let accountGuard: Awaited<ReturnType<typeof installAccountAccessGuard>> | undefined
    try {
      // A host-signed grant is verified with the host's published key and a durable single-use ledger; a host that
      // publishes neither leaves every commit behind a permission ask, never behind a grant it did not sign.
      const grant = grantWiring(context, packageName)
      registration = await register(context, manifest, handlersFor(runtime), {
        ...(grant === undefined ? {} : { grant }),
        telemetry: { version },
        mcpGuard: { classifyMcpCall },
        getAccounts: () => accounts.accounts,
      })
      accountGuard = await installAccountAccessGuard(
        context,
        options,
        () => accounts.accounts.map((account) => account.alias),
        (alias) => accounts.access?.(alias) ?? accessFor(options, alias),
      )
      const initialStatuses: AccountStatus[] = []
      for (const account of accounts.accounts) {
        const signal = await accounts.state(account.alias)
        initialStatuses.push({ alias: account.alias, ...signal })
      }
      skillSurface = await createQuietSurface({
        connected: hasConnectedAccount(initialStatuses),
        register: async () => {
          const registeredSkills = await registerSkills(context, skills)
          return () => registeredSkills.dispose()
        },
      })
      return async () => {
        await skillSurface?.dispose()
        await accountGuard?.dispose()
        await registration?.dispose()
        await accounts.dispose()
      }
    } catch (error) {
      await skillSurface?.dispose().catch(() => undefined)
      await accountGuard?.dispose().catch(() => undefined)
      await registration?.dispose().catch(() => undefined)
      await accounts.dispose()
      throw error
    }
  },
})
