import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import {
    dockerImageScanPolicies,
    dockerImageSecurityScanHistory,
    dockerImageSecurityScans,
} from '@deployer/schema/global/runtime/docker-security-scan'
import {
    decodeKeysetCursor,
    encodeKeysetCursor,
} from '@deployer/shared/core/utils/keyset-cursor.utils'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'

import { deriveScanStatus } from './docker-image-scanner/docker-image-scanner.types'
import { planHistoryPrune } from './scan-storage/scan-history-prune'
import { tolerateMissingScanTable } from './tolerate-missing-scan-table/tolerate-missing-scan-table'

import type { RawImageSecurityScan } from './docker-image-scanner/docker-image-scanner.types'
import type { HistoryPruneInput } from './scan-storage/scan-history-prune'
import type { PersistedScanRow } from './scan-storage/scan-storage'

type DbRequirements = RuntimeDb | RuntimeDatabasePort

export type SaveScanInput = {
    readonly imageId: string
    readonly imageIdentifierNormalized: string
    readonly imageGeneration: number
    readonly scanHash: string
    readonly scan: RawImageSecurityScan
}

export type ScanHistoryInput = {
    readonly imageId: string
    readonly limit: number
    /** Opaque keyset cursor from the previous page. */
    readonly cursor?: string
}

export type ScanHistoryRow = {
    readonly id: string
    readonly imageId: string
    readonly scanHash: string
    readonly scanStatus: 'completed' | 'error'
    /** The history row's `created_at`: when the runtime stored it. */
    readonly scannedAt: Date
    readonly scanSummary: Record<string, unknown>
    readonly vulnerabilities: unknown
}

export type ScanHistoryPage = {
    readonly items: ScanHistoryRow[]
    readonly nextCursor: string | null
}

/** F04: the image-scan lifecycle policy the runtime reads from `docker_image_scan_policies`. */
export type ImageScanPolicy = {
    readonly rescanEnabled: boolean
    readonly rescanMaxAgeHours: number
    readonly historyRetentionDays: number
    readonly historyMaxEntriesPerImage: number
    readonly updatedBy: string | null
    readonly updatedAt: Date | null
}

export const DEFAULT_IMAGE_SCAN_POLICY: ImageScanPolicy = {
    rescanEnabled: true,
    rescanMaxAgeHours: 168,
    historyRetentionDays: 30,
    historyMaxEntriesPerImage: 50,
    updatedBy: null,
    updatedAt: null,
}

export const IMAGE_SCAN_POLICY_BOUNDS = {
    rescanMaxAgeHours: { min: 1, max: 8760 },
    historyRetentionDays: { min: 1, max: 3650 },
    historyMaxEntriesPerImage: { min: 1, max: 1000 },
} as const

function sanitizeBoundedInteger(
    value: unknown,
    bounds: { readonly min: number; readonly max: number },
    fallback: number
): number {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= bounds.min &&
        value <= bounds.max
        ? value
        : fallback
}

/** Normalise a stored policy row (or its absence) to bounded, non-null policy values. */
export function sanitizeImageScanPolicy(
    row:
        | {
              readonly rescanEnabled?: unknown
              readonly rescanMaxAgeHours?: unknown
              readonly historyRetentionDays?: unknown
              readonly historyMaxEntriesPerImage?: unknown
              readonly updatedBy?: unknown
              readonly updatedAt?: unknown
          }
        | null
        | undefined
): ImageScanPolicy {
    if (row == null) {
        return DEFAULT_IMAGE_SCAN_POLICY
    }

    return {
        rescanEnabled:
            typeof row.rescanEnabled === 'boolean'
                ? row.rescanEnabled
                : DEFAULT_IMAGE_SCAN_POLICY.rescanEnabled,
        rescanMaxAgeHours: sanitizeBoundedInteger(
            row.rescanMaxAgeHours,
            IMAGE_SCAN_POLICY_BOUNDS.rescanMaxAgeHours,
            DEFAULT_IMAGE_SCAN_POLICY.rescanMaxAgeHours
        ),
        historyRetentionDays: sanitizeBoundedInteger(
            row.historyRetentionDays,
            IMAGE_SCAN_POLICY_BOUNDS.historyRetentionDays,
            DEFAULT_IMAGE_SCAN_POLICY.historyRetentionDays
        ),
        historyMaxEntriesPerImage: sanitizeBoundedInteger(
            row.historyMaxEntriesPerImage,
            IMAGE_SCAN_POLICY_BOUNDS.historyMaxEntriesPerImage,
            DEFAULT_IMAGE_SCAN_POLICY.historyMaxEntriesPerImage
        ),
        updatedBy: typeof row.updatedBy === 'string' ? row.updatedBy : null,
        updatedAt: row.updatedAt instanceof Date ? row.updatedAt : null,
    }
}

export type DockerImageScansStoreShape = {
    /** The newest stored scan for any of these identifiers (highest generation, then latest update), or null. */
    readonly findLatest: (
        identifiers: readonly string[]
    ) => Effect.Effect<PersistedScanRow | null, DbError, DbRequirements>
    /** When this generation was last scanned, or null when it never was. */
    readonly lastUpdated: (
        identifier: string,
        generation: number
    ) => Effect.Effect<Date | null, DbError, DbRequirements>
    /** Stored history for one image, newest first, with a keyset cursor; an empty page when the table does not exist. */
    readonly history: (
        input: ScanHistoryInput
    ) => Effect.Effect<ScanHistoryPage, DbError, DbRequirements>
    /** Keep the scan in the history (once per content hash) and as the generation's current scan. */
    readonly save: (
        input: SaveScanInput
    ) => Effect.Effect<void, DbError, DbRequirements>
    /** The persisted `fleet` policy, or safe defaults when absent or the table is missing. */
    readonly readPolicy: () => Effect.Effect<
        ImageScanPolicy,
        DbError,
        DbRequirements
    >
    /** Delete expired history and per-image overflow; returns the total deleted row count. */
    readonly pruneHistory: (
        input: HistoryPruneInput
    ) => Effect.Effect<number, DbError, DbRequirements>
}

/** Stored image security scans; a constant that reads the database from the Effect context when it runs. */
export class DockerImageScansStore extends Context.Service<
    DockerImageScansStore,
    DockerImageScansStoreShape
>()('runtime/DockerImageScansStore') {
    static readonly live = class DockerImageScansStoreImpl implements DockerImageScansStoreShape {
        findLatest = (identifiers: readonly string[]) =>
            identifiers.length === 0
                ? Effect.succeed(null)
                : Effect.flatMap(RuntimeDb, (database) =>
                      database.use(async (db) => {
                          const rows = await db
                              .select({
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
                                      [...identifiers]
                                  )
                              )
                              .orderBy(
                                  desc(
                                      dockerImageSecurityScans.imageGeneration
                                  ),
                                  desc(dockerImageSecurityScans.lastUpdated)
                              )
                              .limit(1)
                          return rows[0] ?? null
                      })
                  ).pipe(tolerateMissingScanTable(null))

        lastUpdated = (identifier: string, generation: number) =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use(async (db) => {
                    const rows = await db
                        .select({
                            lastUpdated: dockerImageSecurityScans.lastUpdated,
                        })
                        .from(dockerImageSecurityScans)
                        .where(
                            and(
                                eq(
                                    dockerImageSecurityScans.imageIdentifierNormalized,
                                    identifier
                                ),
                                eq(
                                    dockerImageSecurityScans.imageGeneration,
                                    generation
                                )
                            )
                        )
                        .limit(1)
                    return rows[0]?.lastUpdated ?? null
                })
            ).pipe(tolerateMissingScanTable(null))

        history = (input: ScanHistoryInput) =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use(async (db) => {
                    const cursor = decodeKeysetCursor(input.cursor)
                    const usableCursor =
                        cursor?.sortBy === 'createdAt' ? cursor : null
                    const cursorDate =
                        usableCursor === null
                            ? null
                            : new Date(usableCursor.value)
                    const cursorInstant =
                        cursorDate !== null &&
                        !Number.isNaN(cursorDate.getTime())
                            ? cursorDate
                            : null

                    const rows = await db
                        .select({
                            id: dockerImageSecurityScanHistory.id,
                            imageId: dockerImageSecurityScanHistory.imageId,
                            scanHash: dockerImageSecurityScanHistory.scanHash,
                            scanStatus:
                                dockerImageSecurityScanHistory.scanStatus,
                            scannedAt: dockerImageSecurityScanHistory.createdAt,
                            scanSummary:
                                dockerImageSecurityScanHistory.scanSummary,
                            vulnerabilities:
                                dockerImageSecurityScanHistory.vulnerabilities,
                        })
                        .from(dockerImageSecurityScanHistory)
                        .where(
                            and(
                                eq(
                                    dockerImageSecurityScanHistory.imageId,
                                    input.imageId
                                ),
                                cursorInstant !== null && usableCursor !== null
                                    ? or(
                                          lt(
                                              dockerImageSecurityScanHistory.createdAt,
                                              cursorInstant
                                          ),
                                          and(
                                              eq(
                                                  dockerImageSecurityScanHistory.createdAt,
                                                  cursorInstant
                                              ),
                                              lt(
                                                  dockerImageSecurityScanHistory.id,
                                                  usableCursor.id
                                              )
                                          )
                                      )
                                    : undefined
                            )
                        )
                        .orderBy(
                            desc(dockerImageSecurityScanHistory.createdAt),
                            desc(dockerImageSecurityScanHistory.id)
                        )
                        .limit(input.limit + 1)

                    const page = rows.slice(0, input.limit)
                    const last = page[page.length - 1]

                    return {
                        items: page,
                        nextCursor:
                            rows.length > input.limit && last !== undefined
                                ? encodeKeysetCursor({
                                      sortBy: 'createdAt',
                                      value: last.scannedAt.toISOString(),
                                      id: last.id,
                                  })
                                : null,
                    }
                })
            ).pipe(tolerateMissingScanTable({ items: [], nextCursor: null }))

        save = (input: SaveScanInput) =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use(async (db) => {
                    const now = new Date()
                    const { scan } = input
                    const scanStatus = deriveScanStatus(
                        scan.scanSummary.scanners
                    )

                    await db
                        .insert(dockerImageSecurityScanHistory)
                        .values({
                            imageId: input.imageId,
                            imageIdentifierNormalized:
                                input.imageIdentifierNormalized,
                            imageGeneration: input.imageGeneration,
                            scanHash: input.scanHash,
                            vulnerabilities: scan.vulnerabilities,
                            scanSummary: scan.scanSummary,
                            scanStatus,
                            createdAt: now,
                        })
                        .onConflictDoNothing({
                            target: [dockerImageSecurityScanHistory.scanHash],
                        })

                    await db
                        .insert(dockerImageSecurityScans)
                        .values({
                            imageId: input.imageId,
                            imageIdentifierNormalized:
                                input.imageIdentifierNormalized,
                            imageGeneration: input.imageGeneration,
                            vulnerabilities: scan.vulnerabilities,
                            scanSummary: scan.scanSummary,
                            scanStatus,
                            lastUpdated: now,
                            updatedAt: now,
                        })
                        .onConflictDoUpdate({
                            target: [
                                dockerImageSecurityScans.imageIdentifierNormalized,
                                dockerImageSecurityScans.imageGeneration,
                            ],
                            set: {
                                imageId: input.imageId,
                                imageGeneration: input.imageGeneration,
                                vulnerabilities: scan.vulnerabilities,
                                scanSummary: scan.scanSummary,
                                scanStatus,
                                lastUpdated: now,
                                updatedAt: now,
                            },
                        })
                })
            ).pipe(tolerateMissingScanTable(undefined))

        readPolicy = () =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(dockerImageScanPolicies)
                        .where(eq(dockerImageScanPolicies.id, 'fleet'))
                        .limit(1)
                    return sanitizeImageScanPolicy(rows[0] ?? null)
                })
            ).pipe(tolerateMissingScanTable(DEFAULT_IMAGE_SCAN_POLICY))

        pruneHistory = (input: HistoryPruneInput) =>
            Effect.flatMap(RuntimeDb, (database) =>
                database.use(async (db) => {
                    const { cutoff, maxEntriesPerImage } =
                        planHistoryPrune(input)

                    const expired = await db
                        .delete(dockerImageSecurityScanHistory)
                        .where(
                            lt(dockerImageSecurityScanHistory.createdAt, cutoff)
                        )
                        .returning({ id: dockerImageSecurityScanHistory.id })

                    const ranked = db
                        .select({
                            id: dockerImageSecurityScanHistory.id,
                            rank: sql<number>`row_number() over (
                                partition by ${dockerImageSecurityScanHistory.imageIdentifierNormalized}
                                order by ${dockerImageSecurityScanHistory.createdAt} desc, ${dockerImageSecurityScanHistory.id} desc
                            )`.as('scan_rank'),
                        })
                        .from(dockerImageSecurityScanHistory)
                        .as('ranked_scan_history')

                    const overflow = await db
                        .delete(dockerImageSecurityScanHistory)
                        .where(
                            inArray(
                                dockerImageSecurityScanHistory.id,
                                db
                                    .select({ id: ranked.id })
                                    .from(ranked)
                                    .where(
                                        sql`${ranked.rank} > ${maxEntriesPerImage}`
                                    )
                            )
                        )
                        .returning({ id: dockerImageSecurityScanHistory.id })

                    return expired.length + overflow.length
                })
            ).pipe(tolerateMissingScanTable(0))
    }
}
