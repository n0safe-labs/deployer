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
            const timeoutMs =
                options.timeoutMs ??
                this.options.timeoutMs ??
                DEFAULT_TIMEOUT_MS

            const client = effectClient(apiUrl, headers, timeoutMs)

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
 * The one contract'd Effect transport for public and authenticated commands.
 *
 * Headers are merged on a `Headers` instance so the link's accept/content-type
 * survive, and redirects are refused so a credential can never follow a
 * cross-origin redirect.
 */
function effectClient(
    apiUrl: string,
    auth: Readonly<Record<string, string>>,
    timeoutMs: number
): BffEffectClient {
    const serviceFetch = makeServiceFetch({
        service: 'bff',
        origin: apiUrl,
        headers: () => ({}),
        timeoutMs,
    })
    const link = new OpenAPILink(bffContract, {
        origin: apiUrl,
        headers: (_callOptions, path) => ({
            accept:
                path.at(-1)?.endsWith('Stream') === true
                    ? 'text/event-stream'
                    : 'application/json',
        }),
        fetch: (input, init) => {
            const merged = new Headers(init?.headers)
            for (const [key, value] of Object.entries(auth)) {
                merged.set(key, value)
            }
            return serviceFetch(input, {
                ...init,
                headers: Object.fromEntries(merged.entries()),
                redirect: 'error',
            })
        },
    })
    return createEffectClient(
        createORPCClient<ContractRouterClient<typeof bffContract>>(link)
    )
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
