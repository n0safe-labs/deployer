import { Context, Effect } from 'effect'

import type {
    ConnectorsConnector,
    ConnectorsCreate,
    ConnectorsDeleteQuery,
    ConnectorsHistory,
    ConnectorsHistoryItem,
    ConnectorsHistoryQuery,
    ConnectorsList,
    ConnectorsListQuery,
    ConnectorsQueryInput,
    ConnectorsQueryResult,
    ConnectorsTest,
    ConnectorsUpdate,
} from '@deployer/bff-contracts/modules/connectors/connectors'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    DatabaseConnectorDriverUnavailableError,
    DatabaseConnectorInvalidError,
    DatabaseConnectorNameTakenError,
    DatabaseConnectorNotFoundError,
    DatabaseConnectorQueryFailedError,
    DatabaseConnectorQueryInvalidError,
    DatabaseConnectorQueryNotReadOnlyError,
    DatabaseConnectorStaleError,
    DatabaseConnectorTestFailedError,
} from '../connectors.errors'
import {
    ConnectorDriverPort,
    ConnectorRepository,
    type ConnectorConnection,
    type ConnectorCredentialRecord,
    type ConnectorPatch,
    type ConnectorRecord,
    type ConnectorQueryRecord,
} from '../connectors.port'
import {
    CONNECTOR_TEST_TIMEOUT_MS,
    boundConnectorReason,
    connectorServerLabel,
    redactSqlForHistory,
    resolveQueryLimits,
    sanitizeConnectorError,
    validateConnectorConfig,
    validateReadOnlySql,
} from '../connectors.rules'

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

/** Map a read record to the secret-free contract view. */
export function toConnectorView(record: ConnectorRecord): ConnectorsConnector {
    return {
        id: record.id,
        organizationId: record.organizationId,
        projectId: record.projectId,
        name: record.name,
        dialect: record.dialect,
        host: record.host,
        port: record.port,
        database: record.database,
        username: record.username,
        sslMode: record.sslMode,
        options: { ...record.options },
        hasSecret: record.hasSecret,
        status: record.status,
        lastTestedAt: iso(record.lastTestedAt),
        lastTestResult:
            record.lastTestResult === null
                ? null
                : {
                      status: record.lastTestResult,
                      reason: record.lastTestReason,
                  },
        createdBy: record.createdBy,
        updatedBy: record.updatedBy,
        rowVersion: record.rowVersion,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

const toHistoryItem = (
    record: ConnectorQueryRecord
): ConnectorsHistoryItem => ({
    id: record.id,
    connectorId: record.connectorId,
    organizationId: record.organizationId,
    actorId: record.actorId,
    sql: record.sqlText,
    rowCount: record.rowCount,
    durationMs: record.durationMs,
    status: record.status,
    error: record.error,
    createdAt: record.createdAt.toISOString(),
})

const toConnection = (
    credential: ConnectorCredentialRecord
): ConnectorConnection => ({
    dialect: credential.dialect,
    host: credential.host,
    port: credential.port,
    database: credential.database,
    username: credential.username,
    password: credential.password,
    sslMode: credential.sslMode,
    options: { ...credential.options },
})

const sameJson = (left: unknown, right: unknown): boolean =>
    JSON.stringify(left) === JSON.stringify(right)

const deriveColumns = (rows: readonly Record<string, unknown>[]): string[] => {
    const columns: string[] = []
    const seen = new Set<string>()
    for (const row of rows) {
        for (const key of Object.keys(row)) {
            if (seen.has(key)) continue
            seen.add(key)
            columns.push(key)
        }
    }
    return columns
}

export type ConnectorsServiceShape = {
    readonly list: (
        query?: ConnectorsListQuery
    ) => Effect.Effect<
        ConnectorsList,
        unknown,
        ConnectorRepository | DatabasePort
    >
    readonly get: (
        id: string
    ) => Effect.Effect<
        ConnectorsConnector,
        unknown,
        ConnectorRepository | DatabasePort
    >
    readonly create: (
        actorId: string,
        input: ConnectorsCreate
    ) => Effect.Effect<
        ConnectorsConnector,
        unknown,
        ConnectorRepository | DatabasePort
    >
    readonly update: (
        actorId: string,
        id: string,
        input: ConnectorsUpdate
    ) => Effect.Effect<
        ConnectorsConnector,
        unknown,
        ConnectorRepository | DatabasePort
    >
    readonly remove: (
        actorId: string,
        id: string,
        query?: ConnectorsDeleteQuery
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        ConnectorRepository | DatabasePort
    >
    readonly test: (
        actorId: string,
        id: string
    ) => Effect.Effect<
        ConnectorsTest,
        unknown,
        ConnectorRepository | ConnectorDriverPort | DatabasePort
    >
    readonly query: (
        actorId: string,
        id: string,
        input: ConnectorsQueryInput
    ) => Effect.Effect<
        ConnectorsQueryResult,
        unknown,
        ConnectorRepository | ConnectorDriverPort | DatabasePort
    >
    readonly history: (
        id: string,
        query?: ConnectorsHistoryQuery
    ) => Effect.Effect<
        ConnectorsHistory,
        unknown,
        ConnectorRepository | DatabasePort
    >
}

class ConnectorsServiceImpl implements ConnectorsServiceShape {
    list(
        query: ConnectorsListQuery = {}
    ): ReturnType<ConnectorsServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* ConnectorRepository
            const rows = yield* repository.listConnectors({
                organizationId: currentOrganizationId(),
                ...(query.projectId === undefined
                    ? {}
                    : { projectId: query.projectId }),
                ...(query.dialect === undefined
                    ? {}
                    : { dialect: query.dialect }),
                ...(query.status === undefined ? {} : { status: query.status }),
                ...(query.limit === undefined ? {} : { limit: query.limit }),
            })
            return { items: rows.map(toConnectorView) }
        })
    }

    get(id: string): ReturnType<ConnectorsServiceShape['get']> {
        return Effect.gen(function* () {
            const repository = yield* ConnectorRepository
            const record = yield* repository.findConnectorById(
                id,
                currentOrganizationId()
            )
            if (record === null) {
                return yield* new DatabaseConnectorNotFoundError({
                    connectorId: id,
                })
            }
            return toConnectorView(record)
        })
    }

    create(
        actorId: string,
        input: ConnectorsCreate
    ): ReturnType<ConnectorsServiceShape['create']> {
        return Effect.gen(function* () {
            const repository = yield* ConnectorRepository
            const organizationId = currentOrganizationId()
            const name = input.name.trim()
            const validated = validateConnectorConfig({
                dialect: input.dialect,
                host: input.host ?? null,
                port: input.port ?? null,
                database: input.database,
                username: input.username ?? null,
                password: input.password ?? null,
                sslMode: input.sslMode ?? null,
                options: input.options,
                hasExistingSecret: false,
            })
            if (!validated.ok) {
                return yield* new DatabaseConnectorInvalidError({
                    reason: validated.reason,
                })
            }
            const existing = yield* repository.findConnectorByName(
                organizationId,
                name
            )
            if (existing !== null) {
                return yield* new DatabaseConnectorNameTakenError({ name })
            }
            const record = yield* repository.insertConnector({
                organizationId,
                projectId: input.projectId ?? null,
                name,
                dialect: validated.fields.dialect,
                host: validated.fields.host,
                port: validated.fields.port,
                database: validated.fields.database,
                username: validated.fields.username,
                sslMode: validated.fields.sslMode,
                options: validated.fields.options,
                password: validated.password,
                createdBy: actorId,
            })
            return toConnectorView(record)
        })
    }

    update(
        actorId: string,
        id: string,
        input: ConnectorsUpdate
    ): ReturnType<ConnectorsServiceShape['update']> {
        return Effect.gen(function* () {
            const repository = yield* ConnectorRepository
            const organizationId = currentOrganizationId()
            const current = yield* repository.findConnectorById(
                id,
                organizationId
            )
            if (current === null) {
                return yield* new DatabaseConnectorNotFoundError({
                    connectorId: id,
                })
            }
            if (input.rowVersion !== current.rowVersion) {
                return yield* new DatabaseConnectorStaleError({
                    connectorId: id,
                    expectedRowVersion: input.rowVersion,
                })
            }
            const validated = validateConnectorConfig({
                dialect: input.dialect ?? current.dialect,
                host: input.host !== undefined ? input.host : current.host,
                port: input.port !== undefined ? input.port : current.port,
                database: input.database ?? current.database,
                username:
                    input.username !== undefined
                        ? input.username
                        : current.username,
                password: input.password ?? null,
                sslMode: input.sslMode ?? current.sslMode,
                options: input.options ?? current.options,
                hasExistingSecret: current.hasSecret,
            })
            if (!validated.ok) {
                return yield* new DatabaseConnectorInvalidError({
                    reason: validated.reason,
                })
            }
            const name =
                input.name === undefined ? current.name : input.name.trim()
            if (name !== current.name) {
                const existing = yield* repository.findConnectorByName(
                    organizationId,
                    name,
                    id
                )
                if (existing !== null) {
                    return yield* new DatabaseConnectorNameTakenError({ name })
                }
            }
            const connectionChanged =
                validated.password !== null ||
                validated.fields.dialect !== current.dialect ||
                validated.fields.host !== current.host ||
                validated.fields.port !== current.port ||
                validated.fields.database !== current.database ||
                validated.fields.username !== current.username ||
                validated.fields.sslMode !== current.sslMode ||
                !sameJson(validated.fields.options, current.options)
            const patch: ConnectorPatch = {
                name,
                projectId:
                    input.projectId !== undefined
                        ? input.projectId
                        : current.projectId,
                dialect: validated.fields.dialect,
                host: validated.fields.host,
                port: validated.fields.port,
                database: validated.fields.database,
                username: validated.fields.username,
                sslMode: validated.fields.sslMode,
                options: validated.fields.options,
                ...(validated.password === null
                    ? {}
                    : { password: validated.password }),
                updatedBy: actorId,
                resetTest: connectionChanged,
            }
            const updated = yield* repository.updateConnector({
                id,
                organizationId,
                expectedRowVersion: input.rowVersion,
                patch,
            })
            if (updated === null) {
                return yield* new DatabaseConnectorStaleError({
                    connectorId: id,
                    expectedRowVersion: input.rowVersion,
                })
            }
            return toConnectorView(updated)
        })
    }

    remove(
        _actorId: string,
        id: string,
        query: ConnectorsDeleteQuery = {}
    ): ReturnType<ConnectorsServiceShape['remove']> {
        return Effect.gen(function* () {
            const repository = yield* ConnectorRepository
            const organizationId = currentOrganizationId()
            const current = yield* repository.findConnectorById(
                id,
                organizationId
            )
            if (current === null) {
                return yield* new DatabaseConnectorNotFoundError({
                    connectorId: id,
                })
            }
            if (
                query.rowVersion !== undefined &&
                query.rowVersion !== current.rowVersion
            ) {
                return yield* new DatabaseConnectorStaleError({
                    connectorId: id,
                    expectedRowVersion: query.rowVersion,
                })
            }
            const deleted = yield* repository.deleteConnector({
                id,
                organizationId,
                ...(query.rowVersion === undefined
                    ? {}
                    : { expectedRowVersion: query.rowVersion }),
            })
            if (!deleted) {
                return yield* new DatabaseConnectorStaleError({
                    connectorId: id,
                    expectedRowVersion: query.rowVersion ?? current.rowVersion,
                })
            }
            return { deleted: true as const }
        })
    }

    test(
        actorId: string,
        id: string
    ): ReturnType<ConnectorsServiceShape['test']> {
        return Effect.gen(function* () {
            const repository = yield* ConnectorRepository
            const driver = yield* ConnectorDriverPort
            const organizationId = currentOrganizationId()
            const credential = yield* repository.findConnectorCredentialById(
                id,
                organizationId
            )
            if (credential === null) {
                return yield* new DatabaseConnectorNotFoundError({
                    connectorId: id,
                })
            }
            const connection = toConnection(credential)
            const result = yield* driver.testConnection({
                connection,
                timeoutMs: CONNECTOR_TEST_TIMEOUT_MS,
            })
            const testedAt = new Date()
            if (result.kind === 'ok') {
                const updated = yield* repository.setConnectorTestResult({
                    id,
                    organizationId,
                    expectedRowVersion: credential.rowVersion,
                    status: 'ok',
                    testedAt,
                    reason: null,
                    updatedBy: actorId,
                })
                if (updated === null) {
                    return yield* new DatabaseConnectorStaleError({
                        connectorId: id,
                        expectedRowVersion: credential.rowVersion,
                    })
                }
                return {
                    connector: toConnectorView(updated),
                    result: {
                        status: 'ok' as const,
                        reason: null,
                        testedAt: testedAt.toISOString(),
                    },
                }
            }
            if (result.kind === 'unavailable') {
                const manualPath = boundConnectorReason(result.manualPath, 500)
                const reason = boundConnectorReason(
                    `connector_driver_unavailable: dialect ${result.dialect} is not supported by this BFF driver; manual path: ${manualPath}`
                )
                const updated = yield* repository.setConnectorTestResult({
                    id,
                    organizationId,
                    expectedRowVersion: credential.rowVersion,
                    status: 'failed',
                    testedAt,
                    reason,
                    updatedBy: actorId,
                })
                if (updated === null) {
                    return yield* new DatabaseConnectorStaleError({
                        connectorId: id,
                        expectedRowVersion: credential.rowVersion,
                    })
                }
                return yield* new DatabaseConnectorDriverUnavailableError({
                    dialect: result.dialect,
                    manualPath,
                })
            }
            const sanitized = sanitizeConnectorError(result.reason, [
                credential.password,
            ])
            const reason = boundConnectorReason(
                `driver=${credential.dialect} server=${connectorServerLabel(credential)} ${sanitized}`
            )
            const updated = yield* repository.setConnectorTestResult({
                id,
                organizationId,
                expectedRowVersion: credential.rowVersion,
                status: 'failed',
                testedAt,
                reason,
                updatedBy: actorId,
            })
            if (updated === null) {
                return yield* new DatabaseConnectorStaleError({
                    connectorId: id,
                    expectedRowVersion: credential.rowVersion,
                })
            }
            return yield* new DatabaseConnectorTestFailedError({
                connectorId: id,
                reason,
            })
        })
    }

    query(
        actorId: string,
        id: string,
        input: ConnectorsQueryInput
    ): ReturnType<ConnectorsServiceShape['query']> {
        return Effect.gen(function* () {
            const repository = yield* ConnectorRepository
            const driver = yield* ConnectorDriverPort
            const organizationId = currentOrganizationId()
            const connector = yield* repository.findConnectorById(
                id,
                organizationId
            )
            if (connector === null) {
                return yield* new DatabaseConnectorNotFoundError({
                    connectorId: id,
                })
            }
            const redactedSql = redactSqlForHistory(
                input.sql,
                connector.dialect
            )
            const recordHistory = (inputHistory: {
                readonly rowCount: number | null
                readonly durationMs: number
                readonly status: 'ok' | 'refused' | 'failed' | 'error'
                readonly error: string | null
            }) =>
                repository.insertQueryHistory({
                    connectorId: id,
                    organizationId,
                    actorId,
                    sqlText: redactedSql,
                    rowCount: inputHistory.rowCount,
                    durationMs: inputHistory.durationMs,
                    status: inputHistory.status,
                    error: inputHistory.error,
                })

            const validation = validateReadOnlySql(input.sql, connector.dialect)
            if (!validation.ok) {
                const message = boundConnectorReason(
                    validation.code === 'query_not_read_only'
                        ? `query_not_read_only: ${validation.reason}`
                        : `${validation.code}: ${validation.reason}`
                )
                const history = yield* recordHistory({
                    rowCount: null,
                    durationMs: 0,
                    status: 'refused',
                    error: message,
                })
                if (validation.code === 'query_not_read_only') {
                    return yield* new DatabaseConnectorQueryNotReadOnlyError({
                        reason: validation.reason,
                        historyId: history.id,
                    })
                }
                return yield* new DatabaseConnectorQueryInvalidError({
                    code: validation.code,
                    reason: validation.reason,
                    historyId: history.id,
                })
            }
            const limits = resolveQueryLimits({
                ...(input.maxRows === undefined
                    ? {}
                    : { maxRows: input.maxRows }),
                ...(input.timeoutMs === undefined
                    ? {}
                    : { timeoutMs: input.timeoutMs }),
            })
            if (!limits.ok) {
                const history = yield* recordHistory({
                    rowCount: null,
                    durationMs: 0,
                    status: 'refused',
                    error: boundConnectorReason(
                        `query_invalid: ${limits.reason}`
                    ),
                })
                return yield* new DatabaseConnectorQueryInvalidError({
                    code: 'query_invalid',
                    reason: limits.reason,
                    historyId: history.id,
                })
            }
            const credential = yield* repository.findConnectorCredentialById(
                id,
                organizationId
            )
            if (credential === null) {
                return yield* new DatabaseConnectorNotFoundError({
                    connectorId: id,
                })
            }
            const startedAt = Date.now()
            const result = yield* driver.executeReadOnlyQuery({
                connection: toConnection(credential),
                sql: validation.normalizedSql,
                maxRows: limits.limits.maxRows,
                timeoutMs: limits.limits.timeoutMs,
            })
            const durationMs = Math.max(0, Math.round(Date.now() - startedAt))

            if (result.kind === 'unavailable') {
                const manualPath = boundConnectorReason(result.manualPath, 500)
                const reason = boundConnectorReason(
                    `connector_driver_unavailable: dialect ${result.dialect} is not supported by this BFF driver; manual path: ${manualPath}`
                )
                const history = yield* recordHistory({
                    rowCount: null,
                    durationMs,
                    status: 'refused',
                    error: reason,
                })
                return yield* new DatabaseConnectorDriverUnavailableError({
                    dialect: result.dialect,
                    manualPath,
                    historyId: history.id,
                })
            }
            if (result.kind === 'failed') {
                const sanitized = sanitizeConnectorError(result.reason, [
                    credential.password,
                ])
                const reason = boundConnectorReason(
                    `driver=${credential.dialect} server=${connectorServerLabel(credential)} ${sanitized}`
                )
                const history = yield* recordHistory({
                    rowCount: null,
                    durationMs,
                    status: 'failed',
                    error: reason,
                })
                return yield* new DatabaseConnectorQueryFailedError({
                    connectorId: id,
                    reason,
                    historyId: history.id,
                })
            }

            const rawRows = Array.isArray(result.rows) ? result.rows : []
            const rows: Record<string, unknown>[] = []
            for (const row of rawRows.slice(0, limits.limits.maxRows)) {
                if (
                    row !== null &&
                    typeof row === 'object' &&
                    !Array.isArray(row)
                ) {
                    rows.push({ ...(row as Record<string, unknown>) })
                }
            }
            const truncated =
                result.truncated || rawRows.length > limits.limits.maxRows
            const columns =
                result.columns.length > 0
                    ? [...result.columns]
                    : deriveColumns(rows)
            const history = yield* recordHistory({
                rowCount: rows.length,
                durationMs,
                status: 'ok',
                error: null,
            })
            return {
                columns,
                rows,
                rowCount: rows.length,
                truncated,
                durationMs,
                audit: {
                    historyId: history.id,
                    actorId,
                    createdAt: history.createdAt.toISOString(),
                },
            }
        })
    }

    history(
        id: string,
        query: ConnectorsHistoryQuery = { limit: 50 }
    ): ReturnType<ConnectorsServiceShape['history']> {
        return Effect.gen(function* () {
            const repository = yield* ConnectorRepository
            const organizationId = currentOrganizationId()
            const connector = yield* repository.findConnectorById(
                id,
                organizationId
            )
            if (connector === null) {
                return yield* new DatabaseConnectorNotFoundError({
                    connectorId: id,
                })
            }
            const rows = yield* repository.listQueryHistory({
                connectorId: id,
                organizationId,
                limit: query.limit,
            })
            return { items: rows.map(toHistoryItem) }
        })
    }
}

export class ConnectorsService extends Context.Service<
    ConnectorsService,
    ConnectorsServiceShape
>()('bff/ConnectorsService') {
    static readonly live = ConnectorsServiceImpl
}
