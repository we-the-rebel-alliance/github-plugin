/** Shapes shared by the table snapshot handlers: the envelope, the repository input and the limit checks. */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { refuseInput, repositoriesForCall, type HandlerRuntime } from "./shared.ts"
import { REPOSITORY_PATTERN } from "../repositories.ts"

const TABLE = outputValidator("table")?.jsonSchema()
if (TABLE === undefined) throw new Error("the contract has no table output")

/** The snapshot envelope around the contract's `table` output. */
export const TABLE_SNAPSHOT: JsonSchema = {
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

const SCOPE: JsonSchema = {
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
}

/** The input of one repository table read. */
export function repoTableInput(limitDescription: string): JsonSchema {
  return {
    type: "object",
    properties: {
      source: { type: "string", description: "The source to read; only github." },
      owner: { type: "string", minLength: 1, maxLength: 100, description: "The repository owner, such as we-the-rebel-alliance." },
      repo: { type: "string", minLength: 1, maxLength: 100, description: "The repository name, such as github-plugin." },
      limit: { type: "integer", minimum: 1, maximum: 100, default: 50, description: limitDescription },
      scope: SCOPE,
    },
    required: ["owner", "repo"],
    additionalProperties: false,
  }
}

function requiredString(input: Readonly<Record<string, unknown>>, key: string): string {
  const value = input[key]
  if (typeof value !== "string" || value.trim() === "") refuseInput([`${key} must be a non-empty string`])
  return value
}

/** The checked owner, repository and limit of one repository table read. */
export function parseRepoTable(input: Readonly<Record<string, unknown>>): { readonly owner: string; readonly repo: string; readonly limit?: number } {
  const owner = requiredString(input, "owner")
  const repo = requiredString(input, "repo")
  const limit = input.limit
  if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100)) {
    refuseInput(["limit must be an integer from 1 to 100"])
  }
  return { owner, repo, ...(limit === undefined ? {} : { limit }) }
}

/** Refuse a repository outside the granted repositories scope. */
export function checkRepositoryScope(runtime: HandlerRuntime, account: string, input: Readonly<Record<string, unknown>>): void {
  const allowed = repositoriesForCall(runtime, account, input)
  if (allowed === undefined) return
  const owner = input["owner"]
  const repo = input["repo"]
  if (typeof owner !== "string" || typeof repo !== "string") return
  if (!allowed.has(`${owner}/${repo}`)) {
    throw new SourceError({
      code: "PERMISSION_DENIED",
      what: `${owner}/${repo} is outside the granted repositories scope`,
      next: "Read one of the granted repositories, or ask the person to widen the repositories scope.",
    })
  }
}
