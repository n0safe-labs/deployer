import { createORPCClient } from '@orpc/client'
import { createEffectClient, type EffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { bffContract } from '@deployer/bff-contracts'
import { DeployerClient } from '@deployer/sdk'
import { makeServiceFetch } from '@deployer/service-client'

import {
    CredentialStore,
    normaliseOrigin,
    type StoredCredential,
} from './credential-store'

import type { CliError } from '../runtime/output-errors/errors'
import type { ContractRouterClient } from '@orpc/contract'

export type BffEffectClient = EffectClient<
    ContractRouterClient<typeof bffContract>
>

export type BffConnection = {
    readonly apiUrl: string
    readonly profile: string | null
    readonly credential: StoredCredential | null
    readonly client: BffEffectClient
}

export type BffConnectOptions = {
    readonly apiUrl?: string
    readonly profile?: string
    /**
     * `false` for the public procedures (`mesh.describe`, `health.status`,
     * `system.info`) a caller needs before it has a session.
     * `platform.health` now needs a credential: it is the authenticated roll-up.
     */
    readonly requireCredential?: boolean
    readonly timeoutMs?: number
}

export type BffClientShape = {
    readonly connect: (
        options?: BffConnectOptions
    ) => Effect.Effect<BffConnection, CliError, CredentialStore>
}

export type BffClientOptions = {
    /** Deadline for one BFF call. @default 30_000 */
    readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 30_000

class BffClientImpl implements BffClientShape {
    constructor(private readonly options: BffClientOptions = {}) {}

    connect(
        options: BffConnectOptions = {}
    ): ReturnType<BffClientShape['connect']> {
        return Effect.gen({ self: this }, function* () {
            const store = yield* CredentialStore
            const resolved = yield* store.resolve({
                ...(options.apiUrl === undefined
                    ? {}
                    : { apiUrl: options.apiUrl }),
                ...(options.profile === undefined
                    ? {}
                    : { profile: options.profile }),
                requireCredential: options.requireCredential !== false,
            })
            const apiUrl = normaliseOrigin(resolved.apiUrl)
            const credential = resolved.credential
            const headers = authHeaders(credential)
            const timeoutMs =
                options.timeoutMs ??
                this.options.timeoutMs ??
                DEFAULT_TIMEOUT_MS

            const client =
                credential === null
                    ? publicEffectClient(apiUrl, headers, timeoutMs)
                    : sdkEffectClient(
                          new DeployerClient({
                              baseUrl: apiUrl,
                              token: credential.token,
                              // The SDK owns the deadline and the abort signal.
                              // The wrapper also injects the credential: a
                              // second resolved SDK copy must never turn an
                              // authenticated command into an anonymous one.
                              fetch: async (
                                  input: string | URL | Request,
                                  init: RequestInit = {}
                              ) => {
                                  const current = new Headers(init.headers)
                                  const request = input as unknown as
                                      Request | string
                                  if (request instanceof Request) {
                                      request.headers.forEach((value, key) => {
                                          if (!current.has(key)) {
                                              current.set(key, value)
                                          }
                                      })
                                  }
                                  return fetch(input, {
                                      ...init,
                                      headers: mergeAuthHeaders(
                                          current,
                                          headers
                                      ),
                                      redirect: 'error',
                                  })
                              },
                              timeoutMs,
                          })
                      )

            return {
                apiUrl,
                profile: resolved.profile,
                credential,
                client,
            }
        }).pipe(Effect.withSpan('cli.bff.connect'))
    }
}

/**
 * Keep the SDK's request headers (accept, content-type) and add the two auth
 * spellings this CLI authenticated with. `Headers` is used so a `Headers`
 * input and a plain object are both handled.
 */
function mergeAuthHeaders(
    current: HeadersInit | undefined,
    auth: Readonly<Record<string, string>>
): Headers {
    const headers = new Headers(current)
    for (const key of ['authorization', 'x-api-key'] as const) {
        const value = auth[key]
        if (value !== undefined) headers.set(key, value)
    }
    return headers
}

/**
 * Unauthenticated reads (`mesh.describe`) still need the contract'd transport,
 * but there is no token to give the SDK. The public branches stay on the same
 * oRPC link the SDK wraps. `platform.health` needs a credential now; anonymous
 * callers use the public `health.status` instead.
 */
function publicEffectClient(
    apiUrl: string,
    headers: Record<string, string>,
    timeoutMs: number
): BffEffectClient {
    const link = new OpenAPILink(bffContract, {
        origin: apiUrl,
        fetch: makeServiceFetch({
            service: 'bff',
            origin: apiUrl,
            headers: () => headers,
            timeoutMs,
        }),
    })
    return createEffectClient(
        createORPCClient<ContractRouterClient<typeof bffContract>>(link)
    )
}

/**
 * The SDK is the one transport implementation. Commands are Effect programs, so
 * this adapter turns each promise-returning procedure into an Effect without
 * copying the contract tree or re-deriving an endpoint list.
 */
function sdkEffectClient(sdk: DeployerClient): BffEffectClient {
    return effectify(sdk) as BffEffectClient
}

function effectify(node: object): object {
    /**
     * An oRPC namespace is a callable proxy AND a property bag
     * (`client.projects.list`). Wrapping it as a plain function would lose
     * `.list`, so a callable keeps its own `get` trap.
     */
    if (typeof node === 'function') {
        const invoke = (...args: unknown[]) =>
            fromAbortable(
                () =>
                    Promise.resolve(node.apply(node, args) as Promise<unknown>),
                (error) => error
            )
        return new Proxy(invoke, {
            get(_target, property) {
                const value = Reflect.get(node, property) as unknown
                return typeof value === 'object' && value !== null
                    ? effectify(value)
                    : typeof value === 'function'
                      ? effectify(value)
                      : value
            },
        })
    }

    return new Proxy(node, {
        get(target, property, receiver) {
            const value = Reflect.get(target, property, receiver) as unknown
            if (typeof value === 'function') return effectify(value)
            if (typeof value === 'object' && value !== null) {
                return effectify(value)
            }
            return value
        },
    })
}

function authHeaders(
    credential: StoredCredential | null
): Record<string, string> {
    if (credential === null) return {}
    return {
        authorization: `Bearer ${credential.token}`,
        // Better Auth's api-key plugin reads `x-api-key`; a `dk_` token also
        // verifies as a bearer, so both spellings are safe to send.
        ...(credential.token.startsWith('dk_')
            ? { 'x-api-key': credential.token }
            : {}),
        accept: 'application/json',
    }
}

/**
 * The typed BFF client every client command shares.
 *
 * It is a `Context.Service` like every other domain service: a command yields
 * it, calls `connect()`, and then uses the procedure names the contract
 * declares. There is no private CLI endpoint and no raw path string.
 */
export class BffClient extends Context.Service<BffClient, BffClientShape>()(
    'cli/BffClient'
) {
    static readonly live = BffClientImpl
}
