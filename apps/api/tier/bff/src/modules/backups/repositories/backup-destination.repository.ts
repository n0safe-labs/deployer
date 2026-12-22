import { and, asc, eq, ne, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    backupDestinations,
    backupScheduleDestinationBindings,
    type BackupDestinationRow,
} from '@deployer/schema/global/platform/backup-destination'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type {
    BackupDestinationCredentialRecord,
    BackupDestinationListRecordInput,
    BackupDestinationPatch,
    BackupDestinationRecord,
    BackupDestinationRepositoryShape,
    BackupDestinationTestResultPatch,
    BackupScheduleDestinationBindingRecord,
    BackupScheduleDestinationCredential,
    BackupScheduleDestinationView,
    NewBackupDestinationInput,
} from '../backup-destinations.port'
import {
    parseBackupDestinationCredentials,
    serializeBackupDestinationCredentials,
} from '../backup-destinations.rules'

const destinationViewColumns = {
    id: backupDestinations.id,
    organizationId: backupDestinations.organizationId,
    name: backupDestinations.name,
    kind: backupDestinations.kind,
    endpoint: backupDestinations.endpoint,
    region: backupDestinations.region,
    bucket: backupDestinations.bucket,
    prefix: backupDestinations.prefix,
    forcePathStyle: backupDestinations.forcePathStyle,
    accessKeyId: backupDestinations.accessKeyId,
    mountPath: backupDestinations.mountPath,
    host: backupDestinations.host,
    port: backupDestinations.port,
    username: backupDestinations.username,
    remotePath: backupDestinations.remotePath,
    options: backupDestinations.options,
    hasCredential: sql<boolean>`${backupDestinations.credentialsSealed} IS NOT NULL`,
    status: backupDestinations.status,
    lastTestedAt: backupDestinations.lastTestedAt,
    lastTestResult: backupDestinations.lastTestResult,
    lastTestReason: backupDestinations.lastTestReason,
    createdBy: backupDestinations.createdBy,
    updatedBy: backupDestinations.updatedBy,
    rowVersion: backupDestinations.rowVersion,
    createdAt: backupDestinations.createdAt,
    updatedAt: backupDestinations.updatedAt,
}

type DestinationViewRow = Omit<BackupDestinationRow, 'credentialsSealed'> & {
    readonly hasCredential: boolean
}

const toRecord = (row: DestinationViewRow): BackupDestinationRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    kind: row.kind,
    endpoint: row.endpoint,
    region: row.region,
    bucket: row.bucket,
    prefix: row.prefix,
    forcePathStyle: row.forcePathStyle,
    accessKeyId: row.accessKeyId,
    mountPath: row.mountPath,
    host: row.host,
    port: row.port,
    username: row.username,
    remotePath: row.remotePath,
    options: row.options,
    hasCredential: row.hasCredential,
    status: row.status,
    lastTestedAt: row.lastTestedAt,
    lastTestResult: row.lastTestResult,
    lastTestReason: row.lastTestReason,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const clampLimit = (value: number | undefined, fallback: number): number => {
    if (value === undefined || !Number.isFinite(value)) return fallback
    return Math.min(Math.max(Math.trunc(value), 1), 200)
}

const patchValues = (patch: BackupDestinationPatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.kind === undefined ? {} : { kind: patch.kind }),
    ...(patch.endpoint === undefined ? {} : { endpoint: patch.endpoint }),
    ...(patch.region === undefined ? {} : { region: patch.region }),
    ...(patch.bucket === undefined ? {} : { bucket: patch.bucket }),
    ...(patch.prefix === undefined ? {} : { prefix: patch.prefix }),
    ...(patch.forcePathStyle === undefined
        ? {}
        : { forcePathStyle: patch.forcePathStyle }),
    ...(patch.accessKeyId === undefined
        ? {}
        : { accessKeyId: patch.accessKeyId }),
    ...(patch.mountPath === undefined ? {} : { mountPath: patch.mountPath }),
    ...(patch.host === undefined ? {} : { host: patch.host }),
    ...(patch.port === undefined ? {} : { port: patch.port }),
    ...(patch.username === undefined ? {} : { username: patch.username }),
    ...(patch.remotePath === undefined ? {} : { remotePath: patch.remotePath }),
    ...(patch.options === undefined ? {} : { options: patch.options }),
    ...(patch.credentials === undefined
        ? {}
        : {
              credentialsSealed: serializeBackupDestinationCredentials(
                  patch.credentials
              ),
          }),
    ...(patch.resetTest
        ? {
              status: 'untested' as const,
              lastTestedAt: null,
              lastTestResult: null,
              lastTestReason: null,
          }
        : {}),
    updatedBy: patch.updatedBy,
    updatedAt: new Date(),
})

/**
 * The managed backup destination store over the shared Postgres database.
 *
 * Credential discipline: every list/get projection selects
 * `credentials_sealed IS NOT NULL` as a boolean, never the sealed column.
 * Only `findDestinationCredentialById` and `readScheduleDestinationCredential`
 * select it (decrypted by the schema `encryptedText` codec), and their result
 * stops at the adapter test/upload call.
 */
export class BackupDestinationRepositoryImpl implements BackupDestinationRepositoryShape {
    listDestinations(
        input: BackupDestinationListRecordInput
    ): ReturnType<BackupDestinationRepositoryShape['listDestinations']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const conditions = [
                eq(backupDestinations.organizationId, input.organizationId),
            ]
            if (input.kind !== undefined) {
                conditions.push(eq(backupDestinations.kind, input.kind))
            }
            if (input.status !== undefined) {
                conditions.push(eq(backupDestinations.status, input.status))
            }
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select(destinationViewColumns)
                    .from(backupDestinations)
                    .where(and(...conditions))
                    .orderBy(
                        asc(backupDestinations.name),
                        asc(backupDestinations.id)
                    )
                    .limit(clampLimit(input.limit, 200))
                return rows.map((row) => toRecord(row as DestinationViewRow))
            })
        })
    }

    findDestinationById(
        id: string,
        organizationId: string
    ): ReturnType<BackupDestinationRepositoryShape['findDestinationById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select(destinationViewColumns)
                    .from(backupDestinations)
                    .where(
                        and(
                            eq(backupDestinations.id, id),
                            eq(
                                backupDestinations.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
                const row = rows[0]
                return row === undefined
                    ? null
                    : toRecord(row as DestinationViewRow)
            })
        })
    }

    findDestinationCredentialById(
        id: string,
        organizationId: string
    ): ReturnType<
        BackupDestinationRepositoryShape['findDestinationCredentialById']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        ...destinationViewColumns,
                        credentialsSealed: backupDestinations.credentialsSealed,
                    })
                    .from(backupDestinations)
                    .where(
                        and(
                            eq(backupDestinations.id, id),
                            eq(
                                backupDestinations.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
                const row = rows[0]
                if (row === undefined) return null
                const record: BackupDestinationCredentialRecord = {
                    ...toRecord(row as DestinationViewRow),
                    credentials: parseBackupDestinationCredentials(
                        (row as { readonly credentialsSealed?: string | null })
                            .credentialsSealed ?? null
                    ),
                }
                return record
            })
        })
    }

    findDestinationByName(
        organizationId: string,
        name: string,
        excludeId?: string
    ): ReturnType<BackupDestinationRepositoryShape['findDestinationByName']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const conditions = [
                eq(backupDestinations.organizationId, organizationId),
                eq(backupDestinations.name, name),
            ]
            if (excludeId !== undefined) {
                conditions.push(ne(backupDestinations.id, excludeId))
            }
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select(destinationViewColumns)
                    .from(backupDestinations)
                    .where(and(...conditions))
                    .limit(1)
                const row = rows[0]
                return row === undefined
                    ? null
                    : toRecord(row as DestinationViewRow)
            })
        })
    }

    insertDestination(
        input: NewBackupDestinationInput
    ): ReturnType<BackupDestinationRepositoryShape['insertDestination']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [inserted] = await db
                    .insert(backupDestinations)
                    .values({
                        organizationId: input.organizationId,
                        name: input.name,
                        kind: input.kind,
                        endpoint: input.endpoint,
                        region: input.region,
                        bucket: input.bucket,
                        prefix: input.prefix,
                        forcePathStyle: input.forcePathStyle,
                        accessKeyId: input.accessKeyId,
                        mountPath: input.mountPath,
                        host: input.host,
                        port: input.port,
                        username: input.username,
                        remotePath: input.remotePath,
                        options: input.options,
                        credentialsSealed:
                            serializeBackupDestinationCredentials(
                                input.credentials
                            ),
                        status: 'untested',
                        lastTestedAt: null,
                        lastTestResult: null,
                        lastTestReason: null,
                        createdBy: input.createdBy,
                        updatedBy: input.createdBy,
                        rowVersion: 1,
                    })
                    .returning({ id: backupDestinations.id })
                if (inserted === undefined) {
                    throw new Error('backup destination insert returned no row')
                }
                const rows = await db
                    .select(destinationViewColumns)
                    .from(backupDestinations)
                    .where(
                        and(
                            eq(backupDestinations.id, inserted.id),
                            eq(
                                backupDestinations.organizationId,
                                input.organizationId
                            )
                        )
                    )
                    .limit(1)
                const row = rows[0]
                if (row === undefined) {
                    throw new Error(
                        'backup destination insert projection returned no row'
                    )
                }
                return toRecord(row as DestinationViewRow)
            })
        })
    }

    updateDestination(
        input: Parameters<
            BackupDestinationRepositoryShape['updateDestination']
        >[0]
    ): ReturnType<BackupDestinationRepositoryShape['updateDestination']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const updated = await db
                    .update(backupDestinations)
                    .set({
                        ...patchValues(input.patch),
                        rowVersion: sql`${backupDestinations.rowVersion} + 1`,
                    })
                    .where(
                        and(
                            eq(backupDestinations.id, input.id),
                            eq(
                                backupDestinations.organizationId,
                                input.organizationId
                            ),
                            eq(
                                backupDestinations.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning({ id: backupDestinations.id })
                if (updated.length === 0) return null
                const rows = await db
                    .select(destinationViewColumns)
                    .from(backupDestinations)
                    .where(
                        and(
                            eq(backupDestinations.id, input.id),
                            eq(
                                backupDestinations.organizationId,
                                input.organizationId
                            )
                        )
                    )
                    .limit(1)
                const row = rows[0]
                return row === undefined
                    ? null
                    : toRecord(row as DestinationViewRow)
            })
        })
    }

    setDestinationTestResult(
        input: BackupDestinationTestResultPatch
    ): ReturnType<
        BackupDestinationRepositoryShape['setDestinationTestResult']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const updated = await db
                    .update(backupDestinations)
                    .set({
                        status: input.status,
                        lastTestedAt: input.testedAt,
                        lastTestResult: input.status,
                        lastTestReason: input.reason,
                        updatedBy: input.updatedBy,
                        updatedAt: input.testedAt,
                        rowVersion: sql`${backupDestinations.rowVersion} + 1`,
                    })
                    .where(
                        and(
                            eq(backupDestinations.id, input.id),
                            eq(
                                backupDestinations.organizationId,
                                input.organizationId
                            ),
                            eq(
                                backupDestinations.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning({ id: backupDestinations.id })
                if (updated.length === 0) return null
                const rows = await db
                    .select(destinationViewColumns)
                    .from(backupDestinations)
                    .where(
                        and(
                            eq(backupDestinations.id, input.id),
                            eq(
                                backupDestinations.organizationId,
                                input.organizationId
                            )
                        )
                    )
                    .limit(1)
                const row = rows[0]
                return row === undefined
                    ? null
                    : toRecord(row as DestinationViewRow)
            })
        })
    }

    deleteDestination(
        input: Parameters<
            BackupDestinationRepositoryShape['deleteDestination']
        >[0]
    ): ReturnType<BackupDestinationRepositoryShape['deleteDestination']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const conditions = [
                    eq(backupDestinations.id, input.id),
                    eq(backupDestinations.organizationId, input.organizationId),
                ]
                if (input.expectedRowVersion !== undefined) {
                    conditions.push(
                        eq(
                            backupDestinations.rowVersion,
                            input.expectedRowVersion
                        )
                    )
                }
                const deleted = await db
                    .delete(backupDestinations)
                    .where(and(...conditions))
                    .returning({ id: backupDestinations.id })
                return deleted.length > 0
            })
        })
    }

    readScheduleBinding(
        organizationId: string
    ): ReturnType<BackupDestinationRepositoryShape['readScheduleBinding']> {
        return Effect.gen({ self: this }, function* () {
            const database = yield* DatabasePort
            const binding = yield* storage(database, async (db) => {
                const rows = await db
                    .select()
                    .from(backupScheduleDestinationBindings)
                    .where(
                        and(
                            eq(
                                backupScheduleDestinationBindings.scheduleId,
                                'default'
                            ),
                            eq(
                                backupScheduleDestinationBindings.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
                return rows[0] ?? null
            })
            if (binding === null) return null
            const row = toBindingRecord(binding)
            const destination =
                row.destinationId === null
                    ? null
                    : yield* this.findDestinationById(
                          row.destinationId,
                          organizationId
                      )
            return { binding: row, destination }
        })
    }

    readScheduleDestinationCredential(): ReturnType<
        BackupDestinationRepositoryShape['readScheduleDestinationCredential']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const binding = yield* storage(database, async (db) => {
                const rows = await db
                    .select()
                    .from(backupScheduleDestinationBindings)
                    .where(
                        eq(
                            backupScheduleDestinationBindings.scheduleId,
                            'default'
                        )
                    )
                    .limit(1)
                return rows[0] ?? null
            })
            if (binding === null) return null
            const bindingRecord = toBindingRecord(binding)
            if (bindingRecord.destinationId === null) {
                return {
                    binding: bindingRecord,
                    destination: null,
                } satisfies BackupScheduleDestinationCredential
            }
            const destination = yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        ...destinationViewColumns,
                        credentialsSealed: backupDestinations.credentialsSealed,
                    })
                    .from(backupDestinations)
                    .where(
                        and(
                            eq(
                                backupDestinations.id,
                                bindingRecord.destinationId ?? ''
                            ),
                            eq(
                                backupDestinations.organizationId,
                                bindingRecord.organizationId
                            )
                        )
                    )
                    .limit(1)
                const row = rows[0]
                if (row === undefined) return null
                return {
                    ...toRecord(row as DestinationViewRow),
                    credentials: parseBackupDestinationCredentials(
                        (row as { readonly credentialsSealed?: string | null })
                            .credentialsSealed ?? null
                    ),
                } satisfies BackupDestinationCredentialRecord
            })
            return {
                binding: bindingRecord,
                destination,
            } satisfies BackupScheduleDestinationCredential
        })
    }

    upsertScheduleBinding(
        input: Parameters<
            BackupDestinationRepositoryShape['upsertScheduleBinding']
        >[0]
    ): ReturnType<BackupDestinationRepositoryShape['upsertScheduleBinding']> {
        return Effect.gen({ self: this }, function* () {
            const database = yield* DatabasePort
            const now = new Date()
            const row = yield* storage(database, async (db) => {
                const inserted = await db
                    .insert(backupScheduleDestinationBindings)
                    .values({
                        scheduleId: 'default',
                        organizationId: input.organizationId,
                        destinationId: input.destinationId,
                        updatedBy: input.updatedBy,
                        updatedAt: now,
                    })
                    .onConflictDoUpdate({
                        target: backupScheduleDestinationBindings.scheduleId,
                        set: {
                            organizationId: input.organizationId,
                            destinationId: input.destinationId,
                            updatedBy: input.updatedBy,
                            updatedAt: now,
                        },
                    })
                    .returning()
                const written = inserted[0]
                if (written === undefined) {
                    throw new Error(
                        'schedule destination binding upsert returned no row'
                    )
                }
                return toBindingRecord(written)
            })
            const destination = yield* this.findDestinationById(
                input.destinationId,
                input.organizationId
            )
            return {
                binding: row,
                destination,
            } satisfies BackupScheduleDestinationView
        })
    }

    clearScheduleBinding(
        input: Parameters<
            BackupDestinationRepositoryShape['clearScheduleBinding']
        >[0]
    ): ReturnType<BackupDestinationRepositoryShape['clearScheduleBinding']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .update(backupScheduleDestinationBindings)
                    .set({
                        destinationId: null,
                        updatedBy: input.updatedBy,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(
                                backupScheduleDestinationBindings.scheduleId,
                                'default'
                            ),
                            eq(
                                backupScheduleDestinationBindings.organizationId,
                                input.organizationId
                            )
                        )
                    )
                    .returning()
                const row = rows[0]
                return row === undefined
                    ? null
                    : ({
                          binding: toBindingRecord(row),
                          destination: null,
                      } satisfies BackupScheduleDestinationView)
            })
        })
    }
}

function toBindingRecord(
    row: typeof backupScheduleDestinationBindings.$inferSelect
): BackupScheduleDestinationBindingRecord {
    return {
        scheduleId: row.scheduleId,
        organizationId: row.organizationId,
        destinationId: row.destinationId,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}
