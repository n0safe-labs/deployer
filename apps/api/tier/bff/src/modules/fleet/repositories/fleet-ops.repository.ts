import {
    and,
    asc,
    count,
    desc,
    eq,
    ilike,
    inArray,
    or,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    dockerEventLogPolicies,
    dockerRuntimeActivities,
} from '@deployer/schema/global/runtime/docker-runtime-activity'
import {
    dockerImageScanPolicies,
    dockerImageSecurityLifecycle,
    dockerImageSecurityScans,
} from '@deployer/schema/global/runtime/docker-security-scan'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { ImageScanTablesUnavailable } from '../fleet-scan.errors'

import type {
    ScanRollupLifecycleRow,
    ScanRollupScanRow,
} from '../fleet-scan-rollup'

const FLEET_POLICY_ID = 'fleet'

export const DEFAULT_EVENT_RETENTION_DAYS = 7
export const DEFAULT_IMAGE_SCAN_POLICY = {
    rescanEnabled: true,
    rescanMaxAgeHours: 168,
    historyRetentionDays: 30,
    historyMaxEntriesPerImage: 50,
} as const

export type FleetSwarmEventRow = {
    readonly id: string
    readonly occurredAt: Date
    readonly source: string
    readonly action: string
    readonly actorId: string | null
    readonly actorAttributes: Record<string, string>
    readonly status: string
    readonly severity: 'info' | 'warning' | 'error'
    readonly message: string | null
    readonly nodeId: string | null
}

export type FleetSwarmEventsQuery = {
    readonly limit: number
    readonly offset: number
    readonly sources?: readonly string[] | undefined
    readonly q?: string | undefined
    readonly nodeId?: string | undefined
}

export type FleetSwarmEventsPage = {
    readonly items: readonly FleetSwarmEventRow[]
    readonly total: number
}

export type EventRetentionPolicyRecord = {
    readonly retentionDays: number
    readonly updatedAt: Date | null
    readonly updatedBy: string | null
}

export type ImageScanPolicyRecord = {
    readonly rescanEnabled: boolean
    readonly rescanMaxAgeHours: number
    readonly historyRetentionDays: number
    readonly historyMaxEntriesPerImage: number
    readonly updatedAt: Date | null
    readonly updatedBy: string | null
}

export type ImageScanRollupSource = {
    readonly lifecycle: readonly ScanRollupLifecycleRow[]
    readonly scans: readonly ScanRollupScanRow[]
    readonly policy: ImageScanPolicyRecord
}

export type UpsertImageScanPolicyInput = {
    readonly rescanEnabled: boolean
    readonly rescanMaxAgeHours: number
    readonly historyRetentionDays: number
    readonly historyMaxEntriesPerImage: number
    readonly updatedBy: string | null
}

/** `%` and `_` are ILIKE wildcards; a search term containing one should match it literally. */
function likePattern(text: string): string {
    return `%${text.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
}

const ERROR_CHAIN_KEYS = ['cause', 'originalError', 'error'] as const

/**
 * True when the failure is PostgreSQL's undefined-table error (42P01), directly or through any
 * nested cause, or a message naming one of the expected relations as missing.
 */
export function isMissingRelationError(
    error: unknown,
    tableNames: readonly string[]
): boolean {
    const queue: unknown[] = [error]
    const visited = new Set<unknown>()
    while (queue.length > 0) {
        const current = queue.shift()
        if (current == null || visited.has(current)) continue
        visited.add(current)
        if (
            typeof current === 'object' &&
            'code' in current &&
            (current as { readonly code?: unknown }).code === '42P01'
        ) {
            return true
        }
        const message =
            current instanceof Error
                ? current.message
                : typeof current === 'string'
                  ? current
                  : ''
        const lowered = message.toLowerCase()
        if (lowered.includes('42p01')) return true
        if (
            tableNames.some(
                (table) =>
                    lowered.includes(table.toLowerCase()) &&
                    lowered.includes('does not exist')
            )
        ) {
            return true
        }
        if (typeof current === 'object') {
            for (const key of ERROR_CHAIN_KEYS) {
                const next = (current as Record<string, unknown>)[key]
                if (next !== undefined) queue.push(next)
            }
        }
    }
    return false
}

function reasonOf(error: unknown): string {
    if (error instanceof Error) return error.message
    if (typeof error === 'string') return error
    return String(error)
}

function emptyRetentionPolicy(): EventRetentionPolicyRecord {
    return {
        retentionDays: DEFAULT_EVENT_RETENTION_DAYS,
        updatedAt: null,
        updatedBy: null,
    }
}

function defaultImageScanPolicy(): ImageScanPolicyRecord {
    return {
        ...DEFAULT_IMAGE_SCAN_POLICY,
        updatedAt: null,
        updatedBy: null,
    }
}

function toImageScanPolicyRecord(row: {
    readonly rescanEnabled: boolean
    readonly rescanMaxAgeHours: number
    readonly historyRetentionDays: number
    readonly historyMaxEntriesPerImage: number
    readonly updatedAt: Date
    readonly updatedBy: string | null
}): ImageScanPolicyRecord {
    return {
        rescanEnabled: row.rescanEnabled,
        rescanMaxAgeHours: row.rescanMaxAgeHours,
        historyRetentionDays: row.historyRetentionDays,
        historyMaxEntriesPerImage: row.historyMaxEntriesPerImage,
        updatedAt: row.updatedAt,
        updatedBy: row.updatedBy,
    }
}

export type FleetOpsRepositoryShape = {
    readonly listSwarmEvents: (
        query: FleetSwarmEventsQuery
    ) => Effect.Effect<FleetSwarmEventsPage, StorageFailure, DatabasePort>
    readonly readEventRetentionPolicy: () => Effect.Effect<
        EventRetentionPolicyRecord,
        StorageFailure,
        DatabasePort
    >
    readonly upsertEventRetentionPolicy: (input: {
        readonly retentionDays: number
        readonly updatedBy: string | null
    }) => Effect.Effect<
        EventRetentionPolicyRecord,
        StorageFailure,
        DatabasePort
    >
    readonly readImageScanPolicy: () => Effect.Effect<
        ImageScanPolicyRecord,
        StorageFailure,
        DatabasePort
    >
    readonly upsertImageScanPolicy: (
        input: UpsertImageScanPolicyInput
    ) => Effect.Effect<
        ImageScanPolicyRecord,
        StorageFailure | ImageScanTablesUnavailable,
        DatabasePort
    >
    readonly imageScanRollupData: () => Effect.Effect<
        ImageScanRollupSource,
        StorageFailure | ImageScanTablesUnavailable,
        DatabasePort
    >
}

const SCAN_TABLE_NAMES = [
    'docker_image_security_lifecycle',
    'docker_image_security_scans',
    'docker_image_scan_policies',
] as const

class FleetOpsRepositoryImpl implements FleetOpsRepositoryShape {
    listSwarmEvents(
        query: FleetSwarmEventsQuery
    ): ReturnType<FleetOpsRepositoryShape['listSwarmEvents']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const conditions: SQL[] = [
                eq(dockerRuntimeActivities.category, 'runtime-event'),
            ]
            if (query.sources !== undefined && query.sources.length > 0) {
                conditions.push(
                    inArray(dockerRuntimeActivities.source, [...query.sources])
                )
            }
            if (query.nodeId !== undefined) {
                conditions.push(
                    eq(dockerRuntimeActivities.nodeId, query.nodeId)
                )
            }
            const needle = query.q?.trim() ?? ''
            if (needle !== '') {
                const pattern = likePattern(needle)
                const search = or(
                    ilike(dockerRuntimeActivities.action, pattern),
                    ilike(dockerRuntimeActivities.message, pattern)
                )
                if (search !== undefined) conditions.push(search)
            }
            const where = and(...conditions)
            const limit = Math.max(1, Math.min(200, Math.trunc(query.limit)))
            const offset = Math.max(0, Math.trunc(query.offset))
            return yield* storage(database, async (db) => {
                const [items, totals] = await Promise.all([
                    db
                        .select({
                            id: dockerRuntimeActivities.id,
                            occurredAt: dockerRuntimeActivities.occurredAt,
                            source: dockerRuntimeActivities.source,
                            action: dockerRuntimeActivities.action,
                            actorId: dockerRuntimeActivities.actorId,
                            actorAttributes:
                                dockerRuntimeActivities.actorAttributes,
                            status: dockerRuntimeActivities.status,
                            severity: dockerRuntimeActivities.severity,
                            message: dockerRuntimeActivities.message,
                            nodeId: dockerRuntimeActivities.nodeId,
                        })
                        .from(dockerRuntimeActivities)
                        .where(where)
                        .orderBy(
                            desc(dockerRuntimeActivities.occurredAt),
                            desc(dockerRuntimeActivities.createdAt)
                        )
                        .limit(limit)
                        .offset(offset),
                    db
                        .select({ value: count() })
                        .from(dockerRuntimeActivities)
                        .where(where),
                ])
                return {
                    items,
                    total: totals[0]?.value ?? 0,
                }
            })
        })
    }

    readEventRetentionPolicy(): ReturnType<
        FleetOpsRepositoryShape['readEventRetentionPolicy']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const missingTolerated = yield* Effect.catchIf(
                storage(database, async (db) => {
                    const rows = await db
                        .select({
                            retentionDays: dockerEventLogPolicies.retentionDays,
                            updatedAt: dockerEventLogPolicies.updatedAt,
                            updatedBy: dockerEventLogPolicies.updatedBy,
                        })
                        .from(dockerEventLogPolicies)
                        .where(eq(dockerEventLogPolicies.id, FLEET_POLICY_ID))
                        .limit(1)
                    const row = rows[0]
                    if (row === undefined) return emptyRetentionPolicy()
                    return {
                        retentionDays: row.retentionDays,
                        updatedAt: row.updatedAt,
                        updatedBy: row.updatedBy,
                    }
                }),
                (failure: StorageFailure) =>
                    isMissingRelationError(failure, [
                        'docker_event_log_policies',
                    ]),
                () => Effect.succeed(null)
            )
            return missingTolerated ?? emptyRetentionPolicy()
        })
    }

    upsertEventRetentionPolicy(input: {
        readonly retentionDays: number
        readonly updatedBy: string | null
    }): ReturnType<FleetOpsRepositoryShape['upsertEventRetentionPolicy']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const now = new Date()
                const rows = await db
                    .insert(dockerEventLogPolicies)
                    .values({
                        id: FLEET_POLICY_ID,
                        retentionDays: input.retentionDays,
                        updatedBy: input.updatedBy,
                        updatedAt: now,
                    })
                    .onConflictDoUpdate({
                        target: dockerEventLogPolicies.id,
                        set: {
                            retentionDays: input.retentionDays,
                            updatedBy: input.updatedBy,
                            updatedAt: now,
                        },
                    })
                    .returning({
                        retentionDays: dockerEventLogPolicies.retentionDays,
                        updatedAt: dockerEventLogPolicies.updatedAt,
                        updatedBy: dockerEventLogPolicies.updatedBy,
                    })
                const row = rows[0]
                if (row === undefined) {
                    throw new Error(
                        'The event retention policy upsert returned no row'
                    )
                }
                return {
                    retentionDays: row.retentionDays,
                    updatedAt: row.updatedAt,
                    updatedBy: row.updatedBy,
                }
            })
        })
    }

    readImageScanPolicy(): ReturnType<
        FleetOpsRepositoryShape['readImageScanPolicy']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const missingTolerated = yield* Effect.catchIf(
                storage(database, async (db) => {
                    const rows = await db
                        .select({
                            rescanEnabled:
                                dockerImageScanPolicies.rescanEnabled,
                            rescanMaxAgeHours:
                                dockerImageScanPolicies.rescanMaxAgeHours,
                            historyRetentionDays:
                                dockerImageScanPolicies.historyRetentionDays,
                            historyMaxEntriesPerImage:
                                dockerImageScanPolicies.historyMaxEntriesPerImage,
                            updatedAt: dockerImageScanPolicies.updatedAt,
                            updatedBy: dockerImageScanPolicies.updatedBy,
                        })
                        .from(dockerImageScanPolicies)
                        .where(eq(dockerImageScanPolicies.id, FLEET_POLICY_ID))
                        .limit(1)
                    const row = rows[0]
                    if (row === undefined) return null
                    return toImageScanPolicyRecord(row)
                }),
                (failure: StorageFailure) =>
                    isMissingRelationError(failure, [
                        'docker_image_scan_policies',
                    ]),
                () => Effect.succeed(null)
            )
            return missingTolerated ?? defaultImageScanPolicy()
        })
    }

    upsertImageScanPolicy(
        input: UpsertImageScanPolicyInput
    ): ReturnType<FleetOpsRepositoryShape['upsertImageScanPolicy']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* Effect.catchIf(
                storage(database, async (db) => {
                    const now = new Date()
                    const rows = await db
                        .insert(dockerImageScanPolicies)
                        .values({
                            id: FLEET_POLICY_ID,
                            rescanEnabled: input.rescanEnabled,
                            rescanMaxAgeHours: input.rescanMaxAgeHours,
                            historyRetentionDays: input.historyRetentionDays,
                            historyMaxEntriesPerImage:
                                input.historyMaxEntriesPerImage,
                            updatedBy: input.updatedBy,
                            updatedAt: now,
                        })
                        .onConflictDoUpdate({
                            target: dockerImageScanPolicies.id,
                            set: {
                                rescanEnabled: input.rescanEnabled,
                                rescanMaxAgeHours: input.rescanMaxAgeHours,
                                historyRetentionDays:
                                    input.historyRetentionDays,
                                historyMaxEntriesPerImage:
                                    input.historyMaxEntriesPerImage,
                                updatedBy: input.updatedBy,
                                updatedAt: now,
                            },
                        })
                        .returning({
                            rescanEnabled:
                                dockerImageScanPolicies.rescanEnabled,
                            rescanMaxAgeHours:
                                dockerImageScanPolicies.rescanMaxAgeHours,
                            historyRetentionDays:
                                dockerImageScanPolicies.historyRetentionDays,
                            historyMaxEntriesPerImage:
                                dockerImageScanPolicies.historyMaxEntriesPerImage,
                            updatedAt: dockerImageScanPolicies.updatedAt,
                            updatedBy: dockerImageScanPolicies.updatedBy,
                        })
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'The image scan policy upsert returned no row'
                        )
                    }
                    return toImageScanPolicyRecord(row)
                }),
                (failure: StorageFailure) =>
                    isMissingRelationError(failure, [
                        'docker_image_scan_policies',
                    ]),
                (failure) =>
                    Effect.fail(
                        new ImageScanTablesUnavailable(
                            `The image scan policy table is unavailable: ${reasonOf(failure)}`
                        )
                    )
            )
        })
    }

    imageScanRollupData(): ReturnType<
        FleetOpsRepositoryShape['imageScanRollupData']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* Effect.catchIf(
                storage(database, async (db) => {
                    const lifecycleRows = await db
                        .select({
                            imageIdentifierNormalized:
                                dockerImageSecurityLifecycle.imageIdentifierNormalized,
                            currentGeneration:
                                dockerImageSecurityLifecycle.currentGeneration,
                        })
                        .from(dockerImageSecurityLifecycle)
                        .where(
                            eq(
                                dockerImageSecurityLifecycle.lifecycleState,
                                'alive'
                            )
                        )
                    const identifiers = [
                        ...new Set(
                            lifecycleRows.map(
                                (row) => row.imageIdentifierNormalized
                            )
                        ),
                    ]
                    const scanRows =
                        identifiers.length === 0
                            ? []
                            : await db
                                  .select({
                                      imageIdentifierNormalized:
                                          dockerImageSecurityScans.imageIdentifierNormalized,
                                      imageGeneration:
                                          dockerImageSecurityScans.imageGeneration,
                                      scanStatus:
                                          dockerImageSecurityScans.scanStatus,
                                      vulnerabilities:
                                          dockerImageSecurityScans.vulnerabilities,
                                      scanSummary:
                                          dockerImageSecurityScans.scanSummary,
                                      lastUpdated:
                                          dockerImageSecurityScans.lastUpdated,
                                  })
                                  .from(dockerImageSecurityScans)
                                  .where(
                                      inArray(
                                          dockerImageSecurityScans.imageIdentifierNormalized,
                                          identifiers
                                      )
                                  )
                                  .orderBy(
                                      asc(
                                          dockerImageSecurityScans.imageIdentifierNormalized
                                      ),
                                      desc(
                                          dockerImageSecurityScans.imageGeneration
                                      ),
                                      desc(dockerImageSecurityScans.lastUpdated)
                                  )
                    const policyRows = await db
                        .select({
                            rescanEnabled:
                                dockerImageScanPolicies.rescanEnabled,
                            rescanMaxAgeHours:
                                dockerImageScanPolicies.rescanMaxAgeHours,
                            historyRetentionDays:
                                dockerImageScanPolicies.historyRetentionDays,
                            historyMaxEntriesPerImage:
                                dockerImageScanPolicies.historyMaxEntriesPerImage,
                            updatedAt: dockerImageScanPolicies.updatedAt,
                            updatedBy: dockerImageScanPolicies.updatedBy,
                        })
                        .from(dockerImageScanPolicies)
                        .where(eq(dockerImageScanPolicies.id, FLEET_POLICY_ID))
                        .limit(1)
                    const policyRow = policyRows[0]
                    return {
                        lifecycle: lifecycleRows,
                        scans: scanRows,
                        policy:
                            policyRow === undefined
                                ? defaultImageScanPolicy()
                                : toImageScanPolicyRecord(policyRow),
                    }
                }),
                (failure: StorageFailure) =>
                    isMissingRelationError(failure, SCAN_TABLE_NAMES),
                (failure) =>
                    Effect.fail(
                        new ImageScanTablesUnavailable(
                            `The image scan tables are unavailable: ${reasonOf(failure)}`
                        )
                    )
            )
        })
    }
}

export class FleetOpsRepository extends Context.Service<
    FleetOpsRepository,
    FleetOpsRepositoryShape
>()('bff/FleetOpsRepository') {
    static readonly live = FleetOpsRepositoryImpl
}
