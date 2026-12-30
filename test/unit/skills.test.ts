import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { createQuietSurface, hasConnectedAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { readSkills, registerSkills, type SkillFile } from "../../src/skills.ts"
import { manifest } from "../../src/manifest.ts"

const root = new URL("../..", import.meta.url)

test("readSkills reads every shipped skill, sorted by id", () => {
  const skills = readSkills()
  assert.deepEqual(skills.map((skill) => skill.id), ["github", "github-code-research", "github-issue-triage", "github-pr-review"])
  for (const skill of skills) {
    assert.equal(skill.name, skill.id)
    assert.ok(skill.description.length > 0 && skill.description.length <= 300, skill.id)
    assert.ok(!/[\r\n]/.test(skill.description), skill.id)
    assert.ok(![">", "|", ">-", "|-", ">+", "|+"].includes(skill.description.trim()), skill.id)
    assert.ok(skill.content.trim().length > 0, skill.id)
    assert.equal(skill.path, join(new URL("skills/", root).pathname, skill.id, "SKILL.md"))
    assert.ok(readFileSync(skill.path, "utf8").includes(skill.content.trim().slice(0, 20)))
  }
})

test("readSkills parses a folded block description as its text, not the marker", () => {
  const directory = mkdtempSync(join(tmpdir(), "github-skill-block-"))
  try {
    mkdirSync(join(directory, "github-block"))
    writeFileSync(
      join(directory, "github-block", "SKILL.md"),
      "---\nname: github-block\ndescription: >\n  A folded description\n  on two lines.\n---\nBody text.\n",
    )
    const skills = readSkills(directory)
    assert.equal(skills.length, 1)
    assert.equal(skills[0]?.description.trim(), "A folded description on two lines.")
    assert.notEqual(skills[0]?.description.trim(), ">")
    assert.equal(skills[0]?.content, "Body text.")
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("readSkills refuses a bare block marker, a wrong name and a missing body", () => {
  const directory = mkdtempSync(join(tmpdir(), "github-skill-invalid-"))
  try {
    mkdirSync(join(directory, "github-bare"))
    writeFileSync(join(directory, "github-bare", "SKILL.md"), "---\nname: github-bare\ndescription: >\n---\nBody.\n")
    assert.throws(() => readSkills(directory), /SCHEMA_VIOLATION: skills\/github-bare\/SKILL.md/)
    rmSync(join(directory, "github-bare"), { recursive: true, force: true })
    mkdirSync(join(directory, "github-fold-plus"))
    writeFileSync(join(directory, "github-fold-plus", "SKILL.md"), "---\nname: github-fold-plus\ndescription: >+\n---\nBody.\n")
    assert.throws(() => readSkills(directory), /SCHEMA_VIOLATION: skills\/github-fold-plus\/SKILL.md/)
    rmSync(join(directory, "github-fold-plus"), { recursive: true, force: true })
    mkdirSync(join(directory, "github-literal-plus"))
    writeFileSync(join(directory, "github-literal-plus", "SKILL.md"), "---\nname: github-literal-plus\ndescription: |+\n---\nBody.\n")
    assert.throws(() => readSkills(directory), /SCHEMA_VIOLATION: skills\/github-literal-plus\/SKILL.md/)
    rmSync(join(directory, "github-literal-plus"), { recursive: true, force: true })
    mkdirSync(join(directory, "github-wrong"))
    writeFileSync(join(directory, "github-wrong", "SKILL.md"), "---\nname: another-name\ndescription: Description.\n---\nBody.\n")
    assert.throws(() => readSkills(directory), /names "another-name", not its directory "github-wrong"/)
    rmSync(join(directory, "github-wrong"), { recursive: true, force: true })
    mkdirSync(join(directory, "github-empty"))
    writeFileSync(join(directory, "github-empty", "SKILL.md"), "---\nname: github-empty\ndescription: Description.\n---\n")
    assert.throws(() => readSkills(directory), /has no content below its frontmatter/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("registerSkills adds every checked skill to the host transform", async () => {
  const added: SkillFile[] = []
  const context = {
    skill: {
      transform: async (callback: (editor: { add(skill: SkillFile): void }) => void) => {
        callback({ add: (skill) => added.push(skill) })
        return { dispose: async () => undefined }
      },
    },
  } as unknown as Plugin.Context
  const skills = readSkills()
  const registration = await registerSkills(context, skills)
  assert.deepEqual(added.map((skill) => skill.id), skills.map((skill) => skill.id))
  assert.deepEqual(added.map((skill) => skill.description), skills.map((skill) => skill.description))
  await registration.dispose()
})

/** A concrete skill tool name's declared method, or undefined when the manifest does not declare it. */
function declared(token: string): string | undefined {
  const named = /^tools\.github\.([a-z][a-z0-9_]*)$/.exec(token)
  if (named !== null) return manifest.methods[named[1]!] === undefined ? undefined : named[1]
  const mcp = /^github(?:-[a-z0-9]+)?_([a-z][a-z0-9_]*)$/.exec(token)
  if (mcp !== null) {
    if (manifest.methods[`mcp:${mcp[1]}`] !== undefined) return `mcp:${mcp[1]}`
    if (manifest.methods[mcp[1]!] !== undefined) return mcp[1]
  }
  return undefined
}

test("every concrete tool reference in the shipped skills names a declared method", () => {
  const checked: string[] = []
  for (const skill of readSkills()) {
    for (const match of readFileSync(skill.path, "utf8").matchAll(/`([^`]+)`/g)) {
      const token = match[1] ?? ""
      if (token.includes("<") || token.includes(" ")) continue
      if (!token.startsWith("tools.github.") && !/^github(?:-[a-z0-9]+)?_/.test(token)) continue
      const method = declared(token)
      assert.ok(method !== undefined, `${skill.id}: ${token} names no declared method`)
      checked.push(token)
    }
  }
  assert.ok(checked.length >= 10, checked.join(", "))
  assert.equal(declared("github_not_a_real_tool"), undefined)
  assert.equal(declared("tools.github.not_a_real_method"), undefined)
})

test("the research skill cites a commit permalink with lines and refuses a branch citation", () => {
  const research = readSkills().find((skill) => skill.id === "github-code-research")
  assert.ok(research !== undefined)
  assert.ok(research.content.includes("https://github.com/OWNER/REPO/blob/<sha>/<path>#L10-L20"))
  assert.match(research.content, /permalink on the commit's sha, not a branch/)
  assert.match(research.content, /never cite a branch or an unread file/)
})

test("the skills describe access, raw MCP write classes, list_issues filters and check-run ids accurately", () => {
  const skills = new Map(readSkills().map((skill) => [skill.id, skill.content]))
  const main = skills.get("github") ?? ""
  assert.match(main, /Raw MCP mutations work by class/)
  assert.match(main, /tools\.github\.api` reads only/)
  assert.match(main, /plan_api` then `commit_api/)
  assert.match(main, /read-only.*every non-read method is denied/s)
  const triage = skills.get("github-issue-triage") ?? ""
  assert.match(triage, /github_list_issues` takes structured filters/)
  assert.doesNotMatch(triage, /other GitHub search qualifiers/)
  assert.match(triage, /github_search_issues` with `query`/)
  assert.match(triage, /plan_api` then `commit_api/)
  assert.match(triage, /plan_assign` then `commit_assign/)
  assert.match(triage, /organisation/)
  assert.doesNotMatch(triage, /organization|unlabeled|summarize/i)
  const review = skills.get("github-pr-review") ?? ""
  assert.match(review, /check run's `id` is its check-run ID, not an Actions job ID/)
  assert.match(review, /pass the job's `id` as `job_id` to `github_get_job_logs`/)
  assert.match(review, /plan_pr_automerge` and `commit_pr_automerge/)
  assert.match(review, /plan_assign` and `commit_assign/)
  assert.doesNotMatch(review, /check run's `id` is its Actions job id/)
  for (const skill of readSkills()) {
    const text = readFileSync(skill.path, "utf8")
    if (skill.id === "github-code-research") continue
    assert.match(text, /raw MCP\s+mutations?/i, skill.id)
  }
})

test("the shipped skills cover all eight sources and all eighteen actions", () => {
  const texts = readSkills().map((skill) => readFileSync(skill.path, "utf8")).join("\n")
  assert.equal(manifest.sources.length, 8)
  for (const source of manifest.sources) assert.ok(texts.includes(`\`${source.id}\``), source.id)
  assert.equal(manifest.actions.length, 18)
  for (const action of manifest.actions) {
    assert.ok(texts.includes(`\`${action.id}\``), action.id)
    assert.ok(texts.includes(`\`${action.preview}\``), action.preview)
    assert.ok(texts.includes(`\`${action.commit}\``), action.commit)
  }
  for (const id of ["github.pr-automerge", "github.assign", "github.revoke"]) assert.ok(texts.includes(`\`${id}\``), id)
})

test("the shipped skills use British spelling and carry no contractions or em dashes", () => {
  for (const skill of readSkills()) {
    const text = readFileSync(skill.path, "utf8")
    assert.ok(!/[\u2013\u2014]/.test(text), `${skill.id}: em or en dash`)
    assert.ok(!/\b(?:summarize|organization|unlabeled|catalog|license)\b/i.test(text), `${skill.id}: US spelling`)
    assert.ok(
      !/\b(?:isn't|aren't|can't|won't|don't|doesn't|didn't|it's|that's|there's|you're|we're|they're|I'm|I've|you've|we've|they've|shouldn't|wouldn't|couldn't|hasn't|haven't|hadn't|wasn't|weren't|let's)\b/i.test(text),
      `${skill.id}: contraction`,
    )
  }
})

test("quiet skills stay unregistered while disconnected, register on connect and dispose on disconnect", async () => {
  let registers = 0
  let disposes = 0
  const added: SkillFile[] = []
  const context = {
    skill: {
      transform: async (callback: (editor: { add(skill: SkillFile): void }) => void) => {
        registers += 1
        callback({ add: (skill) => added.push(skill) })
        return {
          dispose: async () => {
            disposes += 1
          },
        }
      },
    },
  } as unknown as Plugin.Context
  const skills = readSkills()
  const surface = await createQuietSurface({
    connected: hasConnectedAccount([{ state: "needs_sign_in" }]),
    register: async () => {
      const reg = await registerSkills(context, skills)
      return () => reg.dispose()
    },
  })
  assert.equal(surface.active, false)
  assert.equal(registers, 0)
  assert.equal(disposes, 0)

  await surface.setConnected(hasConnectedAccount([{ state: "ready" }]))
  assert.equal(surface.active, true)
  assert.equal(registers, 1)
  assert.equal(disposes, 0)
  assert.deepEqual(added.map((skill) => skill.id), skills.map((skill) => skill.id))

  await surface.setConnected(hasConnectedAccount([{ state: "needs_sign_in" }]))
  assert.equal(surface.active, false)
  assert.equal(registers, 1)
  assert.equal(disposes, 1)

  await surface.setConnected(hasConnectedAccount([{ state: "ready" }]))
  assert.equal(surface.active, true)
  assert.equal(registers, 2)
  await surface.dispose()
  assert.equal(surface.active, false)
  assert.equal(disposes, 2)
  await surface.setConnected(true)
  assert.equal(surface.active, false)
  assert.equal(registers, 2)
})
