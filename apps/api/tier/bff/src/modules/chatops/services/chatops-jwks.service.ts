import { Effect } from 'effect'

import type { Jwks } from '../../workload-identity/jwt'
import type { ChatopsJwksFetcher } from '../chatops.port'

/**
 * The JWKS fetch behind Teams verification, cached per URL.
 *
 * ── WHY A CACHE WITH A TTL ───────────────────────────────────────────────────
 * Provider signing keys rotate; a cache that never expires would refuse every
 * token after the first rotation, and no cache at all would turn every chat
 * message into an outbound fetch to the IdP. Ten minutes is the usual JWKS
 * `Cache-Control` neighbourhood and bounds both failure shapes. A fetch failure
 * is an ordinary Effect failure — verification then refuses, fail-closed.
 */

export type ChatopsJwksFetch = (
    url: string,
    init: { readonly signal: AbortSignal }
) => Promise<{ readonly ok: boolean; readonly json: () => Promise<unknown> }>

export type ChatopsJwksOptions = {
    readonly fetchImpl?: ChatopsJwksFetch
    readonly ttlMs?: number
    readonly timeoutMs?: number
    readonly now?: () => number
}

const DEFAULT_TTL_MS = 10 * 60 * 1000
const DEFAULT_TIMEOUT_MS = 5_000

class ChatopsJwksServiceImpl implements ChatopsJwksFetcher {
    private readonly cache = new Map<
        string,
        { readonly jwks: Jwks; readonly expiresAt: number }
    >()
    private readonly fetchImpl: ChatopsJwksFetch
    private readonly ttlMs: number
    private readonly timeoutMs: number
    private readonly now: () => number

    constructor(options: ChatopsJwksOptions = {}) {
        this.fetchImpl =
            options.fetchImpl ??
            ((url, init) => fetch(url, init))
        this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        this.now = options.now ?? Date.now
    }

    fetchJwks(url: string): ReturnType<ChatopsJwksFetcher['fetchJwks']> {
        return Effect.gen({ self: this }, function* () {
            const cached = this.cache.get(url)
            if (cached !== undefined && cached.expiresAt > this.now()) {
                return cached.jwks
            }
            const response = yield* Effect.promise(async () => {
                const result = await this.fetchImpl(url, {
                    signal: AbortSignal.timeout(this.timeoutMs),
                })
                if (!result.ok) {
                    throw new Error(`JWKS fetch for ${url} answered non-2xx`)
                }
                return await result.json()
            })
            if (
                typeof response !== 'object' ||
                response === null ||
                !Array.isArray((response as { keys?: unknown }).keys)
            ) {
                return yield* Effect.die(
                    new Error(`JWKS document at ${url} has no keys`)
                )
            }
            this.cache.set(url, {
                jwks: response as Jwks,
                expiresAt: this.now() + this.ttlMs,
            })
            return response as Jwks
        })
    }
}

export class ChatopsJwksService {
    static readonly live = ChatopsJwksServiceImpl
}
