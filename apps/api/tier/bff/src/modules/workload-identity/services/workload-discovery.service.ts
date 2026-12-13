import { Effect } from 'effect'

import type { Jwks } from '../jwt'

import type { WorkloadDiscovery } from '../workload-identity.port'

/**
 * OIDC discovery with per-issuer caching.
 *
 * ── WHY THE ISSUER IN THE DOCUMENT MUST MATCH THE ASKED ISSUER ───────────────
 * Discovery is how an untrusted token names its own verifier. Fetching
 * `<iss>/.well-known/openid-configuration` and trusting whatever `jwks_uri` it
 * returns would let any issuer point the platform at an attacker's keys —
 * but the registration row already pins the issuer a workload may use, and the
 * document's `issuer` must equal it exactly before its JWKS is fetched. The
 * fetched keys then only ever verify tokens whose `iss` equals that row.
 *
 * Both documents cache for the TTL (default 10 min): keys rotate slower than
 * tokens expire, and an uncached discovery per exchange would make the IdP a
 * latency and availability dependency of every CI run.
 */

export type WorkloadDiscoveryFetch = (
    url: string,
    init: { readonly signal: AbortSignal }
) => Promise<{ readonly ok: boolean; readonly json: () => Promise<unknown> }>

export type WorkloadDiscoveryOptions = {
    readonly fetchImpl?: WorkloadDiscoveryFetch
    readonly ttlMs?: number
    readonly timeoutMs?: number
    readonly now?: () => number
}

const DEFAULT_TTL_MS = 10 * 60 * 1000
const DEFAULT_TIMEOUT_MS = 5_000

class WorkloadDiscoveryServiceImpl implements WorkloadDiscovery {
    private readonly issuers = new Map<
        string,
        { readonly jwksUri: string; readonly expiresAt: number }
    >()
    private readonly jwksCache = new Map<
        string,
        { readonly jwks: Jwks; readonly expiresAt: number }
    >()
    private readonly fetchImpl: WorkloadDiscoveryFetch
    private readonly ttlMs: number
    private readonly timeoutMs: number
    private readonly now: () => number

    constructor(options: WorkloadDiscoveryOptions = {}) {
        this.fetchImpl =
            options.fetchImpl ??
            ((url, init) => fetch(url, init) as Promise<never>)
        this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        this.now = options.now ?? Date.now
    }

    discover(issuer: string): ReturnType<WorkloadDiscovery['discover']> {
        return Effect.gen({ self: this }, function* () {
            const base = issuer.replace(/\/+$/, '')
            let jwksUri = this.issuers.get(base)?.jwksUri
            const issuerEntry = this.issuers.get(base)
            if (
                jwksUri === undefined ||
                issuerEntry === undefined ||
                issuerEntry.expiresAt <= this.now()
            ) {
                const document = yield* Effect.promise(async () => {
                    const response = await this.fetchImpl(
                        `${base}/.well-known/openid-configuration`,
                        { signal: AbortSignal.timeout(this.timeoutMs) }
                    )
                    if (!response.ok) {
                        throw new Error(
                            `discovery for ${base} answered non-2xx`
                        )
                    }
                    return (await response.json()) as {
                        issuer?: unknown
                        jwks_uri?: unknown
                    }
                })
                if (document.issuer !== base) {
                    return yield* Effect.die(
                        new Error(
                            `discovery issuer ${String(document.issuer)} does not match ${base}`
                        )
                    )
                }
                if (typeof document.jwks_uri !== 'string') {
                    return yield* Effect.die(
                        new Error(`discovery for ${base} has no jwks_uri`)
                    )
                }
                jwksUri = document.jwks_uri
                this.issuers.set(base, {
                    jwksUri,
                    expiresAt: this.now() + this.ttlMs,
                })
            }

            const cached = this.jwksCache.get(jwksUri)
            if (cached !== undefined && cached.expiresAt > this.now()) {
                return { issuer: base, jwks: cached.jwks }
            }
            const jwks = yield* Effect.promise(async () => {
                const response = await this.fetchImpl(jwksUri, {
                    signal: AbortSignal.timeout(this.timeoutMs),
                })
                if (!response.ok) {
                    throw new Error(`JWKS fetch answered non-2xx`)
                }
                return (await response.json()) as Jwks
            })
            if (!Array.isArray(jwks.keys)) {
                return yield* Effect.die(new Error('JWKS document has no keys'))
            }
            this.jwksCache.set(jwksUri, {
                jwks,
                expiresAt: this.now() + this.ttlMs,
            })
            return { issuer: base, jwks }
        })
    }
}

export class WorkloadDiscoveryService {
    static readonly live = WorkloadDiscoveryServiceImpl
}
