/**
 * `issues`: one repository's issues and pull requests as the contract's `table` output, in a snapshot envelope.
 *
 * A dashboard reads this through the `github.issues` source; an agent may read the same table directly. Every row is
 * structured at one level, with no second envelope and no copy of the answer in text.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { credentialFor, refuseInput, refuseSource, repositoriesForCall, type HandlerRuntime } from "./shared.ts"
import { SOURCE } from "../provider/events.ts"
import type { IssuesKind, IssuesState } from "../provider/issues.ts"
import { REPOSITORY_PATTERN } from "../repositories.ts"

const TABLE = outputValidator("table")?.jsonSchema()
if (TABLE === undefined) throw new Error("the contract has no table output")

/** The snapshot envelope around the contract's `table` output. */
const SNAPSHOT: JsonSchema = {
  type: "object",
  properties: {
    account: { type: "string" },
    data: TABLE,
    asOf: { type: "string" },
    trust: { type: "string", const: "untrusted" },
  },
  required: ["account", "data", "asOf", "trust"],
  additionalProperties: false,
}

const STATES: readonly IssuesState[] = ["open", "closed", "all"]
const KINDS: readonly IssuesKind[] = ["issues", "pull_requests", "both"]

const INPUT: JsonSchema = {
  type: "object",
  properties: {
    source: { type: "string", description: "The source to read; only github." },
    owner: { type: "string", minLength: 1, maxLength: 100, description: "The repository owner, such as we-the-rebel-alliance." },
    repo: { type: "string", minLength: 1, maxLength: 100, description: "The repository name, such as github-plugin." },
    state: { type: "string", enum: [...STATES], default: "open", description: "Which items to list: open, closed (merged pull requests included) or all." },
    kind: { type: "string", enum: [...KINDS], default: "both", description: "Whether to list issues, pull requests or both." },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 50, description: "The most rows to answer, newest update first." },
    scope: {
      type: "object",
      title: "Scope",
      description: "The repositories the person confirmed; when present, the combined owner/repo must equal one of them.",
      properties: {
        repositories: {
          type: "array",
          title: "Repositories",
          minItems: 1,
          items: { type: "string", title: "Repository", pattern: REPOSITORY_PATTERN },
        },
      },
      required: ["repositories"],
      additionalProperties: false,
    },
  },
  required: ["owner", "repo"],
  additionalProperties: false,
}

function requiredString(input: Readonly<Record<string, unknown>>, key: string): string {
  const value = input[key]
  if (typeof value !== "string" || value.trim() === "") refuseInput([`${key} must be a non-empty string`])
  return value
}

function optionalString(input: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = input[key]
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.trim() === "") refuseInput([`${key} must be a non-empty string`])
  return value
}

/** `issues`: a repository's issues and pull requests as a table snapshot. */
export function issuesHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "List one repository's issues and pull requests as a table snapshot, newest update first, at most 100 rows (a sample, not a total). Inputs: owner, repo, state (open, closed, all), kind (issues, pull_requests, both), limit (1-100), scope, source. Use list_issues or search_issues for filters.",
    input: INPUT,
    output: SNAPSHOT,
    async run(input, call) {
      const source = input.source
      if (source !== undefined && (typeof source !== "string" || source !== SOURCE)) refuseSource(runtime.plugin, String(source))
      const owner = requiredString(input, "owner")
      const repo = requiredString(input, "repo")
      const state = optionalString(input, "state")
      if (state !== undefined && !(STATES as readonly string[]).includes(state)) refuseInput([`state must be one of ${STATES.join(", ")}`])
      const kind = optionalString(input, "kind")
      if (kind !== undefined && !(KINDS as readonly string[]).includes(kind)) refuseInput([`kind must be one of ${KINDS.join(", ")}`])
      const limit = input.limit
      if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100)) {
        refuseInput(["limit must be an integer from 1 to 100"])
      }
      const allowed = repositoriesForCall(runtime, call.account, input)
      if (allowed !== undefined && !allowed.has(`${owner}/${repo}`)) {
        throw new SourceError({
          code: "PERMISSION_DENIED",
          what: `${owner}/${repo} is outside the granted repositories scope`,
          next: "Read one of the granted repositories, or ask the person to widen the repositories scope.",
        })
      }
      const credential = await credentialFor(runtime, call)
      try {
        const snapshot = await runtime.provider.issues({
          credential,
          request: {
            owner,
            repo,
            ...(state === undefined ? {} : { state: state as IssuesState }),
            ...(kind === undefined ? {} : { kind: kind as IssuesKind }),
            ...(limit === undefined ? {} : { limit }),
          },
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
