#!/usr/bin/env node
/**
 * The repository's brand guard: no product of ours is named in a path or a comment-stripped text file.
 *
 * The guard is built from fragments, so its own source carries no banned token. It checks the three names the wave's
 * invariant lists: the first anywhere in a path or file, the second anywhere, and the third only as a bounded word so
 * ordinary words such as `prune` stay allowed. Comments are stripped first, because a page may discuss a name without
 * shipping it. A file may allow a name through `scripts/brand-allowlist.json`, and an entry the tree no longer carries
 * fails the guard, so the allowlist can only fall.
 *
 *   node scripts/check-brand.mjs --self-test
 *   node scripts/check-brand.mjs
 */
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join, relative, sep } from "node:path"

const ONE = "jel" + "ly"
const TWO = "toq" + "an"
const THREE = "ru" + "ne"
const BRANDS = Object.freeze([
  { name: "the first brand", pattern: new RegExp(ONE, "i") },
  { name: "the second brand", pattern: new RegExp(TWO, "i") },
  { name: "the third brand", pattern: new RegExp(`\\b${THREE}\\b`, "i") },
])
const SKIP = new Set([".git", "node_modules", "dist", "site", "release", ".cache", "coverage", ".venv", "vendor"])
const BINARY = /\.(?:woff2?|png|jpe?g|gif|ico|zip|tgz|gz|pdf|bin|wasm|mp[34]|webp|avif)$/i
const LOCK = /^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.ya?ml|yarn\.lock|bun\.lockb?)$/i
const ALLOW = "scripts/brand-allowlist.json"

/** Every text file under `root`, as a path relative to it and its text. */
function files(root) {
  const out = []
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(join(directory, entry.name))
      } else if (entry.isFile()) {
        const absolute = join(directory, entry.name)
        const path = relative(root, absolute).split(sep).join("/")
        if (BINARY.test(path) || LOCK.test(entry.name)) continue
        out.push({ path, text: readFileSync(absolute, "utf8") })
      }
    }
  }
  walk(root)
  return out
}

/** A file's text with its block comments and whole-line comments removed. */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trimStart()
      return !trimmed.startsWith("//") && !trimmed.startsWith("#") && !trimmed.startsWith("*")
    })
    .join("\n")
}

/** Every finding in a set of files, with the allowlist applied. */
function scan(entries, allowlist = {}) {
  const allowed = allowlist !== null && typeof allowlist === "object" && typeof allowlist.allowed === "object" && allowlist.allowed !== null ? allowlist.allowed : {}
  const findings = []
  const seen = new Map()
  for (const file of entries) {
    const names = new Set()
    const text = stripComments(file.text)
    for (const brand of BRANDS) {
      if (brand.pattern.test(file.path)) names.add(brand.name)
      if (brand.pattern.test(text)) names.add(brand.name)
    }
    const permitted = new Set(Array.isArray(allowed[file.path]) ? allowed[file.path] : [])
    for (const name of names) if (!permitted.has(name)) findings.push({ path: file.path, name })
    seen.set(file.path, names)
  }
  for (const [path, names] of Object.entries(allowed)) {
    if (!seen.has(path)) {
      findings.push({ path, name: "a stale allowlist entry for a file the tree does not carry" })
      continue
    }
    for (const name of names) if (!seen.get(path)?.has(name)) findings.push({ path, name: `a stale allowlist entry for ${String(name)}` })
  }
  return findings
}

/** The guard's own cases: a planted name and a stale allowlist entry must fail, a comment and an ordinary word must not. */
function selfTest() {
  const cases = [
    { name: "a clean file", entries: [{ path: "src/a.ts", text: "const value = 1" }], allow: {}, expected: 0 },
    { name: "a planted value", entries: [{ path: "src/a.ts", text: `const value = "${ONE}"` }], allow: {}, expected: 1 },
    { name: "a planted path", entries: [{ path: `src/${ONE}.ts`, text: "" }], allow: {}, expected: 1 },
    { name: "an ordinary word with the third name inside", entries: [{ path: "src/a.ts", text: "const prune = true" }], allow: {}, expected: 0 },
    { name: "a bounded third name", entries: [{ path: "src/a.ts", text: `const value = "${THREE}"` }], allow: {}, expected: 1 },
    { name: "an allowed name", entries: [{ path: "src/a.ts", text: `const value = "${ONE}"` }], allow: { allowed: { "src/a.ts": ["the first brand"] } }, expected: 0 },
    { name: "a stale allowlist entry", entries: [{ path: "src/a.ts", text: "const value = 1" }], allow: { allowed: { "src/a.ts": ["the first brand"] } }, expected: 1 },
  ]
  const failures = []
  for (const item of cases) {
    const found = scan(item.entries, item.allow)
    if (found.length !== item.expected) failures.push(`${item.name}: expected ${item.expected} findings, found ${found.length}`)
  }
  const commented = scan([{ path: "src/a.ts", text: `// ${ONE}\nconst value = 1` }])
  if (commented.length !== 0) failures.push("a comment line was flagged")
  return failures
}

const args = process.argv.slice(2)
if (args.includes("--self-test")) {
  const failures = selfTest()
  if (failures.length > 0) {
    for (const failure of failures) console.error(`brand-guard self-test: ${failure}`)
    process.exit(1)
  }
  console.log("brand-guard self-test: ok")
} else {
  const root = process.cwd()
  let allowlist = {}
  if (existsSync(join(root, ALLOW))) {
    try {
      allowlist = JSON.parse(readFileSync(join(root, ALLOW), "utf8"))
    } catch (error) {
      console.error(`${ALLOW}: not JSON: ${error instanceof Error ? error.message : String(error)}`)
      process.exit(1)
    }
  }
  const findings = scan(files(root), allowlist)
  for (const finding of findings) console.error(`${finding.path}: ${finding.name}`)
  if (findings.length > 0) {
    console.error(`brand-guard: ${findings.length} findings`)
    process.exit(1)
  }
  console.log("brand-guard: ok")
}
