/**
 * The provider: GitHub's REST and GraphQL API and its activity feed, as the plugin's handlers call them.
 *
 * This directory is the only place a GitHub URL is named. An alias's credential carries its host (github.com, or a
 * GitHub Enterprise host), and every request is built from that host's endpoint set.
 */
import { callGraphql, callRest, describeCall, publicApiOutput, restTarget, type ApiInput, type ApiOutput, type CallDeps, type Fetch } from "./api.ts"
import { endpointsFor, type Endpoints } from "./endpoints.ts"
import { EVENTS_MAX_BYTES, listEvents, probeEvents, type Get, type PageRequest, type ProbeRequest } from "./events.ts"
import { credentialIdentity } from "./identity.ts"
import { issuesSnapshot, type GraphqlCall, type IssuesRequest, type IssuesSnapshot } from "./issues.ts"
import { notificationsSnapshot, type NotificationsRequest, type NotificationsSnapshot } from "./notifications.ts"
import { releasesSnapshot, reposSnapshot, runsSnapshot, workflowsSnapshot, type RepoListRequest, type ReposRequest, type TableSnapshot } from "./tables.ts"
import { allowedRepositories } from "../repositories.ts"
import type { EventsListResult, ProbeResult } from "@we-the-rebel-alliance/plugin-contract/events"

/** One alias's GitHub sign-in, as the account wiring resolves it. */
export interface Credential {
  readonly token: string
  /** The immutable numeric GitHub user id, verified from the current credential's GET /user. */
  readonly id: string
  /** The GitHub login the current GET /user named. Exact bytes and case are kept. */
  readonly login: string
  /** The exact authorization issuer, such as https://github.com or https://github.example.com. */
  readonly issuer?: string | undefined
  /** A non-secret revision of the connection, credential, host, issuer and verified id that produced this sign-in. */
  readonly revision?: string | undefined
  /** A GitHub Enterprise host, such as github.example.com; absent on github.com. */
  readonly host?: string | undefined
  /** The name this account's sign-in has: its MCP server in /mcps, or its own integration in /connect. */
  readonly service?: string | undefined
}

/** Which plugin options shape the provider's requests and its next steps. */
interface ProviderOptions {
  /** Whether device sign-in is offered (a clientId is set), so a token problem can point to it. */
  readonly deviceSignIn: boolean
  /** The GitHub App's URL name, for the link that installs it. */
  readonly appSlug?: string | undefined
  /** The fetch a test passes; the host's global fetch unless set. */
  readonly fetch?: Fetch | undefined
}

/** What one api call answers, and whether it changed GitHub (the handler nudges apps when it did). */
interface ApiAnswer {
  readonly output: ApiOutput
  readonly changed: boolean
}

/** The provider's calls, each with the credential its handler resolved. */
export interface Provider {
  api(input: {
    readonly credential: Credential
    readonly input: ApiInput
    readonly repositories?: readonly string[] | undefined
    readonly follow?: "never" | undefined
    readonly root: string
    readonly signal?: AbortSignal | undefined
  }): Promise<ApiAnswer>
  issues(input: { readonly credential: Credential; readonly request: IssuesRequest; readonly now: number; readonly signal?: AbortSignal | undefined }): Promise<IssuesSnapshot>
  notifications(input: {
    readonly credential: Credential
    readonly request: NotificationsRequest
    readonly web: string
    readonly now: number
    readonly signal?: AbortSignal | undefined
  }): Promise<NotificationsSnapshot>
  releases(input: { readonly credential: Credential; readonly request: RepoListRequest; readonly now: number; readonly signal?: AbortSignal | undefined }): Promise<TableSnapshot>
  runs(input: { readonly credential: Credential; readonly request: RepoListRequest; readonly now: number; readonly signal?: AbortSignal | undefined }): Promise<TableSnapshot>
  workflows(input: { readonly credential: Credential; readonly request: RepoListRequest; readonly now: number; readonly signal?: AbortSignal | undefined }): Promise<TableSnapshot>
  repos(input: { readonly credential: Credential; readonly request: ReposRequest; readonly now: number; readonly signal?: AbortSignal | undefined }): Promise<TableSnapshot>
  page(input: { readonly credential: Credential; readonly request: PageRequest; readonly signal?: AbortSignal | undefined }): Promise<EventsListResult>
  probe(input: { readonly credential: Credential; readonly request: ProbeRequest }): Promise<ProbeResult>
}

const serviceOf = (credential: Credential): string => credential.service ?? (credential.host === undefined ? "github" : "GitHub")

/** The provider for the plugin's options. A test passes its own fetch, so no network is needed. */
export function createProvider(options: ProviderOptions): Provider {
  const send: Fetch = options.fetch ?? ((url, init) => fetch(url, init))

  const depsFor = (
    credential: Credential,
    input: {
      signal?: AbortSignal | undefined
      root: string
      maxReadBytes?: number
      maxInlineBytes?: number
      repositories?: ReadonlySet<string> | undefined
      follow?: "never" | undefined
      now?: () => number
    },
  ): CallDeps => {
    // Every provider route requires the current verified identity; a login or label alone is never accepted.
    credentialIdentity(credential)
    return {
      token: credential.token,
      endpoints: endpointsFor(credential.host),
      service: serviceOf(credential),
      deviceSignIn: options.deviceSignIn,
      ...(options.appSlug === undefined ? {} : { appSlug: options.appSlug }),
      fetch: send,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      root: input.root,
      ...(credential.host === undefined ? {} : { enterprise: true }),
      ...(input.repositories === undefined ? {} : { repositories: input.repositories }),
      ...(input.follow === undefined ? {} : { follow: input.follow }),
      ...(input.maxReadBytes === undefined ? {} : { maxReadBytes: input.maxReadBytes }),
      ...(input.maxInlineBytes === undefined ? {} : { maxInlineBytes: input.maxInlineBytes }),
      ...(input.now === undefined ? {} : { now: input.now }),
    }
  }

  const get = (credential: Credential, input: { signal?: AbortSignal | undefined; now?: () => number }): Get => {
    const endpoints = endpointsFor(credential.host)
    return async (path, query, maxBytes) => {
      const deps = depsFor(credential, {
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(input.now === undefined ? {} : { now: input.now }),
        root: "/",
        maxReadBytes: maxBytes ?? EVENTS_MAX_BYTES,
        maxInlineBytes: maxBytes ?? EVENTS_MAX_BYTES,
      })
      return callRest({ method: "GET", path, query }, restTarget({ method: "GET", path, query }, endpoints), deps)
    }
  }

  const tableRead = (credential: Credential, signal?: AbortSignal): Get => {
    const deps = depsFor(credential, {
      ...(signal === undefined ? {} : { signal }),
      root: "/",
      maxInlineBytes: 900_000,
    })
    return (path, query, maxBytes) =>
      callRest({ method: "GET", path, query }, restTarget({ method: "GET", path, query }, deps.endpoints), {
        ...deps,
        ...(maxBytes === undefined ? {} : { maxReadBytes: maxBytes, maxInlineBytes: maxBytes }),
      })
  }

  return {
    async api(input) {
      const endpoints: Endpoints = endpointsFor(input.credential.host)
      const scopeInput = input.input.scope === undefined ? {} : { scope: { repositories: input.input.scope.repositories } }
      const repositories = allowedRepositories(input.repositories, scopeInput)
      const deps = depsFor(input.credential, {
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        root: input.root,
        ...(repositories === undefined ? {} : { repositories }),
        ...(input.follow === undefined ? {} : { follow: input.follow }),
      })
      const described = describeCall(input.input, endpoints)
      const output = "graphql" in input.input ? await callGraphql(input.input, deps) : await callRest(input.input, restTarget(input.input, endpoints), deps)
      return { output: publicApiOutput(output), changed: described.kind === "write" }
    },

    async issues(input) {
      const deps = depsFor(input.credential, {
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        root: "/",
        // The selected fields of 100 issues and pull requests stay well under this; a bigger answer is refused, not cut.
        maxInlineBytes: 900_000,
      })
      const call: GraphqlCall = (query, variables) => callGraphql({ graphql: { query, variables } }, deps)
      return issuesSnapshot(call, input.request, input.now)
    },

    async notifications(input) {
      const deps = depsFor(input.credential, {
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        root: "/",
        maxInlineBytes: 900_000,
      })
      const read: Get = (path, query, maxBytes) =>
        callRest({ method: "GET", path, query }, restTarget({ method: "GET", path, query }, deps.endpoints), {
          ...deps,
          ...(maxBytes === undefined ? {} : { maxReadBytes: maxBytes, maxInlineBytes: maxBytes }),
        })
      return notificationsSnapshot(read, input.request, input.web, input.now, deps.service, deps.endpoints.api)
    },

    async releases(input) {
      return releasesSnapshot(tableRead(input.credential, input.signal), input.request, input.now, serviceOf(input.credential))
    },

    async runs(input) {
      return runsSnapshot(tableRead(input.credential, input.signal), input.request, input.now, serviceOf(input.credential))
    },

    async workflows(input) {
      return workflowsSnapshot(tableRead(input.credential, input.signal), input.request, input.now, serviceOf(input.credential))
    },

    async repos(input) {
      return reposSnapshot(tableRead(input.credential, input.signal), input.request, input.now, serviceOf(input.credential))
    },

    async page(input) {
      const identity = credentialIdentity(input.credential)
      const getRead = get(input.credential, { ...(input.signal === undefined ? {} : { signal: input.signal }), now: () => input.request.now })
      return listEvents(getRead, {
        ...input.request,
        login: identity.login,
        userId: identity.id,
        host: input.credential.host,
        issuer: identity.issuer,
        accountRevision: input.request.accountRevision ?? identity.revision,
      })
    },

    async probe(input) {
      const identity = credentialIdentity(input.credential)
      const deps = depsFor(input.credential, { root: "/" })
      const probeGet: Get = async (path, query) => callRest({ method: "GET", path, query }, restTarget({ method: "GET", path, query }, deps.endpoints), deps)
      return probeEvents(probeGet, {
        ...input.request,
        userId: identity.id,
        host: input.credential.host,
        issuer: identity.issuer,
      })
    },
  }
}
