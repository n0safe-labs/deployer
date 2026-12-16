import { createHash } from 'node:crypto'

import { Context, Effect, Exit } from 'effect'

import {
    RuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'

export const RUNTIME_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000

const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7e]{1,200}$/

export class RuntimeIdempotencyInvalidKeyError extends Error {
    readonly code = 'INVALID_IDEMPOTENCY_KEY' as const
    readonly reason = 'invalid_idempotency_key' as const

    constructor() {
        super(
            'Idempotency key must be 1-200 printable ASCII characters with no whitespace.'
        )
        this.name = 'RuntimeIdempotencyInvalidKeyError'
    }
}

export type RuntimeIdempotencyConflictReason =
    | 'idempotency_conflict'
    | 'idempotency_in_progress'
    | 'idempotency_replay_unavailable'

const REDACTED_RESPONSE_BODY = JSON.stringify({ redacted: true })
const REDACTED_RESPONSE_STATUS = 204

export class RuntimeIdempotencyConflictError extends Error {
    readonly code = 'IDEMPOTENCY_CONFLICT' as const
    readonly reason: RuntimeIdempotencyConflictReason

    constructor(reason: RuntimeIdempotencyConflictReason) {
        super(
            reason === 'idempotency_in_progress'
                ? 'A request with this idempotency key is already in progress.'
                : reason === 'idempotency_replay_unavailable'
                  ? 'This idempotency key completed a response that cannot be replayed; use a new idempotency key.'
                  : 'This idempotency key was already used with a different request.'
        )
        this.name = 'RuntimeIdempotencyConflictError'
        this.reason = reason
    }
}

export class RuntimeIdempotencyStoreUnavailableError extends Error {
    readonly code = 'IDEMPOTENCY_STORE_UNAVAILABLE' as const
    readonly reason = 'idempotency_store_unavailable' as const

    constructor() {
        super('The runtime idempotency store is unavailable.')
        this.name = 'RuntimeIdempotencyStoreUnavailableError'
    }
}

export function validateRuntimeIdempotencyKey(
    raw: string | undefined
): string | undefined {
    if (raw === undefined) return undefined
    if (typeof raw !== 'string') {
        throw new RuntimeIdempotencyInvalidKeyError()
    }
    if (
        raw.trim() !== raw ||
        raw.length === 0 ||
        !IDEMPOTENCY_KEY_PATTERN.test(raw)
    ) {
        throw new RuntimeIdempotencyInvalidKeyError()
    }
    return raw
}

function canonicalJson(value: unknown): string {
    if (value === null) return 'null'
    switch (typeof value) {
        case 'string':
        case 'number':
        case 'boolean':
            return JSON.stringify(value)
        case 'undefined':
        case 'function':
        case 'symbol':
            return 'null'
        case 'bigint':
            throw new TypeError(
                'Runtime idempotency body cannot contain BigInt values.'
            )
        case 'object': {
            if (Array.isArray(value)) {
                const items: string[] = []
                for (const item of value) {
                    items.push(canonicalJson(item))
                }
                return `[${items.join(',')}]`
            }
            const record = value as Record<string, unknown>
            const properties: string[] = []
            for (const key of Object.keys(record).sort()) {
                const property = record[key]
                if (
                    property === undefined ||
                    typeof property === 'function' ||
                    typeof property === 'symbol'
                ) {
                    continue
                }
                properties.push(
                    `${JSON.stringify(key)}:${canonicalJson(property)}`
                )
            }
            return `{${properties.join(',')}}`
        }
        default:
            return 'null'
    }
}

export function canonicalIdempotencyBodyHash(body: unknown): string {
    return createHash('sha256')
        .update(canonicalJson(body), 'utf8')
        .digest('hex')
}

export type RuntimeIdempotencyInput = {
    readonly workload: {
        readonly workloadId: string
        readonly deploymentId: string
    }
    readonly procedure: string
    readonly key: string | undefined
    readonly body: unknown
    readonly requestId: string
    /** Store only a redacted completion marker so response secrets never persist. */
    readonly persistResponse?: boolean
}

export type RuntimeIdempotencyRunResult<T> = {
    readonly value: T
    readonly status: number
    readonly replayed: boolean
    readonly originalRequestId: string
}

export type RuntimeIdempotencyServiceShape = {
    readonly run: <T, E, R>(
        input: RuntimeIdempotencyInput,
        execute: () => Effect.Effect<T, E, R>
    ) => Effect.Effect<
        RuntimeIdempotencyRunResult<T>,
        | E
        | RuntimeIdempotencyInvalidKeyError
        | RuntimeIdempotencyConflictError
        | RuntimeIdempotencyStoreUnavailableError,
        RuntimeGovernanceStore | R
    >
    readonly prune: () => Effect.Effect<
        number,
        RuntimeIdempotencyStoreUnavailableError,
        RuntimeGovernanceStore
    >
}

const unavailable = () => new RuntimeIdempotencyStoreUnavailableError()

export class RuntimeIdempotencyServiceImpl implements RuntimeIdempotencyServiceShape {
    private readonly now: () => number
    private readonly ttlMs: number

    constructor(
        private readonly store: Pick<
            RuntimeGovernanceStoreShape,
            | 'beginIdempotency'
            | 'completeIdempotency'
            | 'abortIdempotency'
            | 'pruneIdempotency'
        >,
        options: { readonly now?: () => number; readonly ttlMs?: number } = {}
    ) {
        this.now = options.now ?? (() => Date.now())
        this.ttlMs = options.ttlMs ?? RUNTIME_IDEMPOTENCY_TTL_MS
        if (!Number.isSafeInteger(this.ttlMs) || this.ttlMs <= 0) {
            throw new RangeError(
                'RuntimeIdempotencyService: ttlMs must be a positive safe integer.'
            )
        }
    }

    run<T, E, R>(
        input: RuntimeIdempotencyInput,
        execute: () => Effect.Effect<T, E, R>
    ): Effect.Effect<
        RuntimeIdempotencyRunResult<T>,
        | E
        | RuntimeIdempotencyInvalidKeyError
        | RuntimeIdempotencyConflictError
        | RuntimeIdempotencyStoreUnavailableError,
        RuntimeGovernanceStore | R
    > {
        return Effect.gen({ self: this }, function* () {
            const key = yield* Effect.try({
                try: () => validateRuntimeIdempotencyKey(input.key),
                catch: (error) =>
                    error instanceof RuntimeIdempotencyInvalidKeyError
                        ? error
                        : new RuntimeIdempotencyInvalidKeyError(),
            })

            if (key === undefined) {
                const value = yield* execute()
                return {
                    value,
                    status: 200,
                    replayed: false,
                    originalRequestId: input.requestId,
                }
            }

            const workloadKey = JSON.stringify([
                input.workload.workloadId,
                input.workload.deploymentId,
                input.procedure,
            ])
            const bodyHash = canonicalIdempotencyBodyHash(input.body)
            const begin = yield* this.store
                .beginIdempotency({
                    workloadKey,
                    key,
                    bodyHash,
                    now: this.now(),
                    ttlMs: this.ttlMs,
                    requestId: input.requestId,
                })
                .pipe(Effect.mapError(unavailable))

            if (begin.kind === 'conflict') {
                return yield* Effect.fail(
                    new RuntimeIdempotencyConflictError('idempotency_conflict')
                )
            }
            if (begin.kind === 'in_progress') {
                return yield* Effect.fail(
                    new RuntimeIdempotencyConflictError(
                        'idempotency_in_progress'
                    )
                )
            }
            if (begin.kind === 'replay') {
                if (input.persistResponse === false) {
                    return yield* Effect.fail(
                        new RuntimeIdempotencyConflictError(
                            'idempotency_replay_unavailable'
                        )
                    )
                }
                if (begin.body === undefined) {
                    return yield* Effect.fail(unavailable())
                }
                return {
                    value: begin.body as T,
                    status: begin.status,
                    replayed: true,
                    originalRequestId: begin.requestId,
                }
            }

            const abort = (): Effect.Effect<void> =>
                this.store
                    .abortIdempotency({ workloadKey, key, bodyHash })
                    .pipe(
                        Effect.asVoid,
                        Effect.catch(() => Effect.void)
                    )

            const value = yield* execute().pipe(
                Effect.onExit((exit) =>
                    Exit.isSuccess(exit) ? Effect.void : abort()
                )
            )

            let serialized: string | undefined
            if (input.persistResponse === false) {
                serialized = REDACTED_RESPONSE_BODY
            } else {
                try {
                    serialized = JSON.stringify(value)
                } catch {
                    serialized = undefined
                }
            }
            if (serialized === undefined) {
                yield* abort()
                return yield* Effect.fail(unavailable())
            }

            const completed = yield* this.store
                .completeIdempotency({
                    workloadKey,
                    key,
                    bodyHash,
                    status:
                        input.persistResponse === false
                            ? REDACTED_RESPONSE_STATUS
                            : 200,
                    body: serialized,
                    now: this.now(),
                })
                .pipe(Effect.catch(() => Effect.succeed(false)))
            if (!completed) {
                yield* abort()
                return yield* Effect.fail(unavailable())
            }

            return {
                value,
                status: 200,
                replayed: false,
                originalRequestId: input.requestId,
            }
        })
    }

    prune(): Effect.Effect<
        number,
        RuntimeIdempotencyStoreUnavailableError,
        RuntimeGovernanceStore
    > {
        return this.store
            .pruneIdempotency(this.now())
            .pipe(Effect.mapError(unavailable))
    }
}

export class RuntimeIdempotencyService extends Context.Service<
    RuntimeIdempotencyService,
    RuntimeIdempotencyServiceShape
>()('node-agent/RuntimeIdempotencyService') {
    static readonly live = RuntimeIdempotencyServiceImpl
}
