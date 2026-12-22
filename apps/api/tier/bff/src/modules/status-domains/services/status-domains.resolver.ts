import {
    resolveCname as dnsResolveCname,
    resolveTxt as dnsResolveTxt,
} from 'node:dns/promises'

import { Effect } from 'effect'

import { DomainResolverPort } from '../status-domains.port'
import { boundStatusDomainError } from '../status-domains.rules'

import type {
    DomainResolverLookup,
    DomainResolverShape,
} from '../status-domains.port'

const DEFAULT_TIMEOUT_MS = 5_000

async function withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => {
                    const error = new Error(
                        `DNS lookup timed out after ${String(timeoutMs)}ms`
                    ) as NodeJS.ErrnoException
                    error.code = 'ETIMEOUT'
                    reject(error)
                }, timeoutMs)
                timer.unref()
            }),
        ])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

function isMissingRecord(error: unknown): boolean {
    if (error === null || typeof error !== 'object') return false
    const code = (error as { readonly code?: unknown }).code
    return code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN'
}

async function lookup(
    run: () => Promise<readonly string[]>,
    timeoutMs: number
): Promise<DomainResolverLookup> {
    try {
        const values = await withTimeout(run(), timeoutMs)
        return { ok: true, values }
    } catch (error) {
        if (isMissingRecord(error)) {
            return { ok: true, values: [] }
        }
        const reason = boundStatusDomainError(
            error instanceof Error
                ? error.message
                : 'DNS resolver dependency failed',
            500
        )
        return { ok: false, code: 'unavailable', reason }
    }
}

/**
 * Live DNS verification lookup over `node:dns/promises` with a bounded
 * timeout. Missing records (`ENOTFOUND`/`ENODATA`/`NXDOMAIN`) answer an empty
 * value list (the service classifies `record_missing`); transport/resolver
 * failures answer `unavailable` (the service classifies `dns_unavailable` and
 * names the DNS dependency). Tests inject a fake resolver port instead.
 */
class StatusDomainResolverImpl implements DomainResolverShape {
    private readonly timeoutMs: number

    constructor(options: { readonly timeoutMs?: number } = {}) {
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    }

    resolveTxt(name: string): ReturnType<DomainResolverShape['resolveTxt']> {
        return Effect.promise(() =>
            lookup(
                async () =>
                    (await dnsResolveTxt(name)).map((chunks) =>
                        chunks.join('')
                    ),
                this.timeoutMs
            )
        )
    }

    resolveCname(
        name: string
    ): ReturnType<DomainResolverShape['resolveCname']> {
        return Effect.promise(() =>
            lookup(() => dnsResolveCname(name), this.timeoutMs)
        )
    }
}

export class StatusDomainResolver {
    static readonly live = StatusDomainResolverImpl
}

export { DomainResolverPort }
