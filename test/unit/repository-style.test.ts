// The repository reads to the organisation's repository style: the README's sections in order, the MkDocs site whose
// nav resolves and holds every page, the docs dependencies pinned, the docs job that the required check needs, the
// Pages workflow held to the default branch, the Release's sums named so a downloaded copy verifies, every relative
// link resolving, and none of the standard's legacy words in prose. A published package named as its identifier in
// code formatting is allowed, so prose() removes inline code before the legacy words are matched.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse as parseYaml } from "yaml"

const root = fileURLToPath(new URL("../..", import.meta.url))
const docs = join(root, "docs")

const read = (path: string) => readFileSync(join(root, path), "utf8")
const exists = (path: string) => existsSync(join(root, path))

/** Every Markdown page under docs/, as a path relative to the repository root. */
function pagesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return pagesIn(path)
    return entry.name.endsWith(".md") ? [relative(root, path)] : []
  })
}

/** The text outside fenced code blocks, HTML comments and inline code. */
function prose(text: string): string {
  return text
    .replace(/(```|~~~).*?\1/gs, "")
    .replace(/<!--.*?-->/gs, "")
    .replace(/`[^`\n]*`/g, "")
}

const SECTIONS = ["What it does", "Contract", "Highlights", "30-second start", "Documentation", "Development", "Release", "Licence"]
const CONTRACT = ["For", "Not for", "Publishes", "Consumes", "Run by"] as const
const CONTRACT_PAGE = "docs/reference/contract.md"

/** The five bold lines of a `## Contract` section, each label with text after it. */
function contractLines(text: string): readonly string[] {
  const body = text.replace(/<!--.*?-->/gs, "").replace(/(```|~~~).*?\1/gs, "")
  const section = /^##\s+Contract\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(body)
  if (section === null) return []
  return CONTRACT.filter((label) =>
    new RegExp(`^\\s*[-*]\\s+\\*\\*${label}:\\*\\*\\s*\\S`, "m").test(section[1] ?? ""),
  )
}

// The standard's legacy words that this repository may name, as scripts/repository-check matches them, plus the
// README's own ban on history. The other products' names are left to the organisation's own check, because a plugin is
// host-neutral and the kit refuses an app name in its code.
const LEGACY: readonly (readonly [RegExp, string])[] = [
  [/(?<!@)\bjoe-broadhead\/(?:opencode-[a-z0-9-]+|messaging|heyjelly-deploy|[a-z0-9-]+-plugin)\b/, "an old repository path"],
  [/(?<![\w/@])opencode-mem(?:ory)?\b/, "opencode-mem"],
  [/@joe-broadhead\/[a-z0-9-]+/, "a package name outside code"],
  [/\bParley\b/, "Parley"],
  [/\bMneme\b/, "Mneme"],
  [/\b(?:split from|formerly|moved from|renamed from)\b/i, "history"],
]
const HISTORY: readonly (readonly [RegExp, string])[] = [
  [/\b(?:split from|formerly|moved from|renamed from)\b/i, "history"],
  [/\bD\d{3,4}\b/, "a decision number"],
  [/#\d+\b/, "an issue or pull-request number"],
]
const METADATA = ["README.md", "mkdocs.yml", "AGENTS.md", "CONTRIBUTING.md", "SECURITY.md", "package.json"]

interface Step {
  readonly run?: string
}

interface Job {
  readonly "runs-on"?: string
  readonly needs?: string | readonly string[]
  readonly if?: string
  readonly steps?: readonly Step[]
}

interface Workflow {
  readonly on?: { readonly push?: { readonly branches?: readonly string[] } }
  readonly jobs?: Record<string, Job | undefined>
}

/** A job's needs, as a list, for a workflow whose one or several needs is either form. */
function needsOf(job: Job): string[] {
  const needs = job.needs
  if (needs === undefined) return []
  return typeof needs === "string" ? [needs] : [...needs]
}

/** A named job, or a failed test when the workflow does not declare it. */
function job(workflow: Workflow, name: string): Job {
  const found = workflow.jobs?.[name]
  if (found === undefined) assert.fail(`the workflow has a ${name} job`)
  return found
}

/** The `run` scripts of a workflow's steps, in order across its jobs. */
function stepScripts(path: string): string[] {
  const workflow = parseYaml(read(path)) as Workflow
  return Object.values(workflow.jobs ?? {}).flatMap((entry) => (entry?.steps ?? []).map((step) => step.run ?? ""))
}

/** The first step script and trimmed line that match the pattern, with the script's place in the workflow. */
function findLine(path: string, pattern: RegExp): { readonly at: number; readonly line: string } | undefined {
  const scripts = stepScripts(path)
  for (const [at, script] of scripts.entries()) {
    for (const line of script.split("\n")) {
      if (pattern.test(line.trim())) return { at, line: line.trim() }
    }
  }
  return undefined
}

test("the README has the standard's sections, in order, under a title that is not a package name", () => {
  const text = prose(read("README.md"))
  const heads = [...text.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1]?.trim().toLowerCase() ?? "")
  const found = heads
    .map((head) => SECTIONS.find((section) => head.startsWith(section.toLowerCase())))
    .filter((section): section is string => section !== undefined)
  assert.deepEqual(found, SECTIONS)
  const title = /^#\s+(.+)$/m.exec(text)
  if (title === null) assert.fail("the README has a title")
  assert.ok(!(title[1] ?? "").includes("@"), "the title is not a package name")
})

test("the README and the docs page state the contract's five lines", () => {
  assert.deepEqual(contractLines(read("README.md")), [...CONTRACT])
  assert.ok(exists(CONTRACT_PAGE), CONTRACT_PAGE)
  const headings = [...read(CONTRACT_PAGE).matchAll(/^##\s+(.+)$/gm)].map((match) => match[1]?.trim())
  for (const label of CONTRACT) assert.ok(headings.includes(label), label)
  const mkdocs = read("mkdocs.yml")
  const reference = mkdocs.slice(mkdocs.indexOf("  - Reference:"), mkdocs.indexOf("  - Development:"))
  assert.match(reference, /Contract: reference\/contract\.md/)
})

test("no legacy word appears in the metadata files or in docs/", () => {
  const found: string[] = []
  for (const path of [...METADATA.filter(exists), ...pagesIn(docs)]) {
    const body = prose(read(path))
    for (const [pattern, what] of LEGACY) {
      const match = pattern.exec(body)
      if (match !== null) found.push(`${path}: ${what} (${match[0]})`)
    }
    if (path === "README.md") {
      for (const [pattern, what] of HISTORY) {
        const match = pattern.exec(body)
        if (match !== null) found.push(`${path}: ${what} (${match[0]})`)
      }
    }
  }
  assert.deepEqual(found, [])
})

test("the MkDocs site is Material, with every page in the nav and every requirement pinned", () => {
  assert.ok(exists("mkdocs.yml"))
  assert.ok(exists("docs/index.md"))
  assert.ok(exists("docs/requirements.txt"))
  const mkdocs = read("mkdocs.yml")
  assert.match(mkdocs, /^\s{2}name: material$/m)
  assert.match(mkdocs, /^strict: true$/m)
  for (const section of ["Getting started:", "Guides:", "Reference:", "Development:"]) {
    assert.ok(mkdocs.includes(section), section)
  }

  const requirements = read("docs/requirements.txt")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
  assert.ok(requirements.length > 0)
  for (const requirement of requirements) assert.ok(requirement.includes("=="), requirement)

  const nav = mkdocs.slice(mkdocs.indexOf("\nnav:"))
  const targets = [...nav.matchAll(/^\s+-\s+[^:\n]+:\s+(\S+\.md)\s*$/gm)].map((match) => match[1] ?? "")
  assert.ok(targets.length > 0)
  for (const target of targets) assert.ok(exists(join("docs", target)), target)
  for (const page of pagesIn(docs)) {
    const inDocs = relative(docs, join(root, page))
    assert.ok(nav.includes(`: ${inDocs}`), `${page} is not in the nav`)
  }
  for (const directory of ["getting-started", "guides", "development"]) {
    assert.ok(pagesIn(docs).some((page) => page.startsWith(join("docs", directory))), directory)
  }
})

test("the docs job builds the site on the public runner and the ci check needs it", () => {
  const workflow = parseYaml(read(".github/workflows/ci.yml")) as Workflow
  const docsJob = job(workflow, "docs")
  assert.equal(docsJob["runs-on"], "boxd-public")
  assert.match(JSON.stringify(docsJob.steps), /mkdocs build --strict/)
  assert.match(JSON.stringify(docsJob.steps), /docs\/requirements\.txt/)

  const checkJob = job(workflow, "check")
  assert.equal(checkJob["runs-on"], "boxd-public")
  const steps = JSON.stringify(checkJob.steps)
  for (const step of ["npm run lint", "npm run typecheck", "npm test", "npm run pack", "npx plugin-kit check", "npx plugin-kit docs --check"]) {
    assert.ok(steps.includes(step), step)
  }

  const aggregate = job(workflow, "ci")
  assert.deepEqual(needsOf(aggregate).sort(), ["check", "docs"])
  // Without this condition a failed needed job skips ci, and a skipped required check passes.
  assert.equal(aggregate.if, "always()")
  const aggregateSteps = JSON.stringify(aggregate.steps)
  assert.ok(aggregateSteps.includes("needs.docs.result"))
  assert.ok(aggregateSteps.includes("needs.check.result"))
  assert.ok(aggregateSteps.includes("exit 1"))
  // The names are not the guard: the step must compare each result with success and exit 1 on anything else.
  const aggregateText = read(".github/workflows/ci.yml")
  assert.match(aggregateText, /"\$DOCS_RESULT" != "success"/)
  assert.match(aggregateText, /"\$CHECK_RESULT" != "success"/)
})

test("a second workflow publishes the site to GitHub Pages only on a push to master", () => {
  const workflow = parseYaml(read(".github/workflows/docs.yml")) as Workflow
  const build = job(workflow, "build")
  assert.equal(build["runs-on"], "boxd-public")
  assert.match(JSON.stringify(build.steps), /mkdocs build --strict/)
  assert.match(JSON.stringify(build.steps), /upload-pages-artifact/)
  const deploy = job(workflow, "deploy")
  assert.deepEqual(needsOf(deploy), ["build"])
  // A manual run from another branch builds the site; it must not publish it.
  assert.equal(deploy.if, "github.event_name == 'push' && github.ref == 'refs/heads/master'")
  assert.ok(workflow.on?.push?.branches?.includes("master"), "the workflow runs on a push to master")
})

test("the Release's SHA256SUMS names bare files, so sha256sum -c passes on a download", () => {
  const write = findLine(".github/workflows/release.yml", /sha256sum\b.*> .*SHA256SUMS\)?$/)
  assert.ok(write !== undefined, "release.yml writes no SHA256SUMS")
  assert.equal(
    write.line,
    "(cd release && sha256sum ./*.tgz ./conformance.json > SHA256SUMS)",
    "release.yml writes SHA256SUMS with a folder in each name",
  )
  const check = findLine(".github/workflows/release.yml", /sha256sum -c SHA256SUMS\)?$/)
  assert.ok(check !== undefined, "release.yml does not check SHA256SUMS")
  assert.equal(check.line, "(cd release && sha256sum -c SHA256SUMS)", "release.yml checks SHA256SUMS somewhere else")
  assert.ok(check.at > write.at, "release.yml checks SHA256SUMS before it writes them")

  const directory = mkdtempSync(join(tmpdir(), "release-sums-"))
  const download = mkdtempSync(join(tmpdir(), "release-download-"))
  try {
    mkdirSync(join(directory, "release"))
    writeFileSync(join(directory, "release", "example-0.0.1.tgz"), "the tarball")
    writeFileSync(join(directory, "release", "conformance.json"), "{}\n")
    execFileSync("bash", ["-c", `set -euo pipefail\n${write.line}\n${check.line}`], { cwd: directory, stdio: "pipe" })
    const sums = readFileSync(join(directory, "release", "SHA256SUMS"), "utf8").trim().split("\n")
    assert.equal(sums.length, 2, "SHA256SUMS does not name both release files")
    for (const line of sums) {
      const name = line.split(/\s+/).slice(1).join(" ")
      assert.match(name, /^\.\/[^/]+$/, `SHA256SUMS names ${name}, not a file beside it`)
    }
    for (const file of ["example-0.0.1.tgz", "conformance.json", "SHA256SUMS"]) {
      copyFileSync(join(directory, "release", file), join(download, file))
    }
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: download, stdio: "pipe" })
  } finally {
    rmSync(directory, { recursive: true, force: true })
    rmSync(download, { recursive: true, force: true })
  }
})

test("every relative link in the README and in docs/ resolves", () => {
  const broken: string[] = []
  for (const path of ["README.md", ...pagesIn(docs).map((page) => relative(root, page))]) {
    for (const match of prose(read(path)).matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = match[1] ?? ""
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#")) continue
      const file = target.split("#", 1)[0]?.split("?", 1)[0] ?? ""
      if (file.length === 0) continue
      const resolved = resolve(root, dirname(join(root, path)), file)
      if (!existsSync(resolved)) broken.push(`${path}: ${target}`)
      if (path.startsWith("docs/")) {
        const inside = relative(docs, resolved)
        if (inside.startsWith("..") || inside === "") broken.push(`${path}: ${target} leaves docs/`)
      }
    }
  }
  assert.deepEqual(broken, [])
})
