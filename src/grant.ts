/**
 * The host's published action key, as plugin-contract's grant verifier reads it.
 *
 * A host signs one `plugin-contract-act+jwt` for one action, one commit method and one plan id. It publishes the
 * public half in the engine under `metal.action-key`, or its newer `opencode.action-key`, and this module hands the
 * verifier that key and a durable single-use `jti` ledger over OpenCode's own storage. A host that publishes no usable
 * key, or whose storage cannot be read, gets no verifier: the plugin still starts, and a commit without a permission
 * ask stays refused. The verifier never trusts a grant the host did not sign.
 */
import { createPublicKey, type KeyObject } from "node:crypto"
import type { GrantKeys, GrantStore } from "@we-the-rebel-alliance/plugin-contract/grant"
import type { GrantWiring } from "@we-the-rebel-alliance/plugin-contract/register"

/** The storage prefix for one grant's receipt. */
export const GRANT_RECEIPT_PREFIX = "grant:jti:"

/** The host's published action-key accessors, metal's name first. */
export const ACTION_KEY_SYMBOLS: readonly symbol[] = Object.freeze([Symbol.for("metal.action-key"), Symbol.for("opencode.action-key")])

const KID = /^[A-Za-z0-9._:-]{1,64}$/
const PRIVATE_PEM = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** The part of the plugin context the grant wiring needs. */
export interface GrantContext {
  readonly storage?:
    | {
        get(key: string): Promise<unknown>
        set(key: string, value: unknown): Promise<void>
      }
    | undefined
}

/** The public key as a host publishes it: an Ed25519 JWK, a PEM public key, or a public KeyObject. */
function publicKeyOf(value: unknown): KeyObject | undefined {
  if (typeof value === "object" && value !== null) {
    const held = value as Record<string, unknown>
    if (held["type"] === "public" && held["asymmetricKeyType"] === "ed25519" && typeof held["export"] === "function") return value as KeyObject
    if (held["kty"] === "OKP" && held["crv"] === "Ed25519" && typeof held["x"] === "string" && held["x"] !== "" && held["d"] === undefined) {
      try {
        const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: held["x"] }, format: "jwk" })
        return key.type === "public" && key.asymmetricKeyType === "ed25519" ? key : undefined
      } catch {
        return undefined
      }
    }
  }
  if (typeof value === "string" && !PRIVATE_PEM.test(value)) {
    try {
      const key = createPublicKey(value)
      return key.type === "public" && key.asymmetricKeyType === "ed25519" ? key : undefined
    } catch {
      return undefined
    }
  }
  return undefined
}

/** The published entry as the verifier's keys, or undefined when it is not a usable public key. */
function keysOf(value: unknown): GrantKeys | undefined {
  if (!plain(value) || typeof value["kid"] !== "string" || !KID.test(value["kid"])) return undefined
  const key = publicKeyOf(value["jwk"] ?? value["publicKey"] ?? (typeof value["x"] === "string" ? value : undefined))
  if (key === undefined) return undefined
  const revoked = Array.isArray(value["revoked"]) && value["revoked"].every((id) => typeof id === "string") ? [...value["revoked"]] : undefined
  return { keys: { [value["kid"]]: key }, ...(revoked === undefined ? {} : { revoked }) }
}

/** The accessor published under the host's symbols: one value, or none when the two names disagree. */
function readAccessor(holder: unknown): unknown {
  const values: unknown[] = []
  for (const symbol of ACTION_KEY_SYMBOLS) {
    try {
      const value = (holder as Record<symbol, unknown> | undefined)?.[symbol]
      if (value !== null && (typeof value === "object" || typeof value === "function")) values.push(value)
    } catch {
      // A getter that throws is absent, not a reason to fail the plugin.
    }
  }
  // A host publishes one value under both names. Two different values are code that is not the host, so neither is
  // trusted with the key that verifies grants.
  if (values.length > 1 && values.some((value) => value !== values[0])) return undefined
  const value = values[0]
  if (typeof value === "function") {
    try {
      return value()
    } catch {
      return undefined
    }
  }
  return value
}

/** The host's published key, read when the plugin registers, or undefined when there is none. */
export function hostGrantKeys(scope: unknown = globalThis): GrantKeys | undefined {
  return keysOf(readAccessor(scope))
}

/** The durable single-use ledger over OpenCode's storage. A failing store refuses, never allows. */
export function grantStore(ctx: GrantContext): GrantStore {
  const inFlight = new Set<string>()
  return {
    async consume(claims) {
      const key = `${GRANT_RECEIPT_PREFIX}${claims.jti}`
      if (inFlight.has(key)) return false
      inFlight.add(key)
      try {
        if ((await ctx.storage!.get(key)) !== undefined) return false
        await ctx.storage!.set(key, { exp: claims.exp, act: claims.act })
        return true
      } finally {
        inFlight.delete(key)
      }
    },
  }
}

/** The grant wiring `register` takes, or undefined when the host publishes no key or has no storage. */
export function grantWiring(ctx: GrantContext, audience: string, scope: unknown = globalThis): GrantWiring | undefined {
  const keys = hostGrantKeys(scope)
  if (keys === undefined) return undefined
  if (typeof ctx.storage?.get !== "function" || typeof ctx.storage?.set !== "function") return undefined
  return { keys, audience, store: grantStore(ctx) }
}
