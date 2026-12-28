import { Logger } from '@nestjs/common'
import { Context } from 'effect'

import type { EnvService } from '@deployer/shared/config/env/env.module'

import { resolveApiBaseUrl } from './api-address/api-address'
import { ApiNotConfigured, ApiUnreachable } from './wizard.errors'

/**
 * Deadline for one forward to the platform API.
 *
 * Long enough for a cold route + a provisioning call, short enough that the
 * operator sees a retryable error instead of a spinner that never resolves when
 * the ingress swap strands a socket. The stream is exempt — see `forward`.
 */
const UPSTREAM_TIMEOUT_MS = 30_000

/** After this many consecutive expected failures, say once that the gap is persistent. */
export const EXPECTED_UPSTREAM_WARN_AFTER_ATTEMPTS = 10

type UpstreamFailure = {
    readonly expected: boolean
    readonly category:
        | 'connection-refused'
        | 'dns-not-found'
        | 'timeout'
        | 'network-unavailable'
        | 'unexpected'
}

/**
 * A connection/DNS/deadline failure is the normal state while the API waits
 * behind the onboarding gate; anything else is a real fault. Walk a short
 * `cause` chain because Bun/Node fetch wraps the socket error in `TypeError:
 * fetch failed`.
 */
export function classifyUpstreamFailure(error: unknown): UpstreamFailure {
    const parts: string[] = []
    let current: unknown = error
    for (
        let depth = 0;
        depth < 4 && current !== null && current !== undefined;
        depth += 1
    ) {
        if (typeof current === 'string') {
            parts.push(current)
            break
        }
        if (typeof current !== 'object') break
        const record = current as {
            name?: unknown
            code?: unknown
            message?: unknown
            cause?: unknown
        }
        if (typeof record.name === 'string') parts.push(record.name)
        if (typeof record.code === 'string') parts.push(record.code)
        if (typeof record.message === 'string') parts.push(record.message)
        current = record.cause
    }
    const text = parts.join(' ').toLowerCase()
    if (/econnrefused|connection refused/u.test(text)) {
        return { expected: true, category: 'connection-refused' }
    }
    if (/enotfound|eai_again|getaddrinfo/u.test(text)) {
        return { expected: true, category: 'dns-not-found' }
    }
    if (/abort|timeout|timed out|etimedout/u.test(text)) {
        return { expected: true, category: 'timeout' }
    }
    if (
        /fetch failed|unable to connect|econnreset|ehostunreach|enetunreach|socket hang up/u.test(
            text
        )
    ) {
        return { expected: true, category: 'network-unavailable' }
    }
    return { expected: false, category: 'unexpected' }
}

/**
 * Resolves where the full API answers, and forwards requests to it.
 *
 * WHY THE SETUP APP PROXIES INSTEAD OF SERVING THE WIZARD ITSELF
 * The wizard contract (`/setup/*`) is implemented ONCE, in the API, because
 * provisioning needs the Drizzle schema, migrations and the auth stack — the
 * API is the only process that has them. During onboarding the API is not the
 * ingress target yet (`api.<host>` still points nowhere), so the setup app
 * forwards the client's calls to it.
 *
 * That keeps a single implementation of the wizard contract and means the
 * CLIENT needs no change: it calls `/setup/*` on whichever host is serving it.
 */
class WizardUpstreamServiceImpl {
    private readonly logger = new Logger('WizardUpstreamService')
    private consecutiveUnreachable = 0
    private firstUnreachableAt: number | null = null
    private expectedStreakLogged = false
    private persistentWarned = false
    private readonly now: () => number

    constructor(
        private readonly env: EnvService,
        options: { readonly now?: () => number } = {}
    ) {
        this.now = options.now ?? (() => Date.now())
    }

    /**
     * Base URL of the full API.
     *
     * ── WHY THIS DEPENDS ON THE MODE ─────────────────────────────────────────
     * `dev`   compose runs the API at a fixed name, so `SETUP_API_URL` is both the
     *         address AND the way to reach it.
     * `prod`  setup CREATES the API as a swarm service. `SETUP_API_URL` is then
     *         only the PORT and path it answers on — its hostname is the SERVICE
     *         name, which is what resolves on the overlay.
     *
     * Using `SETUP_API_URL` verbatim in prod meant every forward went to the
     * compose-only name:
     *
     *   Upstream http://bff:3005/setup/trigger unreachable:
     *   getaddrinfo ENOTFOUND bff
     *
     * Nothing runs `bff` in that profile (compose starts no API there), so the
     * trigger was never delivered, the API never provisioned, and the handover
     * stalled in `provisioning` until it timed out.
     */
    baseUrl(): string {
        const resolved = resolveApiBaseUrl({
            SETUP_MODE: this.env.get('SETUP_MODE'),
            SETUP_API_URL: this.env.get('SETUP_API_URL'),
            DEPLOYER_PREFIX: this.env.get('DEPLOYER_PREFIX'),
        })
        if (resolved === null) {
            throw new ApiNotConfigured({})
        }
        return resolved
    }

    /** Absolute URL for an API path. */
    urlFor(path: string): string {
        return this.baseUrl() + (path.startsWith('/') ? path : '/' + path)
    }

    /**
     * Forward a non-streaming request and return the upstream Response.
     *
     * The caller decides what to do with it (status, headers, body) rather than
     * this service re-encoding: the wizard contract already defines the payload,
     * so re-serializing would be a second place to get it wrong.
     *
     * ── WHY A DEADLINE, AND WHY IT IS SKIPPED FOR THE STREAM ──────────────────
     * `fetch` has no timeout. During the ingress swap the upstream address changes
     * owner, and a request that was in flight is neither answered nor closed — so
     * the forward never settles, the wizard's request hangs, and the browser shows a
     * spinner for a promise that can no longer resolve. The deadline turns that into
     * a 503, which the wizard already renders as "the API is not reachable yet" and
     * retries.
     *
     * `/setup/stream` is EXEMPT: it is meant to stay open for the whole
     * provisioning run, so a deadline there would abort every healthy run. Its
     * liveness is the heartbeat plus the client's own inactivity timeout.
     */
    async forward(path: string, init: RequestInit): Promise<Response> {
        const url = this.urlFor(path)
        const streaming =
            path === '/setup/stream' ||
            new Headers(init.headers)
                .get('accept')
                ?.includes('text/event-stream') === true
        try {
            const response = streaming
                ? await fetch(url, init)
                : await fetch(url, {
                      ...init,
                      signal:
                          init.signal !== undefined && init.signal !== null
                              ? AbortSignal.any([
                                    init.signal,
                                    AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
                                ])
                              : AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
                  })
            this.logReachable(url)
            return response
        } catch (error: unknown) {
            // A connection failure is reported as 503, not 500: the API simply is not
            // up yet, which during onboarding is a NORMAL state the wizard renders —
            // not a server fault.
            const reason =
                error instanceof Error ? error.message : String(error)
            this.logUnreachable(url, error, reason)
            throw new ApiUnreachable({ url, cause: error })
        }
    }

    private logReachable(url: string): void {
        if (this.consecutiveUnreachable === 0) return
        const attempts = this.consecutiveUnreachable
        const durationMs =
            this.firstUnreachableAt === null
                ? 0
                : this.now() - this.firstUnreachableAt
        this.consecutiveUnreachable = 0
        this.firstUnreachableAt = null
        this.expectedStreakLogged = false
        this.persistentWarned = false
        this.logger.log(
            `Upstream ${url} reachable again after ${String(attempts)} failed attempt(s) in ${String(durationMs)} ms`
        )
    }

    private logUnreachable(url: string, error: unknown, reason: string): void {
        const failure = classifyUpstreamFailure(error)
        this.consecutiveUnreachable += 1
        const attempt = this.consecutiveUnreachable
        if (this.firstUnreachableAt === null) {
            this.firstUnreachableAt = this.now()
        }
        if (!failure.expected) {
            this.logger.warn(
                `Upstream ${url} unreachable (unexpected error: ${failure.category}) on attempt ${String(attempt)}: ${reason}`
            )
            return
        }
        if (!this.expectedStreakLogged) {
            this.expectedStreakLogged = true
            this.logger.log(
                `Upstream ${url} not reachable yet (expected during onboarding; cause=${failure.category}); attempt ${String(attempt)}; next: caller retries on the next request (no automatic retry): ${reason}`
            )
            return
        }
        if (
            attempt >= EXPECTED_UPSTREAM_WARN_AFTER_ATTEMPTS &&
            !this.persistentWarned
        ) {
            this.persistentWarned = true
            const durationMs =
                this.firstUnreachableAt === null
                    ? 0
                    : this.now() - this.firstUnreachableAt
            this.logger.warn(
                `Upstream ${url} still not reachable after ${String(attempt)} attempts over ${String(durationMs)} ms (expected during onboarding; cause=${failure.category}): ${reason}`
            )
        }
    }
}

/** The tag: what a module provides and a consumer asks for (`WizardUpstreamService["Service"]` is its type). */
export class WizardUpstreamService extends Context.Service<
    WizardUpstreamService,
    WizardUpstreamServiceImpl
>()('orchestrator/WizardUpstreamService') {
    static readonly live = WizardUpstreamServiceImpl
}
