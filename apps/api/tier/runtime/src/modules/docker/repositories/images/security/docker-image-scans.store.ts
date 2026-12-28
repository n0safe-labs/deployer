import { and, desc, eq, inArray, lt, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    dockerImageSecurityScanHistory,
    dockerImageSecurityScans,
} from '@deployer/schema/global/runtime/docker-security-scan'
import {
    decodeKeysetCursor,
    encodeKeysetCursor,
} from '@deployer/shared/core/utils/keyset-cursor.utils'

import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { deriveScanStatus } from './docker-image-scanner/docker-image-scanner.types'
import { tolerateMissingScanTable } from './tolerate-missing-scan-table/tolerate-missing-scan-table'

import type { RawImageSecurityScan } from './docker-image-scanner/docker-image-scanner.types'
import type { PersistedScanRow } from './scan-storage/scan-storage'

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

export type DockerImageScansStoreShape = {
    /** The newest stored scan for any of these identifiers (highest generation, then latest update), or null. */
    readonly findLatest: (
        identifiers: readonly string[]
    ) => Effect.Effect<PersistedScanRow | null, StorageFailure, DatabasePort>
    /** When this generation was last scanned, or null when it never was. */
    readonly lastUpdated: (
        identifier: string,
        generation: number
    ) => Effect.Effect<Date | null, StorageFailure, DatabasePort>
    /** Stored history for one image, newest first, with a keyset cursor; an empty page when the table does not exist. */
    readonly history: (
        input: ScanHistoryInput
    ) => Effect.Effect<ScanHistoryPage, StorageFailure, DatabasePort>
    /** Keep the scan in the history (once per content hash) and as the generation's current scan. */
    readonly save: (
        input: SaveScanInput
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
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
                : Effect.gen(function* () {
                      const database = yield* DatabasePort
                      const rows = yield* storage(database, (db) =>
                          db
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
                      )
                      return rows[0] ?? null
                  }).pipe(tolerateMissingScanTable(null))

        lastUpdated = (identifier: string, generation: number) =>
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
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
                )
                return rows[0]?.lastUpdated ?? null
            }).pipe(tolerateMissingScanTable(null))

        history = (input: ScanHistoryInput) =>
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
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

                        const rows = yield* db
                            .select({
                                id: dockerImageSecurityScanHistory.id,
                                imageId:
                                    dockerImageSecurityScanHistory.imageId,
                                scanHash:
                                    dockerImageSecurityScanHistory.scanHash,
                                scanStatus:
                                    dockerImageSecurityScanHistory.scanStatus,
                                scannedAt:
                                    dockerImageSecurityScanHistory.createdAt,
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
                                    cursorInstant !== null &&
                                    usableCursor !== null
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
                )
            }).pipe(tolerateMissingScanTable({ items: [], nextCursor: null }))

        save = (input: SaveScanInput) =>
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const now = new Date()
                        const { scan } = input
                        const scanStatus = deriveScanStatus(
                            scan.scanSummary.scanners
                        )

                        yield* db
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
                                target: [
                                    dockerImageSecurityScanHistory.scanHash,
                                ],
                            })

                        yield* db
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
                ).pipe(Effect.asVoid)
            }).pipe(tolerateMissingScanTable(undefined))
    }
}
