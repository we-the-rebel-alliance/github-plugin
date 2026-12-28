import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import { test } from "node:test"
import { DEFAULT_TOOLSETS, TOOLSETS, accountServerName, hostOf, loadOptions } from "../../src/accounts.ts"

test("the defaults are the narrow set the manifest states", () => {
  const options = loadOptions(undefined)
  assert.equal(options.access, "all")
  assert.equal(options.mode, "oauth")
  assert.equal(options.host, undefined)
  assert.equal(options.connectorTokenEndpoint, undefined)
  assert.deepEqual(options.accounts, {})
  assert.equal(options.allowUntestedHost, false)
  assert.equal(options.lockdown, false)
  assert.deepEqual(options.toolsets, DEFAULT_TOOLSETS)
  assert.deepEqual(options.scopes, ["repo", "read:org"])
  assert.equal(options.repositories, undefined)
  assert.equal(options.clientId, undefined)
  assert.equal(options.appSlug, undefined)
})

test("an option the person sets wins over its default", () => {
  const options = loadOptions({
    access: "ask-changes",
    mode: "broker",
    host: "git.example.com",
    connectorTokenEndpoint: "http://127.0.0.1:8787/connector-token",
    accounts: { work: { mode: "oauth" }, enterprise: { host: "github.example.com" } },
    allowUntestedHost: true,
    lockdown: true,
    toolsets: ["context", "repos"],
    repositories: ["example/work"],
    clientId: "Iv1.0123456789abcdef",
    appSlug: "our-github-app",
    scopes: ["repo"],
  })
  assert.equal(options.access, "ask-changes")
  assert.equal(options.mode, "broker")
  assert.equal(options.host, "git.example.com")
  assert.equal(options.connectorTokenEndpoint, "http://127.0.0.1:8787/connector-token")
  assert.deepEqual(options.accounts, { work: { mode: "oauth" }, enterprise: { host: "github.example.com" } })
  assert.equal(options.allowUntestedHost, true)
  assert.equal(options.lockdown, true)
  assert.deepEqual(options.toolsets, ["context", "repos"])
  assert.deepEqual(options.repositories, ["example/work"])
  assert.equal(options.clientId, "Iv1.0123456789abcdef")
  assert.equal(options.appSlug, "our-github-app")
  assert.deepEqual(options.scopes, ["repo"])
})

test("a repeated toolset or scope is kept once, in its order", () => {
  const options = loadOptions({ toolsets: ["repos", "issues", "repos"], scopes: ["repo", "repo", "read:org"] })
  assert.deepEqual(options.toolsets, ["repos", "issues"])
  assert.deepEqual(options.scopes, ["repo", "read:org"])
  assert.equal(options.repositories, undefined)
})

test("an unknown option is OPTIONS_INVALID, never ignored", () => {
  assert.throws(() => loadOptions({ unknown: true }), /OPTIONS_INVALID: "unknown" is not an option/)
})

test("a wrong access level, toolset or profile is OPTIONS_INVALID", () => {
  assert.throws(() => loadOptions({ access: "everything" }), /access must be one of/)
  assert.throws(() => loadOptions({ toolsets: [] }), /toolsets must be a non-empty list/)
  assert.throws(() => loadOptions({ toolsets: ["not-a-toolset"] }), /is not a GitHub toolset/)
  assert.throws(() => loadOptions({ scopes: ["Repo"] }), /each scope must be a GitHub OAuth scope/)
  assert.throws(() => loadOptions({ accounts: { work: { region: "eu" } } }), /accounts.work.region is not a profile field/)
  assert.throws(() => loadOptions({ accounts: { work: { host: 3 } } }), /accounts.work.host must be a host name/)
})

test("github.com is the default host, and ghe.com is not supported yet", () => {
  assert.throws(() => loadOptions({ accounts: { work: { host: "github.com" } } }), /github.com by default/)
  assert.throws(() => loadOptions({ accounts: { work: { host: "acme.ghe.com" } } }), /GHE.com data residency/)
})

test("an alias's server name is the contract's derivation", () => {
  assert.equal(accountServerName("default"), "github")
  assert.equal(accountServerName("work"), "github-work")
  const options = loadOptions({ accounts: { work: {}, enterprise: { host: "github.example.com" } } })
  assert.equal(hostOf(options, "work"), undefined)
  assert.equal(hostOf(options, "enterprise"), "github.example.com")
  assert.equal(hostOf(options, "missing"), undefined)
})

test("the manifest's toolset list is the one the option accepts", () => {
  for (const toolset of TOOLSETS) assert.doesNotThrow(() => loadOptions({ toolsets: [toolset] }))
})

test("per-alias access and toolsets overrides are parsed and validated independently", () => {
  const options = loadOptions({
    access: "all",
    toolsets: ["context", "repos"],
    accounts: {
      work: { access: "read-only", toolsets: ["issues"] },
      personal: {},
    },
  })
  assert.deepEqual(options.accounts["work"], { access: "read-only", toolsets: ["issues"] })
  assert.deepEqual(options.accounts["personal"], {})
  assert.throws(() => loadOptions({ accounts: { work: { access: "invalid" } } }), /accounts\.work\.access must be one of/)
  assert.throws(() => loadOptions({ accounts: { work: { toolsets: [] } } }), /accounts\.work\.toolsets must be a non-empty list/)
})

test("the connection screen describes the default device sign-in scopes", () => {
  const file = new URL("../../presentation.v1.json", import.meta.url)
  const { connection } = JSON.parse(readFileSync(file, "utf8"))
  const scopes = [...loadOptions(undefined).scopes]
  assert.deepEqual(Object.keys(connection.scopeDescriptions).sort(), scopes.sort())
})

test("repositories are normalized sorted unique owner/repo values, per alias or global", () => {
  const options = loadOptions({
    repositories: ["example/work", "example/other", "example/work"],
    accounts: { restricted: { repositories: ["example/only"] } },
  })
  assert.deepEqual(options.repositories, ["example/other", "example/work"])
  assert.deepEqual(options.accounts["restricted"]?.repositories, ["example/only"])
  for (const value of [[], ["example"], ["../work"], ["example/.."], [7], "example/work"]) {
    assert.throws(() => loadOptions({ repositories: value }), /OPTIONS_INVALID:/, JSON.stringify(value))
    assert.throws(() => loadOptions({ accounts: { work: { repositories: value } } }), /OPTIONS_INVALID:/, JSON.stringify(value))
  }
})

test("options.oauth accepts HTTPS redirectUri with optional clientId and rejects secrets, ports and non-HTTPS", () => {
  const withCimd = loadOptions({
    oauth: {
      clientId: "https://app.example.com/oauth/client.json",
      redirectUri: "https://app.example.com/connected",
    },
  })
  assert.deepEqual(withCimd.oauth, {
    clientId: "https://app.example.com/oauth/client.json",
    redirectUri: "https://app.example.com/connected",
  })
  const dcr = loadOptions({
    oauth: { redirectUri: "https://app.example.com/connected" },
  })
  assert.deepEqual(dcr.oauth, { redirectUri: "https://app.example.com/connected" })
  assert.equal(loadOptions({}).oauth, undefined)

  for (const oauth of [
    { redirectUri: "https://app.example.com/connected", clientSecret: "secret" },
    { redirectUri: "https://app.example.com/connected", client_secret: "" },
    { redirectUri: "https://app.example.com/connected", callbackPort: 4000 },
    { redirectUri: "https://app.example.com/connected", callback_port: 4000 },
    { redirectUri: "https://app.example.com/connected", port: 4000 },
    { redirectUri: "http://app.example.com/connected" },
    { redirectUri: "https://app.example.com:8443/connected" },
    { redirectUri: "https://app.example.com/connected?next=1" },
    { clientId: "https://app.example.com/oauth/client.json" },
    "https://app.example.com/connected",
  ]) {
    assert.throws(() => loadOptions({ oauth }), /OPTIONS_INVALID:/, JSON.stringify(oauth))
  }
})

test("mode, host and connectorTokenEndpoint validate strictly at top level", () => {
  assert.throws(() => loadOptions({ mode: "pat" }), /mode must be one of/)
  assert.throws(() => loadOptions({ accounts: { work: { mode: "pat" } } }), /accounts\.work\.mode must be one of/)
  assert.throws(() => loadOptions({ host: "github.com" }), /github\.com by default/)
  assert.throws(() => loadOptions({ host: "acme.ghe.com" }), /GHE\.com data residency/)
  assert.throws(() => loadOptions({ connectorTokenEndpoint: "ftp://example.com/token" }), /https:/)
  assert.throws(() => loadOptions({ connectorTokenEndpoint: "http://broker.example.com/token" }), /https: for non-loopback hosts/)
  assert.doesNotThrow(() => loadOptions({ connectorTokenEndpoint: "https://broker.example.com/token" }))
  assert.doesNotThrow(() => loadOptions({ connectorTokenEndpoint: "http://127.0.0.1:8787/token" }))
  assert.doesNotThrow(() => loadOptions({ connectorTokenEndpoint: "http://localhost:8787/token" }))
  assert.doesNotThrow(() => loadOptions({ connectorTokenEndpoint: "http://[::1]:8787/token" }))
  const withEmbeddedCredentials = `https://${"user"}:${"pass"}@example.com/token`
  assert.throws(() => loadOptions({ connectorTokenEndpoint: withEmbeddedCredentials }), /embedded credentials/)
  assert.throws(() => loadOptions({ connectorTokenEndpoint: "https://example.com/token#frag" }), /fragment/)
  assert.throws(() => loadOptions({ connectorTokenEndpoint: 42 }), /must be a string/)
  const withTopHost = loadOptions({ host: "git.example.com", accounts: { work: {}, other: { host: "other.example.com" } } })
  assert.equal(hostOf(withTopHost, "work"), "git.example.com")
  assert.equal(hostOf(withTopHost, "other"), "other.example.com")
})
