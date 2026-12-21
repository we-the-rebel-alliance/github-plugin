// The contract pin is one truth, written once in `package.json` and once in the lockfile, and the pages that name it
// carry the same tag and commit. The README and the contract page must not drift from the pin, and a lockfile that
// resolved the contract over `ssh://` would fail `npm ci` on a machine with no key.
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../..", import.meta.url))
const read = (path: string) => readFileSync(join(root, path), "utf8")
const CONTRACT = "@we-the-rebel-alliance/plugin-contract"
const REPOSITORY = "https://github.com/we-the-rebel-alliance/plugin-contract.git"
const SHA = /^[0-9a-f]{40}$/

interface PackageFile {
  readonly devDependencies?: Readonly<Record<string, string>>
}

interface LockEntry {
  readonly version?: string
  readonly resolved?: string
}

interface Lockfile {
  readonly packages?: Readonly<Record<string, LockEntry | undefined>>
}

/** The pinned spec from `package.json`: its URL and its release tag. The commit is the lockfile's. */
function pinned(): { readonly spec: string; readonly tag: string } {
  const spec = (JSON.parse(read("package.json")) as PackageFile).devDependencies?.[CONTRACT]
  assert.ok(spec !== undefined, `package.json does not depend on ${CONTRACT}`)
  const [url, fragment] = spec.split("#")
  assert.equal(url, `git+${REPOSITORY}`, `package.json pins the contract at ${String(url)}`)
  assert.ok(fragment !== undefined && fragment.startsWith("v"), `package.json names no release tag: ${spec}`)
  return { spec, tag: fragment }
}

/** The 40-hex commit the lockfile resolved the contract at, or a failed assertion. */
function lockCommit(): string {
  const lock = JSON.parse(read("package-lock.json")) as Lockfile
  const entry = lock.packages?.[`node_modules/${CONTRACT}`]
  assert.ok(entry?.resolved !== undefined, `the lockfile's ${CONTRACT} entry states no resolved URL`)
  const resolved = entry.resolved!
  assert.ok(resolved.startsWith(`git+https://github.com/we-the-rebel-alliance/plugin-contract.git#`), `the lockfile resolved the contract at ${resolved}`)
  const commit = resolved.split("#")[1] ?? ""
  assert.ok(SHA.test(commit), `the lockfile resolved no 40-hex commit: ${resolved}`)
  return commit
}

/** Every Markdown page under `docs/`, as paths relative to the repository root. */
function pagesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return pagesIn(path)
    return entry.name.endsWith(".md") ? [relative(root, path)] : []
  })
}

test("package.json pins the contract at a release tag over git+https", () => {
  const { spec } = pinned()
  // A release tag is vX.Y.Z, and a prerelease such as v0.0.0-beta adds one hyphenated suffix.
  assert.match(spec, /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
})

test("the lockfile resolves the contract at the pinned tag, over git+https, at a commit", () => {
  const { tag } = pinned()
  const lock = JSON.parse(read("package-lock.json")) as Lockfile
  const rootSpec = (lock as unknown as { packages?: Record<string, { devDependencies?: Record<string, string> } | undefined> }).packages?.[""]?.devDependencies?.[CONTRACT]
  assert.equal(rootSpec, `git+${REPOSITORY}#${tag}`, "the lockfile's own dependency spec differs from package.json")
  const entry = lock.packages?.[`node_modules/${CONTRACT}`]
  assert.ok(entry !== undefined, `the lockfile has no entry for ${CONTRACT}`)
  assert.equal(entry.version, tag.slice(1), `the lockfile resolves ${String(entry.version)}, not ${tag.slice(1)}`)
  lockCommit()
})

test("no lockfile URL uses ssh", () => {
  const text = read("package-lock.json")
  assert.ok(!/ssh:\/\//.test(text), "package-lock.json holds an ssh:// URL, which a fresh npm ci cannot reach without a key")
})

test("README.md and the contract page name the pinned tag and the lockfile's commit", () => {
  const { tag } = pinned()
  const commit = lockCommit()
  const readme = read("README.md")
  assert.ok(readme.includes(`\`${tag}\``), `README.md does not name ${tag}`)
  assert.ok(readme.includes(commit), `README.md does not name the pinned commit ${commit}`)
  const page = read("docs/reference/contract.md")
  assert.ok(page.includes(`\`${tag}\``), `docs/reference/contract.md does not name ${tag}`)
  assert.ok(page.includes(commit), `docs/reference/contract.md does not name the pinned commit ${commit}`)
})

test("the installed contract is the pinned release", () => {
  const { tag } = pinned()
  const installed = JSON.parse(readFileSync(join(root, "node_modules", CONTRACT, "package.json"), "utf8")) as { readonly version?: string }
  assert.equal(installed.version, tag.slice(1), "node_modules holds another contract release than the pin")
})

test("the contract page's @opencode/plugin digest is the lockfile's, at the version it names", () => {
  const lock = JSON.parse(read("package-lock.json")) as {
    readonly packages?: Readonly<Record<string, { readonly version?: string; readonly integrity?: string } | undefined>>
  }
  const entry = lock.packages?.["node_modules/@opencode/plugin"]
  assert.ok(entry?.version !== undefined, "the lockfile has no @opencode/plugin entry")
  assert.ok(entry.integrity !== undefined, "the lockfile's @opencode/plugin entry states no integrity")
  const page = read("docs/reference/contract.md")
  const row = /\|\s*`@opencode\/plugin`\s*\|\s*`([^`]+)`\s*\|\s*`([^`]+)`/.exec(page)
  assert.ok(row !== null, "docs/reference/contract.md has no @opencode/plugin row")
  assert.equal(row[1], entry.version, "the contract page names another @opencode/plugin version than the lockfile")
  assert.equal(row[2], entry.integrity, "the contract page names another @opencode/plugin digest than the lockfile")
})

test("the README and the docs pages carry no em or en dash", () => {
  const found: string[] = []
  for (const path of ["README.md", ...pagesIn(join(root, "docs"))]) {
    const text = read(path)
    if (/[\u2013\u2014]/.test(text)) found.push(path)
  }
  assert.deepEqual(found, [])
})

test("the shipped bundle carries no product brand", () => {
  // Built from fragments so this file names no banned token.
  const names = ["jel" + "ly", "toq" + "an", `\\b${"ru" + "ne"}\\b`]
  const text = read("dist/index.js")
  for (const name of names) assert.ok(!new RegExp(name, "i").test(text), `dist/index.js carries a product brand (${name})`)
})
