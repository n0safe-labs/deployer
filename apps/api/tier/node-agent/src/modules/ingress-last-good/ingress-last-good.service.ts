import { Context, Effect } from 'effect'

import {
    LAST_GOOD_INGRESS_DEFAULT_LANE,
    lastGoodIngressContentSchema,
    lastGoodIngressEntrySchema,
    lastGoodIngressLaneSchema,
    type LastGoodIngressEntry,
    type LastGoodIngressStatus,
} from '@deployer/node-agent-contracts/node/last-good-ingress'

import {
    LastGoodIngressStore,
    LastGoodIngressStoreError,
    lastGoodIngressContentHash,
} from '../../local/last-good-ingress-store/last-good-ingress-store'
import { MeshClock } from '../mesh/services/mesh-clock.service'

export const LAST_GOOD_INGRESS_MANUAL_PATH =
    'Restore the last-good ingress configuration from the fleet snapshot or the platform ingress snapshots, re-publish ingress, then retry.' as const

export type IngressLastGoodCacheInput = {
    readonly lane?: string
    readonly schemaVersion?: number
    readonly content: unknown
    readonly contentHash?: string
    readonly savedAt?: number | string | Date
    readonly source?: string
    readonly generation?: number
}

export type IngressLastGoodPartitionServe = {
    readonly entry: LastGoodIngressEntry
    readonly status: LastGoodIngressStatus
    readonly servedFromCache: true
    readonly ageMs: number | null
}

export type IngressLastGoodShape = {
    readonly cacheIfValid: (
        doc: IngressLastGoodCacheInput
    ) => Effect.Effect<
        LastGoodIngressEntry,
        LastGoodIngressStoreError,
        LastGoodIngressStore | MeshClock
    >
    readonly lastGood: (
        lane?: string
    ) => Effect.Effect<
        LastGoodIngressEntry,
        LastGoodIngressStoreError,
        LastGoodIngressStore
    >
    readonly serveDuringPartition: (
        lane?: string
    ) => Effect.Effect<
        IngressLastGoodPartitionServe,
        LastGoodIngressStoreError,
        LastGoodIngressStore | MeshClock
    >
    readonly status: (
        lane?: string
    ) => Effect.Effect<
        LastGoodIngressStatus,
        LastGoodIngressStoreError,
        LastGoodIngressStore
    >
}

function firstIssue(error: {
    readonly issues: readonly {
        readonly path: readonly PropertyKey[]
        readonly message: string
    }[]
}): string {
    const issue = error.issues[0]
    if (issue === undefined) return 'The document is invalid.'
    const path = issue.path.map(String).join('.')
    return `${path === '' ? 'document' : path}: ${issue.message}`
}

function normalizeLane(laneInput: string | undefined): string | null {
    const parsed = lastGoodIngressLaneSchema.safeParse(
        (laneInput ?? LAST_GOOD_INGRESS_DEFAULT_LANE).trim()
    )
    return parsed.success ? parsed.data : null
}

function refusal(
    operation: string,
    lane: string,
    kind: 'missing' | 'corrupt' | 'invalid' | 'io',
    reason: string
): LastGoodIngressStoreError {
    return new LastGoodIngressStoreError({
        operation,
        lane,
        detailKind: kind,
        reason: reason.slice(0, 1000),
        manualPath: LAST_GOOD_INGRESS_MANUAL_PATH,
    })
}

function mapStoreError(
    error: LastGoodIngressStoreError,
    operation: string,
    lane: string
): LastGoodIngressStoreError {
    return new LastGoodIngressStoreError({
        operation,
        lane: error.lane ?? lane,
        detailKind: error.detailKind ?? 'io',
        reason: (error.reason ?? error.publicMessage()).slice(0, 1000),
        manualPath: LAST_GOOD_INGRESS_MANUAL_PATH,
    })
}

/**
 * Node-local last-good ingress service over the durable on-disk store and the
 * agent clock. Invalid documents are refused before write; missing or corrupt
 * entries fail with a typed refusal naming the manual restore path and are
 * never returned as an empty configuration.
 */
export class IngressLastGood extends Context.Service<
    IngressLastGood,
    IngressLastGoodShape
>()('node-agent/IngressLastGood') {
    static readonly live = class IngressLastGoodImpl implements IngressLastGoodShape {
        private load(
            operation: string,
            laneInput?: string
        ): Effect.Effect<
            LastGoodIngressEntry,
            LastGoodIngressStoreError,
            LastGoodIngressStore
        > {
            return Effect.gen(function* () {
                const lane = normalizeLane(laneInput)
                if (lane === null) {
                    return yield* Effect.fail(
                        refusal(
                            operation,
                            laneInput ?? LAST_GOOD_INGRESS_DEFAULT_LANE,
                            'invalid',
                            'The last-good ingress lane must match ^[a-z0-9][a-z0-9._-]{0,127}$.'
                        )
                    )
                }
                const store = yield* LastGoodIngressStore
                const entry = yield* store
                    .read(lane)
                    .pipe(
                        Effect.mapError((error) =>
                            mapStoreError(error, operation, lane)
                        )
                    )
                const parsed = lastGoodIngressEntrySchema.safeParse(entry)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        refusal(
                            operation,
                            lane,
                            'corrupt',
                            `The cached last-good ingress entry is invalid: ${firstIssue(parsed.error)}`
                        )
                    )
                }
                if (
                    lastGoodIngressContentHash(parsed.data.content) !==
                    parsed.data.contentHash
                ) {
                    return yield* Effect.fail(
                        refusal(
                            operation,
                            lane,
                            'corrupt',
                            'The cached last-good ingress content hash does not match its content.'
                        )
                    )
                }
                return parsed.data
            })
        }

        cacheIfValid(
            doc: IngressLastGoodCacheInput
        ): ReturnType<IngressLastGoodShape['cacheIfValid']> {
            return Effect.gen(function* () {
                const lane = normalizeLane(doc.lane)
                if (lane === null) {
                    return yield* Effect.fail(
                        refusal(
                            'cacheIfValid',
                            doc.lane ?? LAST_GOOD_INGRESS_DEFAULT_LANE,
                            'invalid',
                            'The last-good ingress lane must match ^[a-z0-9][a-z0-9._-]{0,127}$.'
                        )
                    )
                }
                const parsedContent = lastGoodIngressContentSchema.safeParse(
                    doc.content
                )
                if (!parsedContent.success) {
                    return yield* Effect.fail(
                        refusal(
                            'cacheIfValid',
                            lane,
                            'invalid',
                            `The last-good ingress content is invalid: ${firstIssue(parsedContent.error)}`
                        )
                    )
                }
                const contentHash = lastGoodIngressContentHash(
                    parsedContent.data
                )
                if (
                    doc.contentHash !== undefined &&
                    doc.contentHash !== contentHash
                ) {
                    return yield* Effect.fail(
                        refusal(
                            'cacheIfValid',
                            lane,
                            'invalid',
                            'The supplied contentHash does not match the SHA-256 hash of the validated ingress content.'
                        )
                    )
                }
                const clock = yield* MeshClock
                const savedAt =
                    doc.savedAt === undefined ? clock.now() : doc.savedAt
                const store = yield* LastGoodIngressStore
                const entry = yield* store
                    .save({
                        lane,
                        ...(doc.schemaVersion === undefined
                            ? {}
                            : { schemaVersion: doc.schemaVersion }),
                        content: parsedContent.data,
                        contentHash,
                        savedAt,
                        ...(doc.source === undefined
                            ? {}
                            : { source: doc.source }),
                        ...(doc.generation === undefined
                            ? {}
                            : { generation: doc.generation }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapStoreError(error, 'cacheIfValid', lane)
                        )
                    )
                return entry
            })
        }

        lastGood(
            laneInput?: string
        ): ReturnType<IngressLastGoodShape['lastGood']> {
            return this.load('lastGood', laneInput)
        }

        serveDuringPartition(
            laneInput?: string
        ): ReturnType<IngressLastGoodShape['serveDuringPartition']> {
            return Effect.gen({ self: this }, function* () {
                const entry = yield* this.load(
                    'serveDuringPartition',
                    laneInput
                )
                const clock = yield* MeshClock
                const now = clock.now()
                const ageMs =
                    Number.isFinite(now) && now >= entry.savedAt
                        ? now - entry.savedAt
                        : null
                const status: LastGoodIngressStatus = {
                    lane: entry.lane,
                    presence: 'present',
                    schemaVersion: entry.schemaVersion,
                    contentHash: entry.contentHash,
                    savedAt: entry.savedAt,
                    source: entry.source,
                    generation: entry.generation,
                    reason: null,
                }
                return {
                    entry,
                    status,
                    servedFromCache: true as const,
                    ageMs,
                }
            })
        }

        status(laneInput?: string): ReturnType<IngressLastGoodShape['status']> {
            return Effect.gen(function* () {
                const lane = normalizeLane(laneInput)
                if (lane === null) {
                    return yield* Effect.fail(
                        refusal(
                            'status',
                            laneInput ?? LAST_GOOD_INGRESS_DEFAULT_LANE,
                            'invalid',
                            'The last-good ingress lane must match ^[a-z0-9][a-z0-9._-]{0,127}$.'
                        )
                    )
                }
                const store = yield* LastGoodIngressStore
                return yield* store
                    .status(lane)
                    .pipe(
                        Effect.mapError((error) =>
                            mapStoreError(error, 'status', lane)
                        )
                    )
            })
        }
    }
}
