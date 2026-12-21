/**
 * `notifications`: the signed-in user's inbox as the contract's `inbox` output.
 *
 * One REST read lists the newest threads, read and unread, from `/notifications`. Each thread becomes one item with its
 * id, title, repository, time and a web page derived from the API's subject path where that path is one GitHub builds
 * the same way every time. `unread` counts the inbox only when the read saw all of it; otherwise it is null, because a
 * sample cannot count a total, and an unread item carries `important: true` so a dashboard can still mark it.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Get } from "./events.ts"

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

/** One line of text, its whitespace collapsed and cut to the field's limit. */
const cut = (value: unknown, max: number): string | undefined => {
  if (typeof value !== "string") return undefined
  const text = value.replace(/\s+/g, " ").trim()
  if (text === "") return undefined
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

/** The web path for one subject's API path, where GitHub builds that path the same way every time. */
function pagePath(apiPath: unknown): string | undefined {
  if (typeof apiPath !== "string") return undefined
  const match = /^https:\/\/[^/]+\/repos\/([^/]+)\/([^/]+)\/(issues|pulls)\/([0-9]{1,12})$/.exec(apiPath)
  if (match === null) return undefined
  const [, owner, repo, kind, number] = match
  return `/${owner}/${repo}/${kind === "pulls" ? "pull" : "issues"}/${number}`
}

/** One thread as an inbox item, or undefined when GitHub's answer names no id or no time. */
function item(raw: unknown, web: string): InboxItem | undefined {
  const thread = record(raw)
  if (thread === undefined) return undefined
  const subject = record(thread["subject"])
  const repository = record(thread["repository"])
  const id = cut(thread["id"], 128)
  const at = cut(thread["updated_at"], 64)
  if (id === undefined || at === undefined || !Number.isFinite(Date.parse(at))) return undefined
  const type = cut(subject?.["type"], 40)
  const title = cut(subject?.["title"], 120) ?? type ?? "A GitHub notification"
  const from = cut(repository?.["full_name"], 60)
  const reason = cut(thread["reason"], 40)
  const path = pagePath(subject?.["url"])
  const landing = cut(repository?.["html_url"], 2048)
  const url = path !== undefined ? `${web}${path}` : landing !== undefined && landing.startsWith("https://") ? landing : undefined
  const preview = [type, reason === undefined ? undefined : reason.replaceAll("_", " ")].filter((part): part is string => part !== undefined).join(", ")
  const shown = cut(preview, 200)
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
export async function notificationsSnapshot(get: Get, request: NotificationsRequest, web: string, now: number): Promise<NotificationsSnapshot> {
  const limit = Math.max(1, Math.min(MAX_ITEMS, request.limit ?? DEFAULT_ITEMS))
  const output = await get("/notifications", { all: true, per_page: limit, page: 1 }, 900_000)
  if (output.status === 401) {
    throw new SourceError({
      code: "NEEDS_SIGN_IN",
      what: "GitHub answered the notifications read with 401",
      next: "Run /connect and choose GitHub, and give the token the notifications scope.",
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
  for (const raw of raws.slice(0, limit)) {
    const built = item(raw, web)
    if (built !== undefined) items.push(built)
  }
  // The inbox output and the source's maxBytes both bound the answer: drop the oldest items until it fits.
  while (items.length > 0 && Buffer.byteLength(JSON.stringify({ unread: null, items })) > ITEMS_BUDGET) items.pop()
  // A short list is the whole inbox; a full one, or a cut answer, is a sample whose total only GitHub knows.
  const whole = !output.truncated && raws.length < limit
  const unread = whole ? items.filter((held) => held.important === true).length : null
  return {
    data: { unread, items, unit: "unread", label: "GitHub notifications" },
    asOf: new Date(now).toISOString(),
    trust: "untrusted",
  }
}
