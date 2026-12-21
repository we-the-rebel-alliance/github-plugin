// The repository reads to the organisation's repository style: the README's sections in order, the MkDocs site whose
// nav resolves and holds every page, the docs dependencies pinned, the workflows that call the organisation's reusable
// plugin CI, docs and release, the required `ci` check that needs every job, the organisation's defaults left to
// .github, every relative link resolving, and none of the standard's legacy words in prose. A published package named
// as its identifier in code formatting is allowed, so prose() removes inline code before the legacy words are matched.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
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
// The old repository path is built from fragments so the test can name it without writing a bare brand token in
// source, which the kit's forbidden scan refuses.
const LEGACY_REPOSITORY = new RegExp(`(?<!@)\\bjoe-broadhead\\/(?:opencode-[a-z0-9-]+|messaging|${"hey" + "jel" + "ly"}-deploy|[a-z0-9-]+-plugin)\\b`)
const LEGACY: readonly (readonly [RegExp, string])[] = [
  [LEGACY_REPOSITORY, "an old repository path"],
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
  readonly uses?: string
  readonly permissions?: Record<string, string>
  readonly with?: Record<string, unknown>
  readonly steps?: readonly Step[]
}

interface Workflow {
  readonly on?: {
    readonly pull_request?: unknown
    readonly merge_group?: unknown
    readonly workflow_dispatch?: unknown
    readonly push?: { readonly branches?: readonly string[]; readonly tags?: readonly string[] }
  }
  readonly concurrency?: { readonly group?: string; readonly "cancel-in-progress"?: string | boolean }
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

test("the legacy repository path still refuses the old deployment repository", () => {
  assert.ok(LEGACY_REPOSITORY.test(`joe-broadhead/${"hey" + "jel" + "ly"}-deploy`))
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
      // A link destination such as `#30-second-start` is an anchor, not a number a person reads in the prose.
      const readable = body.replace(/\]\([^)\s]*\)/g, "]")
      for (const [pattern, what] of HISTORY) {
        const match = pattern.exec(readable)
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
    if (page.startsWith("docs/fonts/")) continue
    const inDocs = relative(docs, join(root, page))
    assert.ok(nav.includes(`: ${inDocs}`), `${page} is not in the nav`)
  }
  for (const directory of ["getting-started", "guides", "development"]) {
    assert.ok(pagesIn(docs).some((page) => page.startsWith(join("docs", directory))), directory)
  }
})

// A called workflow's checks report as `<caller> / <callee>`, so the calling job is `plugin`, never `ci`, and `ci` is
// the aggregate that needs every job. A called workflow cannot hold more permission than its caller grants. The plugin CI
// and the repository check follow `master`; the release workflow is pinned by commit, because it writes a release.
const PLUGIN_CI = "we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-ci.yml@master"
const REPOSITORY_CHECK = "we-the-rebel-alliance/.github/.github/workflows/reusable-repository-check.yml@master"
const RELEASE = "we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-release.yml@df619fa03ec7fcd69cf0c415170edc204c6418b9"
const HOST_RANGE = ">=2.5.1 <2.7.0"
const CONTRACT_SPEC = "git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta"
const CONTRACT_COMMIT = "06404083bb6a9f201e05c95410afefcbee0ca570"

test("ci.yml calls the reusable plugin CI, and the required ci check needs every job", () => {
  const workflow = parseYaml(read(".github/workflows/ci.yml")) as Workflow
  const plugin = job(workflow, "plugin")
  assert.equal(plugin.uses, PLUGIN_CI)
  assert.deepEqual(plugin.with, { runner: "boxd-public", install: true, "opencode-version": "2.6.4" })

  // The pack check is the one step the reusable does not run, so it stays here as its own job.
  const pack = job(workflow, "pack")
  assert.equal(pack["runs-on"], "boxd-public")
  assert.match(JSON.stringify(pack.steps), /npm run pack/)

  // The standard's docs job builds the site and proves it carries its own faces.
  const docs = job(workflow, "docs")
  assert.equal(docs["runs-on"], "boxd-public")
  assert.match(JSON.stringify(docs.steps), /mkdocs build --strict/)
  assert.match(JSON.stringify(docs.steps), /fonts\/openmono/)

  // The organisation's repository standards run beside the code gate, and the aggregate needs them too.
  const repository = job(workflow, "repo-check")
  assert.equal(repository.uses, REPOSITORY_CHECK)
  assert.deepEqual(repository.with, { runner: "boxd-public", kind: "plugin" })

  const aggregate = job(workflow, "ci")
  assert.equal(aggregate.if, "always()")
  assert.deepEqual(needsOf(aggregate).sort(), ["brand-check", "docs", "pack", "plugin", "repo-check"])

  const brand = job(workflow, "brand-check")
  assert.equal(brand["runs-on"], "boxd-public")
  const brandSteps = JSON.stringify(brand.steps)
  assert.match(brandSteps, /scripts\/check-brand\.mjs --self-test/)
  assert.match(brandSteps, /scripts\/check-brand\.mjs/)
  assert.doesNotMatch(brandSteps, /plugin-kit forbidden/)
  const aggregateSteps = JSON.stringify(aggregate.steps)
  assert.match(aggregateSteps, /join\(needs\.\*\.result/)
  assert.match(aggregateSteps, /exit 1/)

  assert.ok(workflow.on !== undefined && "merge_group" in workflow.on, "ci.yml has no merge_group: trigger")
  // The group is per workflow and ref, and a push to master is never cancelled.
  const text = read(".github/workflows/ci.yml")
  assert.match(text, /group: ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}/)
  assert.match(text, /cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/master' \}\}/)
})

test("the docs workflow builds, carries its faces, and publishes only on a push to master", () => {
  const workflow = parseYaml(read(".github/workflows/docs.yml")) as Workflow & { readonly jobs?: Record<string, Job | undefined> }
  const build = job(workflow, "build")
  assert.equal(build["runs-on"], "boxd-public")
  const buildSteps = JSON.stringify(build.steps)
  assert.match(buildSteps, /mkdocs build --strict/)
  assert.match(buildSteps, /fonts\/openmono/)
  const deploy = job(workflow, "deploy")
  assert.equal(deploy["runs-on"], "boxd-public")
  assert.deepEqual(needsOf(deploy), ["build"])
  assert.equal(deploy.if, "github.event_name == 'push' && github.ref == 'refs/heads/master'")
  assert.deepEqual(deploy.permissions, { pages: "write", "id-token": "write" })
  const deploySteps = JSON.stringify(deploy.steps)
  assert.match(deploySteps, /actions\/deploy-pages@[0-9a-f]{40}/)
  assert.ok(workflow.on?.push?.branches?.includes("master"), "the workflow runs on a push to master")
  assert.ok(workflow.on !== undefined && "workflow_dispatch" in workflow.on, "the workflow runs by hand too")
  const text = read(".github/workflows/docs.yml")
  for (const action of ["actions/configure-pages", "actions/upload-pages-artifact", "actions/deploy-pages", "actions/checkout"]) {
    assert.match(text, new RegExp(`${action.replace("/", "\\/")}@[0-9a-f]{40}`), action)
  }
})

test("the release workflow calls the reusable plugin release with contents: write", () => {
  const workflow = parseYaml(read(".github/workflows/release.yml")) as Workflow
  const release = job(workflow, "release")
  assert.equal(release.uses, RELEASE)
  assert.deepEqual(release.with, { runner: "boxd-public" })
  assert.equal(release.permissions?.contents, "write")
  assert.deepEqual(workflow.on?.push?.tags, ["v*"])
  // The reusable workflow writes bare-name SHA256SUMS and checks it, so the caller holds no step of its own.
  assert.ok(!/^\s+run:/m.test(read(".github/workflows/release.yml")), "release.yml copies the release steps")
})

test("the organisation's defaults are not copied here, and actionlint knows our runner labels", () => {
  const duplicates = [
    ".github/ISSUE_TEMPLATE/bug.yml",
    ".github/ISSUE_TEMPLATE/feature.yml",
    ".github/PULL_REQUEST_TEMPLATE.md",
    "SECURITY.md",
  ]
  for (const path of duplicates) assert.ok(!exists(path), `${path} is a copy of an organisation default`)
  const config = parseYaml(read(".github/actionlint.yaml")) as {
    readonly "self-hosted-runner"?: { readonly labels?: readonly string[] }
  }
  for (const label of ["boxd", "boxd-public", "boxd-windows", "boxd-deploy"]) {
    assert.ok(config["self-hosted-runner"]?.labels?.includes(label), `.github/actionlint.yaml does not name ${label}`)
  }
})

test("package.json is private, and its description is the standard's shape", () => {
  const pkg = JSON.parse(read("package.json")) as { readonly private?: boolean; readonly description?: string }
  assert.equal(pkg.private, true)
  const description = pkg.description ?? ""
  assert.ok(description.length > 0, "the description is empty")
  assert.ok(description.length <= 120, `the description is ${description.length} characters, more than 120`)
  assert.ok(!description.endsWith("."), "the description ends with a full stop")
})

test("the site sets code in self-hosted OpenMono, with the licence and a pin for every face", () => {
  const mkdocs = read("mkdocs.yml")
  assert.match(mkdocs, /^\s{2}font: false$/m)
  const css = read("docs/stylesheets/extra.css")
  assert.match(css, /--md-code-font: "OpenMono"/)
  assert.match(css, /--md-text-font: "Inter"/)
  const faces = ["OpenMono-Regular.woff2", "OpenMono-Italic.woff2", "OpenMono-SemiBold.woff2", "OpenMono-Bold.woff2"]
  const attribution = read("docs/fonts/openmono/ATTRIBUTION.md")
  assert.match(attribution, /anomalyco\/openmono/)
  assert.ok(exists("docs/fonts/openmono/OFL.txt"), "docs/fonts/openmono/OFL.txt")
  assert.match(read("docs/fonts/openmono/OFL.txt"), /SIL OPEN FONT LICENSE/)
  for (const face of faces) {
    const path = `docs/fonts/openmono/${face}`
    assert.ok(exists(path), path)
    const hash = createHash("sha256").update(readFileSync(join(root, path))).digest("hex")
    assert.ok(attribution.includes(`\`${face}\``), `${face} is not named in the attribution`)
    assert.ok(attribution.includes(hash), `${face} does not match its SHA-256 pin`)
    assert.ok(css.includes(`url("../fonts/openmono/${face}")`), `${face} has no @font-face`)
  }
  const inter = ["InterVariable.woff2", "InterVariable-Italic.woff2"]
  const interAttribution = read("docs/fonts/inter/ATTRIBUTION.md")
  assert.match(interAttribution, /rsms\/inter/)
  assert.ok(exists("docs/fonts/inter/OFL.txt"), "docs/fonts/inter/OFL.txt")
  for (const face of inter) {
    const path = `docs/fonts/inter/${face}`
    assert.ok(exists(path), path)
    const hash = createHash("sha256").update(readFileSync(join(root, path))).digest("hex")
    assert.ok(interAttribution.includes(`\`${face}\``), `${face} is not named in the attribution`)
    assert.ok(interAttribution.includes(hash), `${face} does not match its SHA-256 pin`)
    assert.ok(css.includes(`url("../fonts/inter/${face}")`), `${face} has no @font-face`)
  }
  assert.ok(!/fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net/.test(mkdocs + css), "a font host is named")
})

interface PinnedPackage {
  readonly version?: string
  readonly capabilities?: {
    readonly plugin?: { readonly host?: { readonly opencode?: string; readonly tested?: readonly string[] } }
  }
  readonly devDependencies?: Readonly<Record<string, string>>
}

test("the package is 0.0.11, on OpenCode 2.6.4 and the contract v0.0.0-beta", () => {
  const pkg = JSON.parse(read("package.json")) as PinnedPackage
  assert.equal(pkg.version, "0.0.11")
  const host = pkg.capabilities?.plugin?.host
  assert.equal(host?.opencode, HOST_RANGE)
  assert.deepEqual(host?.tested, ["2.6.4", "2.5.1"])
  const dev = pkg.devDependencies ?? {}
  for (const name of ["@opencode/client", "@opencode/plugin", "@opencode/sdk"]) {
    assert.equal(dev[name], "2.6.4", name)
  }
  assert.equal(dev["@we-the-rebel-alliance/plugin-contract"], CONTRACT_SPEC)
  const lock = JSON.parse(read("package-lock.json")) as {
    readonly packages?: Readonly<Record<string, { readonly version?: string; readonly resolved?: string } | undefined>>
  }
  const entry = lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]
  assert.equal(entry?.version, "0.0.0-beta")
  assert.ok(entry?.resolved?.endsWith(`#${CONTRACT_COMMIT}`), `the lockfile resolves ${String(entry?.resolved)}`)
})

test("every test file is named in both the testing page and AGENTS.md, so neither can drift from the suite", () => {
  const tests = readdirSync(join(root, "test"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.ts"))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split("\\").join("/"))
  assert.ok(tests.length > 0, "test/ holds no test file")
  const prosePages = ["docs/development/testing.md", "AGENTS.md"]
  const missing: string[] = []
  for (const page of prosePages) {
    const text = read(page)
    for (const path of tests) if (!text.includes(`\`${path}\``)) missing.push(`${page} does not name ${path}`)
  }
  assert.deepEqual(missing, [], missing.join("; "))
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
