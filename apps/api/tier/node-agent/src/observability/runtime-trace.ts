import { randomBytes } from 'node:crypto'

import { Context } from 'effect'

import { formatTraceparent, parseTraceparent } from './trace'

export type RuntimeTraceRegistryShape = {
    readonly set: (requestId: string, traceparent: string) => void
    readonly get: (requestId: string) => string | undefined
    readonly delete: (requestId: string) => void
    readonly size: () => number
    readonly clear: () => void
}

export class RuntimeTraceRegistryImpl implements RuntimeTraceRegistryShape {
    private readonly entries = new Map<string, string>()
    private readonly maxEntries: number

    constructor(maxEntries = 4096) {
        if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0) {
            throw new RangeError(
                'RuntimeTraceRegistry: maxEntries must be a positive safe integer.'
            )
        }
        this.maxEntries = maxEntries
    }

    set(requestId: string, traceparent: string): void {
        if (this.entries.has(requestId)) this.entries.delete(requestId)
        this.entries.set(requestId, traceparent)
        while (this.entries.size > this.maxEntries) {
            const oldest = this.entries.keys().next().value
            if (oldest === undefined) break
            this.entries.delete(oldest)
        }
    }

    get(requestId: string): string | undefined {
        return this.entries.get(requestId)
    }

    delete(requestId: string): void {
        this.entries.delete(requestId)
    }

    size(): number {
        return this.entries.size
    }

    clear(): void {
        this.entries.clear()
    }
}

export class RuntimeTraceRegistry extends Context.Service<
    RuntimeTraceRegistry,
    RuntimeTraceRegistryShape
>()('node-agent/RuntimeTraceRegistry') {
    static readonly live = RuntimeTraceRegistryImpl
}

function randomNonZeroHex(bytes: number): string {
    for (;;) {
        const value = randomBytes(bytes).toString('hex')
        if (!/^0+$/.test(value)) return value
    }
}

/** Mint a fresh sampled W3C root traceparent: `00-<32hex>-<16hex>-01`. */
export function createRootTraceparent(_now?: number): string {
    return `00-${randomNonZeroHex(16)}-${randomNonZeroHex(8)}-01`
}

export type RuntimeTraceHeaders =
    Readonly<Record<string, string | string[] | undefined>> | Headers

/** Read the raw `traceparent` header from a plain header record or `Headers`. */
export function traceparentHeaderOf(
    headers: RuntimeTraceHeaders
): string | undefined {
    if (headers instanceof Headers) {
        return headers.get('traceparent') ?? undefined
    }
    const record = headers
    const direct = record.traceparent
    if (direct !== undefined) {
        return Array.isArray(direct) ? direct[0] : direct
    }
    for (const [key, value] of Object.entries(record)) {
        if (key.toLowerCase() === 'traceparent') {
            return Array.isArray(value) ? value[0] : value
        }
    }
    return undefined
}

export type ResolveRequestTraceparentInput = {
    readonly headers: RuntimeTraceHeaders
    readonly requestId: string
    readonly registry?: Pick<RuntimeTraceRegistryShape, 'set'>
}

/**
 * Resolve the traceparent for one incoming request: preserve and canonicalize
 * a valid caller trace, otherwise start a fresh sampled root, and record it
 * against the request id when a registry is supplied.
 */
export function resolveRequestTraceparent(
    input: ResolveRequestTraceparentInput
): string {
    const parsed = parseTraceparent(traceparentHeaderOf(input.headers))
    const traceparent =
        parsed === null ? createRootTraceparent() : formatTraceparent(parsed)
    input.registry?.set(input.requestId, traceparent)
    return traceparent
}
