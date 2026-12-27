/**
 * `notifications`: the signed-in user's inbox as the contract's `inbox` output.
 *
 * One REST read lists the newest threads, read and unread, from `/notifications`. Each thread becomes one item with its
 * id, title, repository, time and a web page derived from the API's subject path where that path is one GitHub builds
 * the same way every time. `unread` counts the inbox only when the read saw all of it and every thread in it became an
 * item; otherwise it is null, because a sample cannot count a total and a dropped thread would undercount one, and an
 * unread item carries `important: true` so a dashboard can still mark it.
 */
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { secretKinds, SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Get } from "./events.ts"
import { signInStep } from "./identity.ts"

/** The method's input after the contract checked it; every field the source's params supply. */
export interface NotificationsRequest {
  readonly limit?: number
}

/** The contract's `inbox` output. */
interface Inbox {
  readonly unread: number | null
  readonly items: readonly InboxItem[]
  readonly unit?: string
  readonly label?: string
}

interface InboxItem {
  readonly id: string
  readonly title: string
  readonly from?: string
  readonly at: string
  readonly url?: string
  readonly preview?: string
  readonly important?: boolean
}

/** What the provider answers; the handler adds the account. */
export interface NotificationsSnapshot {
  readonly data: Inbox
  readonly asOf: string
  readonly trust: "untrusted"
}

/** As many items as the `inbox` output holds. */
const MAX_ITEMS = 30
/** The default number of threads one read lists. */
const DEFAULT_ITEMS = 20
/** The most bytes the items may take, leaving room for the envelope inside the source's 65,536. */
const ITEMS_BUDGET = 56_000
/** The longest web address the `inbox` output carries. */
const URL_MAX = 2048

/** One line of text, its whitespace collapsed and cut to the field's limit. */
const cut = (value: unknown, max: number): string | undefined => {
  if (typeof value !== "string") return undefined
  const text = value.replace(/\s+/g, " ").trim()
  if (text === "") return undefined
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`
}

/** A web address the inbox may carry, or undefined: https only, and short enough for the output. */
function webUrl(candidate: unknown): string | undefined {
  if (typeof candidate !== "string" || candidate === "" || candidate.length > URL_MAX) return undefined
  try {
    return new URL(candidate).protocol === "https:" ? candidate : undefined
  } catch {
    return undefined
  }
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

/** The pattern an output schema's properties carry, one level deep, as a regular expression. */
function patternOf(schema: unknown, arrayName: string, property: string): RegExp | undefined {
  const root = record(schema)
  const properties = record(root?.["properties"])
  const array = record(properties?.[arrayName])
  const items = record(array?.["items"])
  const itemProperties = record(items?.["properties"])
  const pattern = record(itemProperties?.[property])?.["pattern"]
  return typeof pattern === "string" ? new RegExp(pattern) : undefined
}

/**
 * The `at` the inbox output describes: a datetime with an offset, and never a bare date such as `2026-11-23`, which
 * the output's own `pattern` refuses. The pattern is the contract's own, read from the output schema rather than
 * copied here, so the two cannot disagree.
 */
const AT = inboxAt()

function inboxAt(): RegExp {
  const pattern = patternOf(outputValidator("inbox")?.jsonSchema(), "items", "at")
  if (pattern === undefined) throw new Error("the contract's inbox output names no pattern for an item's at")
  return pattern
}

/** The web path for one subject's API path, where GitHub builds that path the same way every time. */
function pagePath(apiPath: unknown): string | undefined {
  if (typeof apiPath !== "string") return undefined
  const match = /^https:\/\/[^/]+(?:\/api\/v3)?\/repos\/([^/]+)\/([^/]+)\/(issues|pulls)\/([0-9]{1,12})$/.exec(apiPath)
  if (match === null) return undefined
  const [, owner, repo, kind, number] = match
  return `/${owner}/${repo}/${kind === "pulls" ? "pull" : "issues"}/${number}`
}

/**
 * One thread as an inbox item, or undefined when GitHub's answer names no id or no time with an offset, or when the
 * thread carries a secret in one of the fields the item would show.
 */
function item(raw: unknown, web: string): InboxItem | undefined {
  const thread = record(raw)
  if (thread === undefined) return undefined
  const subject = record(thread["subject"])
  const repository = record(thread["repository"])
  const id = cut(thread["id"], 128)
  const updated = thread["updated_at"]
  const at = typeof updated === "string" && AT.test(updated) && Number.isFinite(Date.parse(updated)) ? updated : undefined
  if (id === undefined || at === undefined) return undefined
  const type = cut(subject?.["type"], 40)
  const title = cut(subject?.["title"], 120) ?? type ?? "A GitHub notification"
  const from = cut(repository?.["full_name"], 60)
  const reason = cut(thread["reason"], 40)
  const path = pagePath(subject?.["url"])
  const url = path !== undefined ? webUrl(`${web}${path}`) : webUrl(repository?.["html_url"])
  const preview = [type, reason === undefined ? undefined : reason.replaceAll("_", " ")].filter((part): part is string => part !== undefined).join(", ")
  const shown = cut(preview, 200)
  // A thread that holds a secret in what its item would show is refused whole, as the activity feed refuses an event.
  for (const value of [id, title, from, url, shown]) {
    if (value !== undefined && secretKinds(value).length > 0) return undefined
  }
  return {
    id,
    title,
    ...(from === undefined ? {} : { from }),
    at,
    ...(url === undefined ? {} : { url }),
    ...(shown === undefined ? {} : { preview: shown }),
    ...(thread["unread"] === true ? { important: true } : {}),
  }
}

/** The inbox from GitHub's answer; throws a contract SourceError on a failed read. */
export async function notificationsSnapshot(get: Get, request: NotificationsRequest, web: string, now: number, service = "github"): Promise<NotificationsSnapshot> {
  const limit = Math.max(1, Math.min(MAX_ITEMS, request.limit ?? DEFAULT_ITEMS))
  const output = await get("/notifications", { all: true, per_page: limit, page: 1 }, 900_000)
  if (output.status === 401) {
    throw new SourceError({
      code: "NEEDS_SIGN_IN",
      what: "GitHub answered the notifications read with 401",
      next: `${signInStep(service)} Give the token the notifications scope.`,
    })
  }
  if (!output.ok) {
    const code = output.status === 403 ? "PERMISSION_DENIED" : output.status === 429 ? "RATE_LIMITED" : "UNAVAILABLE"
    throw new SourceError({
      code,
      what: `GitHub answered the notifications read with ${output.status}`,
      next: output.nextStep ?? "Give the sign-in the notifications scope, then read the inbox again.",
    })
  }
  if (!Array.isArray(output.data)) {
    throw new SourceError({
      code: "UNAVAILABLE",
      what: "GitHub answered the notifications read without a list",
      next: "Read the inbox again; if it keeps failing, read the plugin's status.",
    })
  }
  const raws = output.data
  const items: InboxItem[] = []
  // A full or cut list is a sample whose total only GitHub knows; so is a list one of whose threads became no item.
  let whole = !output.truncated && raws.length < limit
  for (const raw of raws.slice(0, limit)) {
    const built = item(raw, web)
    if (built === undefined) whole = false
    else items.push(built)
  }
  // The inbox output and the source's maxBytes both bound the answer: drop the oldest items until it fits.
  while (items.length > 0 && Buffer.byteLength(JSON.stringify({ unread: null, items })) > ITEMS_BUDGET) {
    items.pop()
    whole = false
  }
  // Only a whole inbox counts its unread threads; a sample, or a cut answer, is a total only GitHub knows.
  const unread = whole ? items.filter((held) => held.important === true).length : null
  return {
    data: { unread, items, unit: "unread", label: "GitHub notifications" },
    asOf: new Date(now).toISOString(),
    trust: "untrusted",
  }
}
