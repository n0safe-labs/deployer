import { and, asc, desc, eq, ne, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    databaseConnectorQueries,
    databaseConnectors,
    type DatabaseConnectorQueryRow,
    type DatabaseConnectorRow,
} from '@deployer/schema/global/platform/database-connector'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import {
    type ConnectorCredentialRecord,
    type ConnectorListRecordInput,
    type ConnectorPatch,
    type ConnectorQueryRecord,
    type ConnectorRecord,
    type ConnectorRepositoryShape,
    type ConnectorTestResultPatch,
    type NewConnectorInput,
    type NewConnectorQueryInput,
} from './connectors.port'

/**
 * The connector store over the shared Postgres database.
 *
 * Credential discipline: every read projection here selects
 * `password_sealed IS NOT NULL` as a boolean, never the sealed column itself.
 * Only `findConnectorCredentialById` selects `password_sealed`, and its result
 * stops at the service/driver call. Insert and update write the plaintext into
 * the `encryptedText` column so the schema codec seals it on the wire to
 * Postgres.
 */
const connectorViewColumns = {
    id: databaseConnectors.id,
    organizationId: databaseConnectors.organizationId,
    projectId: databaseConnectors.projectId,
    name: databaseConnectors.name,
    dialect: databaseConnectors.dialect,
    host: databaseConnectors.host,
    port: databaseConnectors.port,
    database: databaseConnectors.database,
    username: databaseConnectors.username,
    sslMode: databaseConnectors.sslMode,
    options: databaseConnectors.options,
    hasSecret: sql<boolean>`${databaseConnectors.passwordSealed} IS NOT NULL`,
    status: databaseConnectors.status,
    lastTestedAt: databaseConnectors.lastTestedAt,
    lastTestResult: databaseConnectors.lastTestResult,
    lastTestReason: databaseConnectors.lastTestReason,
    createdBy: databaseConnectors.createdBy,
    updatedBy: databaseConnectors.updatedBy,
    rowVersion: databaseConnectors.rowVersion,
    createdAt: databaseConnectors.createdAt,
    updatedAt: databaseConnectors.updatedAt,
}

type ConnectorViewRow = Omit<
    DatabaseConnectorRow,
    'passwordSealed' | 'lastTestResult'
> & {
    readonly hasSecret: boolean
    readonly lastTestResult: 'ok' | 'failed' | null
}

const toRecord = (row: ConnectorViewRow): ConnectorRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    projectId: row.projectId,
    name: row.name,
    dialect: row.dialect,
    host: row.host,
    port: row.port,
    database: row.database,
    username: row.username,
    sslMode: row.sslMode,
    options: row.options,
    hasSecret: row.hasSecret,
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

const toQueryRecord = (
    row: DatabaseConnectorQueryRow
): ConnectorQueryRecord => ({
    id: row.id,
    connectorId: row.connectorId,
    organizationId: row.organizationId,
    actorId: row.actorId,
    sqlText: row.sqlText,
    rowCount: row.rowCount,
    durationMs: row.durationMs,
    status: row.status,
    error: row.error,
    createdAt: row.createdAt,
})

const clampLimit = (value: number | undefined, fallback: number): number => {
    if (value === undefined || !Number.isFinite(value)) return fallback
    return Math.min(Math.max(Math.trunc(value), 1), 200)
}

const patchValues = (patch: ConnectorPatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.projectId === undefined ? {} : { projectId: patch.projectId }),
    ...(patch.dialect === undefined ? {} : { dialect: patch.dialect }),
    ...(patch.host === undefined ? {} : { host: patch.host }),
    ...(patch.port === undefined ? {} : { port: patch.port }),
    ...(patch.database === undefined ? {} : { database: patch.database }),
    ...(patch.username === undefined ? {} : { username: patch.username }),
    ...(patch.sslMode === undefined ? {} : { sslMode: patch.sslMode }),
    ...(patch.options === undefined ? {} : { options: patch.options }),
    ...(patch.password === undefined ? {} : { passwordSealed: patch.password }),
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

export class ConnectorRepositoryImpl implements ConnectorRepositoryShape {
    listConnectors(
        input: ConnectorListRecordInput
    ): ReturnType<ConnectorRepositoryShape['listConnectors']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const conditions = [
                eq(databaseConnectors.organizationId, input.organizationId),
            ]
            if (input.projectId !== undefined) {
                conditions.push(
                    eq(databaseConnectors.projectId, input.projectId)
                )
            }
            if (input.dialect !== undefined) {
                conditions.push(eq(databaseConnectors.dialect, input.dialect))
            }
            if (input.status !== undefined) {
                conditions.push(eq(databaseConnectors.status, input.status))
            }
            const rows = yield* storage(database, (db) =>
                db
                    .select(connectorViewColumns)
                    .from(databaseConnectors)
                    .where(and(...conditions))
                    .orderBy(
                        asc(databaseConnectors.name),
                        asc(databaseConnectors.id)
                    )
                    .limit(clampLimit(input.limit, 200))
            )
            return rows.map((row) => toRecord(row as ConnectorViewRow))
        })
    }

    findConnectorById(
        id: string,
        organizationId: string
    ): ReturnType<ConnectorRepositoryShape['findConnectorById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select(connectorViewColumns)
                    .from(databaseConnectors)
                    .where(
                        and(
                            eq(databaseConnectors.id, id),
                            eq(
                                databaseConnectors.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
            )
            const row = rows[0]
            return row === undefined ? null : toRecord(row)
        })
    }

    findConnectorCredentialById(
        id: string,
        organizationId: string
    ): ReturnType<ConnectorRepositoryShape['findConnectorCredentialById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select({
                        ...connectorViewColumns,
                        passwordSealed: databaseConnectors.passwordSealed,
                    })
                    .from(databaseConnectors)
                    .where(
                        and(
                            eq(databaseConnectors.id, id),
                            eq(
                                databaseConnectors.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
            )
            const row = rows[0]
            if (row === undefined) return null
            const password = row.passwordSealed ?? null
            const record: ConnectorCredentialRecord = {
                ...toRecord(row),
                password,
            }
            return record
        })
    }

    findConnectorByName(
        organizationId: string,
        name: string,
        excludeId?: string
    ): ReturnType<ConnectorRepositoryShape['findConnectorByName']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const conditions = [
                eq(databaseConnectors.organizationId, organizationId),
                eq(databaseConnectors.name, name),
            ]
            if (excludeId !== undefined) {
                conditions.push(ne(databaseConnectors.id, excludeId))
            }
            const rows = yield* storage(database, (db) =>
                db
                    .select(connectorViewColumns)
                    .from(databaseConnectors)
                    .where(and(...conditions))
                    .limit(1)
            )
            const row = rows[0]
            return row === undefined ? null : toRecord(row)
        })
    }

    insertConnector(
        input: NewConnectorInput
    ): ReturnType<ConnectorRepositoryShape['insertConnector']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, async (db) => {
                const [inserted] = await db
                    .insert(databaseConnectors)
                    .values({
                        organizationId: input.organizationId,
                        projectId: input.projectId,
                        name: input.name,
                        dialect: input.dialect,
                        host: input.host,
                        port: input.port,
                        database: input.database,
                        username: input.username,
                        sslMode: input.sslMode,
                        options: input.options,
                        passwordSealed: input.password,
                        status: 'untested',
                        lastTestedAt: null,
                        lastTestResult: null,
                        lastTestReason: null,
                        createdBy: input.createdBy,
                        updatedBy: input.createdBy,
                        rowVersion: 1,
                    })
                    .returning({ id: databaseConnectors.id })
                if (inserted === undefined) {
                    throw new Error('connector insert returned no row')
                }
                const [projected] = await db
                    .select(connectorViewColumns)
                    .from(databaseConnectors)
                    .where(
                        and(
                            eq(databaseConnectors.id, inserted.id),
                            eq(
                                databaseConnectors.organizationId,
                                input.organizationId
                            )
                        )
                    )
                    .limit(1)
                if (projected === undefined) {
                    throw new Error('inserted connector could not be read back')
                }
                return projected
            })
            return toRecord(row)
        })
    }

    updateConnector(input: {
        readonly id: string
        readonly organizationId: string
        readonly expectedRowVersion: number
        readonly patch: ConnectorPatch
    }): ReturnType<ConnectorRepositoryShape['updateConnector']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, async (db) => {
                const updated = await db
                    .update(databaseConnectors)
                    .set({
                        ...patchValues(input.patch),
                        rowVersion: sql`${databaseConnectors.rowVersion} + 1`,
                    })
                    .where(
                        and(
                            eq(databaseConnectors.id, input.id),
                            eq(
                                databaseConnectors.organizationId,
                                input.organizationId
                            ),
                            eq(
                                databaseConnectors.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning({ id: databaseConnectors.id })
                if (updated.length === 0) return null
                const [projected] = await db
                    .select(connectorViewColumns)
                    .from(databaseConnectors)
                    .where(
                        and(
                            eq(databaseConnectors.id, input.id),
                            eq(
                                databaseConnectors.organizationId,
                                input.organizationId
                            )
                        )
                    )
                    .limit(1)
                return projected ?? null
            })
            return row === null ? null : toRecord(row)
        })
    }

    setConnectorTestResult(
        input: ConnectorTestResultPatch
    ): ReturnType<ConnectorRepositoryShape['setConnectorTestResult']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, async (db) => {
                const updated = await db
                    .update(databaseConnectors)
                    .set({
                        status: input.status,
                        lastTestedAt: input.testedAt,
                        lastTestResult: input.status,
                        lastTestReason: input.reason,
                        updatedBy: input.updatedBy,
                        updatedAt: input.testedAt,
                        rowVersion: sql`${databaseConnectors.rowVersion} + 1`,
                    })
                    .where(
                        and(
                            eq(databaseConnectors.id, input.id),
                            eq(
                                databaseConnectors.organizationId,
                                input.organizationId
                            ),
                            eq(
                                databaseConnectors.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning({ id: databaseConnectors.id })
                if (updated.length === 0) return null
                const [projected] = await db
                    .select(connectorViewColumns)
                    .from(databaseConnectors)
                    .where(
                        and(
                            eq(databaseConnectors.id, input.id),
                            eq(
                                databaseConnectors.organizationId,
                                input.organizationId
                            )
                        )
                    )
                    .limit(1)
                return projected ?? null
            })
            return row === null ? null : toRecord(row)
        })
    }

    deleteConnector(input: {
        readonly id: string
        readonly organizationId: string
        readonly expectedRowVersion?: number
    }): ReturnType<ConnectorRepositoryShape['deleteConnector']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const conditions = [
                eq(databaseConnectors.id, input.id),
                eq(databaseConnectors.organizationId, input.organizationId),
            ]
            if (input.expectedRowVersion !== undefined) {
                conditions.push(
                    eq(databaseConnectors.rowVersion, input.expectedRowVersion)
                )
            }
            const deleted = yield* storage(database, (db) =>
                db
                    .delete(databaseConnectors)
                    .where(and(...conditions))
                    .returning({ id: databaseConnectors.id })
            )
            return deleted.length > 0
        })
    }

    insertQueryHistory(
        input: NewConnectorQueryInput
    ): ReturnType<ConnectorRepositoryShape['insertQueryHistory']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(databaseConnectorQueries)
                    .values({
                        connectorId: input.connectorId,
                        organizationId: input.organizationId,
                        actorId: input.actorId,
                        sqlText: input.sqlText,
                        rowCount: input.rowCount,
                        durationMs: input.durationMs,
                        status: input.status,
                        error: input.error,
                    })
                    .returning()
            )
            if (row === undefined) {
                throw new Error('query history insert returned no row')
            }
            return toQueryRecord(row)
        })
    }

    listQueryHistory(input: {
        readonly connectorId: string
        readonly organizationId: string
        readonly limit: number
    }): ReturnType<ConnectorRepositoryShape['listQueryHistory']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(databaseConnectorQueries)
                    .where(
                        and(
                            eq(
                                databaseConnectorQueries.connectorId,
                                input.connectorId
                            ),
                            eq(
                                databaseConnectorQueries.organizationId,
                                input.organizationId
                            )
                        )
                    )
                    .orderBy(
                        desc(databaseConnectorQueries.createdAt),
                        desc(databaseConnectorQueries.id)
                    )
                    .limit(clampLimit(input.limit, 50))
            )
            return rows.map(toQueryRecord)
        })
    }
}
