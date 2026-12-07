import { createORPCClient } from '@orpc/client'
import { createEffectClient, type EffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { Context, Effect } from 'effect'

import { bffContract } from '@deployer/bff-contracts'
import { makeServiceFetch } from '@deployer/service-client'

import {
    CredentialStore,
    normaliseOrigin,
    type StoredCredential,
} from './credential-store'

import type { CliError } from '../runtime/errors'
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
     * `false` for the public procedures (`mesh.describe`, `platform.health`,
     * `system.info`) a caller needs before it has a session.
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

            const link = new OpenAPILink(bffContract, {
                origin: apiUrl,
                fetch: makeServiceFetch({
                    service: 'bff',
                    origin: apiUrl,
                    headers: () => headers,
                    timeoutMs:
                        options.timeoutMs ??
                        this.options.timeoutMs ??
                        DEFAULT_TIMEOUT_MS,
                    // A POST that creates a release is not replayed; the
                    // transport already applies that rule by method.
                }),
            })

            const client = createEffectClient(
                createORPCClient<ContractRouterClient<typeof bffContract>>(link)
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

function authHeaders(
    credential: StoredCredential | null
): Record<string, string> {
    if (credential === null) return {}
    return {
        authorization: `Bearer ${credential.token}`,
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
