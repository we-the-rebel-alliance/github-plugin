#!/usr/bin/env node
/**
 * The repository's brand guard: no product of ours is named in a path or a comment-stripped text file.
 *
 * The guard is built from fragments, so its own source carries no banned token. It checks the three names the wave's
 * invariant lists: the first anywhere in a path or file, the second anywhere, and the third as a token with a non
 * alphanumeric edge, so ordinary words such as `prune` stay allowed. Comments are stripped by file type, keeping
 * strings, templates, regular expressions, JSX text and Markdown content. A file may allow a name through
 * `scripts/brand-allowlist.json`, and an entry the tree no longer carries fails the guard, so the allowlist can only
 * fall.
 *
 *   node scripts/check-brand.mjs --self-test
 *   node scripts/check-brand.mjs
 */
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { extname, join, relative, sep } from "node:path"

const ONE = "jel" + "ly"
const TWO = "toq" + "an"
const THREE = "ru" + "ne"
const BRANDS = Object.freeze([
  { name: "the first brand", pattern: new RegExp(ONE, "i") },
  { name: "the second brand", pattern: new RegExp(TWO, "i") },
  // A non-alphanumeric left edge and a plural or non-alphanumeric right edge catch underscored and plural forms,
  // while ordinary words that contain the letters stay allowed.
  { name: "the third brand", pattern: new RegExp(`(^|[^a-z0-9])${THREE}(s|[^a-z0-9]|$)`, "i") },
])
const SKIP = new Set([".git", "node_modules", "dist", "site", "release", ".cache", "coverage", ".venv", "vendor"])
const BINARY = /\.(?:woff2?|png|jpe?g|gif|ico|zip|tgz|gz|pdf|bin|wasm|mp[34]|webp|avif)$/i
const LOCK = /^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.ya?ml|yarn\.lock|bun\.lockb?)$/i
const ALLOW = "scripts/brand-allowlist.json"
const SCRIPT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"])
const REGEX_BEFORE = /[([{=,:;!&|?+\-*%^~<>]$/
const REGEX_WORD = /\b(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/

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

/** Whether a slash after `before` begins a regular expression rather than a division. */
function regexAllowed(before) {
  const trimmed = before.replace(/\s+$/, "")
  if (trimmed === "") return true
  return REGEX_BEFORE.test(trimmed) || REGEX_WORD.test(trimmed)
}

/** A script's text with its comments removed, keeping strings, templates and regular expressions. */
function stripScript(text) {
  let out = ""
  let index = 0
  let state = "code"
  while (index < text.length) {
    const char = text[index]
    const next = text[index + 1]
    if (state === "code") {
      if (char === "/" && next === "/") {
        state = "line"
        index += 2
        continue
      }
      if (char === "/" && next === "*") {
        state = "block"
        index += 2
        continue
      }
      if (char === "'" || char === '"') {
        state = char === "'" ? "single" : "double"
        out += char
        index++
        continue
      }
      if (char === "`") {
        state = "template"
        out += char
        index++
        continue
      }
      if (char === "/" && regexAllowed(out)) {
        state = "regex"
        out += char
        index++
        continue
      }
      out += char
      index++
      continue
    }
    if (state === "line") {
      if (char === "\n") {
        state = "code"
        out += char
      }
      index++
      continue
    }
    if (state === "block") {
      if (char === "*" && next === "/") {
        state = "code"
        index += 2
      } else {
        index++
      }
      continue
    }
    if (state === "single" || state === "double") {
      out += char
      if (char === "\\") {
        out += next ?? ""
        index += 2
        continue
      }
      if ((state === "single" && char === "'") || (state === "double" && char === '"')) state = "code"
      index++
      continue
    }
    if (state === "template") {
      out += char
      if (char === "\\") {
        out += next ?? ""
        index += 2
        continue
      }
      if (char === "`") state = "code"
      index++
      continue
    }
    // A regular expression literal: keep everything until its closing slash and flags.
    out += char
    if (char === "\\") {
      out += next ?? ""
      index += 2
      continue
    }
    if (char === "/") {
      state = "code"
      index++
      while (index < text.length && /[a-z]/i.test(text[index])) {
        out += text[index]
        index++
      }
      continue
    }
    index++
  }
  return out
}

/** A stylesheet's text with its block comments removed, keeping quoted strings. */
function stripStyles(text) {
  let out = ""
  let index = 0
  let quote
  while (index < text.length) {
    const char = text[index]
    const next = text[index + 1]
    if (quote !== undefined) {
      out += char
      if (char === "\\") {
        out += next ?? ""
        index += 2
        continue
      }
      if (char === quote) quote = undefined
      index++
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      out += char
      index++
      continue
    }
    if (char === "/" && next === "*") {
      index += 2
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) index++
      index += 2
      continue
    }
    out += char
    index++
  }
  return out
}

/** A YAML or shell line's text with `#` comments removed, keeping quoted values. */
function stripHash(text) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      let quote
      for (let index = 0; index < line.length; index++) {
        const char = line[index]
        if (quote !== undefined) {
          if (char === "\\") index++
          else if (char === quote) quote = undefined
          continue
        }
        if (char === "'" || char === '"') {
          quote = char
          continue
        }
        if (char === "#" && (index === 0 || /\s/.test(line[index - 1] ?? ""))) return line.slice(0, index)
      }
      return line
    })
    .join("\n")
}

/** A file's text with the comments its language uses removed. Markdown content is kept whole. */
function stripComments(path, text) {
  const extension = extname(path).toLowerCase()
  if (SCRIPT.has(extension)) return stripScript(text)
  if (extension === ".css") return stripStyles(text)
  if (extension === ".yml" || extension === ".yaml" || extension === ".sh" || extension === ".bash") return stripHash(text)
  if (extension === ".md" || extension === ".mdx" || extension === ".html" || extension === ".htm") return text.replace(/<!--[\s\S]*?-->/g, "")
  return text
}

/** Whether an allowlist entry names one of the brands. */
function brandNames() {
  return new Set(BRANDS.map((brand) => brand.name))
}

/** Every finding in a set of files, with the allowlist applied. */
function scan(entries, allowlist = {}) {
  const known = brandNames()
  const allowed = allowlist !== null && typeof allowlist === "object" && typeof allowlist.allowed === "object" && allowlist.allowed !== null ? allowlist.allowed : {}
  const findings = []
  const seen = new Map()
  for (const file of entries) {
    const names = new Set()
    const text = stripComments(file.path, file.text)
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
    for (const name of names) {
      if (!known.has(name)) findings.push({ path, name: `an allowlist entry that does not name a brand: ${String(name)}` })
      else if (!seen.get(path)?.has(name)) findings.push({ path, name: `a stale allowlist entry for ${String(name)}` })
    }
  }
  return findings
}

/** The guard's own cases: a planted name and a stale allowlist entry must fail, comments and ordinary words must not. */
function selfTest() {
  const cases = [
    { name: "a clean file", entries: [{ path: "src/a.ts", text: "const value = 1" }], allow: {}, expected: 0 },
    { name: "a planted value", entries: [{ path: "src/a.ts", text: `const value = "${ONE}"` }], allow: {}, expected: 1 },
    { name: "a planted path", entries: [{ path: `src/${ONE}.ts`, text: "" }], allow: {}, expected: 1 },
    { name: "an ordinary word with the third name inside", entries: [{ path: "src/a.ts", text: "const prune = true" }], allow: {}, expected: 0 },
    { name: "a bounded third name", entries: [{ path: "src/a.ts", text: `const value = "${THREE}"` }], allow: {}, expected: 1 },
    { name: "an underscored third name", entries: [{ path: "src/a.ts", text: `const value = "work_${THREE}"` }], allow: {}, expected: 1 },
    { name: "a plural third name", entries: [{ path: "src/a.ts", text: `const value = "${THREE}s"` }], allow: {}, expected: 1 },
    { name: "a block-comment string", entries: [{ path: "src/a.ts", text: `const value = "/* ${ONE} */"` }], allow: {}, expected: 1 },
    { name: "a template with a line-comment marker", entries: [{ path: "src/a.ts", text: `const value = \`// ${ONE}\`` }], allow: {}, expected: 1 },
    { name: "a regular expression", entries: [{ path: "src/a.ts", text: `const pattern = /${ONE}/` }], allow: {}, expected: 1 },
    { name: "a line comment", entries: [{ path: "src/a.ts", text: `// ${ONE}\nconst value = 1` }], allow: {}, expected: 0 },
    { name: "a block comment", entries: [{ path: "src/a.ts", text: `/* ${ONE} */\nconst value = 1` }], allow: {}, expected: 0 },
    { name: "a Markdown heading", entries: [{ path: "README.md", text: `# ${ONE}` }], allow: {}, expected: 1 },
    { name: "a Markdown bullet", entries: [{ path: "README.md", text: `* ${TWO}` }], allow: {}, expected: 1 },
    { name: "a YAML comment", entries: [{ path: "config.yml", text: `# ${ONE}\nname: test` }], allow: {}, expected: 0 },
    { name: "a YAML value", entries: [{ path: "config.yml", text: `name: ${ONE}` }], allow: {}, expected: 1 },
    { name: "a shell comment", entries: [{ path: "run.sh", text: `# ${ONE}\necho hi` }], allow: {}, expected: 0 },
    { name: "a CSS comment", entries: [{ path: "style.css", text: `/* ${ONE} */\nbody {}` }], allow: {}, expected: 0 },
    { name: "an HTML comment", entries: [{ path: "index.html", text: `<!-- ${ONE} -->` }], allow: {}, expected: 0 },
    { name: "HTML text", entries: [{ path: "index.html", text: `<p>${ONE}</p>` }], allow: {}, expected: 1 },
    { name: "an allowed name", entries: [{ path: "src/a.ts", text: `const value = "${ONE}"` }], allow: { allowed: { "src/a.ts": ["the first brand"] } }, expected: 0 },
    { name: "a stale allowlist entry", entries: [{ path: "src/a.ts", text: "const value = 1" }], allow: { allowed: { "src/a.ts": ["the first brand"] } }, expected: 1 },
  ]
  const failures = []
  for (const item of cases) {
    const found = scan(item.entries, item.allow)
    if (found.length !== item.expected) failures.push(`${item.name}: expected ${item.expected} findings, found ${found.length}`)
  }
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
