import { Context, Effect } from 'effect'

import {
    evaluateConditionalNotModified,
    etagMatchesIfNoneMatch,
    ifModifiedSinceMatches,
    parseHttpDate,
    type RuntimeConfigSnapshot,
    type RuntimeConfigWatchEvent,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeDomainWatchChunk,
} from './runtime-domain-gateway.service'

import type { NodeState } from '../../node/services/node-state/node-state.service'

export const SECRET_KEY_PATTERN =
    /(secret|password|passwd|token|api[-_]?key|private[-_]?key|credential|webhook[-_]?url|authorization|database[-_]?url|connection[-_]?string|dsn)/i

export class RuntimeConfigPreconditionError extends Error {
    readonly code = 'ETAG_MISMATCH' as const
    readonly reason = 'etag_mismatch' as const

    constructor() {
        super('Runtime config ETag does not match the current revision.')
        this.name = 'RuntimeConfigPreconditionError'
    }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sanitizeValue(
    value: unknown,
    path: string,
    stripped: Set<string>
): unknown {
    if (Array.isArray(value)) {
        return value.map((item, index) =>
            sanitizeValue(
                item,
                path === '' ? String(index) : `${path}.${String(index)}`,
                stripped
            )
        )
    }
    if (!isPlainRecord(value)) return value
    const out: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value)) {
        const childPath = path === '' ? key : `${path}.${key}`
        if (SECRET_KEY_PATTERN.test(key)) {
            stripped.add(childPath)
            continue
        }
        out[key] = sanitizeValue(child, childPath, stripped)
    }
    return out
}

function sanitizeEnv(
    env: Readonly<Record<string, string>>,
    stripped: Set<string>
): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(env)) {
        if (SECRET_KEY_PATTERN.test(key)) {
            stripped.add(key)
            continue
        }
        out[key] = value
    }
    return out
}

function sanitizeSettings(
    settings: Readonly<Record<string, unknown>>,
    stripped: Set<string>
): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(settings)) {
        if (SECRET_KEY_PATTERN.test(key)) {
            stripped.add(key)
            continue
        }
        out[key] = sanitizeValue(value, key, stripped)
    }
    return out
}

function redactedKeysWith(
    existing: readonly string[],
    stripped: ReadonlySet<string>
): string[] {
    return [...new Set([...existing, ...stripped])].sort()
}

/** Defensively strip secret-like keys from a config snapshot without mutating it. */
export function sanitizeConfigSnapshot(
    snapshot: RuntimeConfigSnapshot
): RuntimeConfigSnapshot {
    const stripped = new Set<string>()
    return {
        ...snapshot,
        env: sanitizeEnv(snapshot.env, stripped),
        settings: sanitizeSettings(snapshot.settings, stripped),
        redactedKeys: redactedKeysWith(snapshot.redactedKeys, stripped),
    }
}

/** Defensively strip secret-like keys from a config watch event without mutating it. */
export function sanitizeConfigWatchEvent(
    event: RuntimeConfigWatchEvent
): RuntimeConfigWatchEvent {
    const stripped = new Set<string>()
    return {
        ...event,
        changedKeys: [...event.changedKeys],
        env: sanitizeEnv(event.env, stripped),
        settings: sanitizeSettings(event.settings, stripped),
        redactedKeys: redactedKeysWith(event.redactedKeys, stripped),
    }
}

/** Enforce an optional If-Match ETag against the snapshot before serving it. */
export function checkConfigIfMatch(
    snapshot: Pick<RuntimeConfigSnapshot, 'etag'>,
    ifMatch: string | undefined | null
): void {
    const candidate = typeof ifMatch === 'string' ? ifMatch.trim() : ''
    if (candidate === '') return
    if (candidate !== snapshot.etag.trim()) {
        throw new RuntimeConfigPreconditionError()
    }
}

export type RuntimeConditionalHeaders = {
    readonly ifNoneMatch?: string | null
    readonly ifModifiedSince?: string | null
}

/** Pure conditional-GET evaluation for config heads (weak/list/* ETag + HTTP-date). */
export function configConditionalNotModified(input: {
    readonly etag: string
    readonly lastModified: Date | string
    readonly ifNoneMatch?: string | null
    readonly ifModifiedSince?: string | null
}): boolean {
    return evaluateConditionalNotModified(input)
}

export { etagMatchesIfNoneMatch, ifModifiedSinceMatches, parseHttpDate }

async function* sanitizedWatchIterable(
    chunks: AsyncIterable<RuntimeDomainWatchChunk<RuntimeConfigWatchEvent>>
): AsyncIterable<RuntimeDomainWatchChunk<RuntimeConfigWatchEvent>> {
    for await (const chunk of chunks) {
        yield {
            cursor: chunk.cursor,
            event: sanitizeConfigWatchEvent(chunk.event),
        }
    }
}

export type RuntimeConfigServiceShape = {
    readonly get: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeConfigSnapshot,
        RuntimeDomainError | RuntimeConfigPreconditionError,
        RuntimeDomainGateway | NodeState
    >
    readonly watch: (
        call: RuntimeDomainCall,
        after?: string
    ) => Effect.Effect<
        AsyncIterable<RuntimeDomainWatchChunk<RuntimeConfigWatchEvent>>,
        RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeConfigServiceImpl implements RuntimeConfigServiceShape {
    get(call: RuntimeDomainCall): ReturnType<RuntimeConfigServiceShape['get']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            const snapshot = yield* gateway.getConfig(call)
            return sanitizeConfigSnapshot(snapshot)
        })
    }

    watch(
        call: RuntimeDomainCall,
        after?: string
    ): ReturnType<RuntimeConfigServiceShape['watch']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            const chunks = yield* gateway.watchConfig(call, after)
            return sanitizedWatchIterable(chunks)
        })
    }
}

export class RuntimeConfigService extends Context.Service<
    RuntimeConfigService,
    RuntimeConfigServiceShape
>()('node-agent/RuntimeConfigService') {
    static readonly live = RuntimeConfigServiceImpl
}
