// The lockfile is what `npm ci` installs, so a cross-spawn below 7.1.2 ships GHSA-ghv9-86vm-4v8m: on Windows, spawning
// a batch file can inject commands (CVE-2026-137199). `package.json` overrides the 7.0.6 that `@opencode/util` pins
// exactly, and this test holds the lockfile to the fixed release.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const root = new URL("../..", import.meta.url)
const FIXED: readonly [number, number, number] = [7, 1, 2]

interface Lockfile {
  readonly packages?: Record<string, { readonly version?: string } | undefined>
}

/** A version as its three numbers, so 7.10.0 sorts after 7.9.9. */
function triple(version: string): readonly [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (match === null) throw new Error(`${version} is not a version`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

test("the lockfile resolves cross-spawn 7.1.2 or later", () => {
  const lock = JSON.parse(readFileSync(new URL("package-lock.json", root), "utf8")) as Lockfile
  const entries = Object.entries(lock.packages ?? {}).filter(
    ([path]) => path === "node_modules/cross-spawn" || path.endsWith("/node_modules/cross-spawn"),
  )
  assert.ok(entries.length > 0, "the lockfile has no cross-spawn")
  for (const [path, entry] of entries) {
    const version = entry?.version
    assert.ok(version !== undefined, `${path} has no version`)
    const [major, minor, patch] = triple(version)
    const fixed =
      major > FIXED[0] ||
      (major === FIXED[0] && (minor > FIXED[1] || (minor === FIXED[1] && patch >= FIXED[2])))
    assert.ok(fixed, `${path} resolves ${version}, below 7.1.2`)
  }
})
