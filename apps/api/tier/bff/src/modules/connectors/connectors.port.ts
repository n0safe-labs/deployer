import { Context, Effect } from 'effect'

import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type {
    ConnectorDialect,
    ConnectorQueryStatus,
    ConnectorSslMode,
    ConnectorStatus,
} from './connectors.rules'

/**
 * The connector read model. It has no secret field: `hasSecret` is derived in
 * SQL from `password_sealed IS NOT NULL` without ever decrypting the column.
 */
export type ConnectorRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly name: string
    readonly dialect: ConnectorDialect
    readonly host: string | null
    readonly port: number | null
    readonly database: string
    readonly username: string | null
    readonly sslMode: ConnectorSslMode
    readonly options: Record<string, unknown>
    readonly hasSecret: boolean
    readonly status: ConnectorStatus
    readonly lastTestedAt: Date | null
    readonly lastTestResult: 'ok' | 'failed' | null
    readonly lastTestReason: string | null
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly rowVersion: number
    readonly createdAt: Date
    readonly updatedAt: Date
}

/**
 * The internal credential read used only before a driver call. The password is
 * present here (decrypted by the encryptedText codec) and must never cross a
 * contract, history row or error.
 */
export type ConnectorCredentialRecord = ConnectorRecord & {
    readonly password: string | null
}

export type NewConnectorInput = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly name: string
    readonly dialect: ConnectorDialect
    readonly host: string | null
    readonly port: number | null
    readonly database: string
    readonly username: string | null
    readonly sslMode: ConnectorSslMode
    readonly options: Record<string, unknown>
    readonly password: string | null
    readonly createdBy: string | null
}

export type ConnectorPatch = {
    readonly name?: string
    readonly projectId?: string | null
    readonly dialect?: ConnectorDialect
    readonly host?: string | null
    readonly port?: number | null
    readonly database?: string
    readonly username?: string | null
    readonly sslMode?: ConnectorSslMode
    readonly options?: Record<string, unknown>
    readonly password?: string
    readonly updatedBy: string
    readonly resetTest: boolean
}

export type ConnectorTestResultPatch = {
    readonly id: string
    readonly organizationId: string
    readonly expectedRowVersion: number
    readonly status: 'ok' | 'failed'
    readonly testedAt: Date
    readonly reason: string | null
    readonly updatedBy: string
}

export type NewConnectorQueryInput = {
    readonly connectorId: string
    readonly organizationId: string
    readonly actorId: string
    readonly sqlText: string
    readonly rowCount: number | null
    readonly durationMs: number
    readonly status: ConnectorQueryStatus
    readonly error: string | null
}

export type ConnectorQueryRecord = {
    readonly id: string
    readonly connectorId: string
    readonly organizationId: string
    readonly actorId: string
    readonly sqlText: string
    readonly rowCount: number | null
    readonly durationMs: number
    readonly status: ConnectorQueryStatus
    readonly error: string | null
    readonly createdAt: Date
}

export type ConnectorListRecordInput = {
    readonly organizationId: string
    readonly projectId?: string
    readonly dialect?: ConnectorDialect
    readonly status?: ConnectorStatus
    readonly limit?: number
}

export type ConnectorRepositoryShape = {
    readonly listConnectors: (
        input: ConnectorListRecordInput
    ) => Effect.Effect<readonly ConnectorRecord[], StorageFailure, DatabasePort>
    readonly findConnectorById: (
        id: string,
        organizationId: string
    ) => Effect.Effect<ConnectorRecord | null, StorageFailure, DatabasePort>
    readonly findConnectorCredentialById: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        ConnectorCredentialRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findConnectorByName: (
        organizationId: string,
        name: string,
        excludeId?: string
    ) => Effect.Effect<ConnectorRecord | null, StorageFailure, DatabasePort>
    readonly insertConnector: (
        input: NewConnectorInput
    ) => Effect.Effect<ConnectorRecord, StorageFailure, DatabasePort>
    readonly updateConnector: (input: {
        readonly id: string
        readonly organizationId: string
        readonly expectedRowVersion: number
        readonly patch: ConnectorPatch
    }) => Effect.Effect<ConnectorRecord | null, StorageFailure, DatabasePort>
    readonly setConnectorTestResult: (
        input: ConnectorTestResultPatch
    ) => Effect.Effect<ConnectorRecord | null, StorageFailure, DatabasePort>
    readonly deleteConnector: (input: {
        readonly id: string
        readonly organizationId: string
        readonly expectedRowVersion?: number
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly insertQueryHistory: (
        input: NewConnectorQueryInput
    ) => Effect.Effect<ConnectorQueryRecord, StorageFailure, DatabasePort>
    readonly listQueryHistory: (input: {
        readonly connectorId: string
        readonly organizationId: string
        readonly limit: number
    }) => Effect.Effect<
        readonly ConnectorQueryRecord[],
        StorageFailure,
        DatabasePort
    >
}

export class ConnectorRepository extends Context.Service<
    ConnectorRepository,
    ConnectorRepositoryShape
>()('bff/ConnectorRepository') {}

/** In-memory connection details handed to the driver port for one call. */
export type ConnectorConnection = {
    readonly dialect: ConnectorDialect
    readonly host: string | null
    readonly port: number | null
    readonly database: string
    readonly username: string | null
    readonly password: string | null
    readonly sslMode: ConnectorSslMode
    readonly options: Record<string, unknown>
}

export type ConnectorDriverUnavailable = {
    readonly kind: 'unavailable'
    readonly dialect: string
    readonly manualPath: string
}

export type ConnectorDriverTestResult =
    | { readonly kind: 'ok'; readonly latencyMs: number }
    | { readonly kind: 'failed'; readonly reason: string }
    | ConnectorDriverUnavailable

export type ConnectorDriverQueryResult =
    | {
          readonly kind: 'ok'
          readonly columns: readonly string[]
          readonly rows: readonly Record<string, unknown>[]
          readonly truncated: boolean
      }
    | { readonly kind: 'failed'; readonly reason: string }
    | ConnectorDriverUnavailable

export type ConnectorDriverShape = {
    readonly testConnection: (input: {
        readonly connection: ConnectorConnection
        readonly timeoutMs: number
    }) => Effect.Effect<ConnectorDriverTestResult>
    readonly executeReadOnlyQuery: (input: {
        readonly connection: ConnectorConnection
        readonly sql: string
        readonly maxRows: number
        readonly timeoutMs: number
    }) => Effect.Effect<ConnectorDriverQueryResult>
}

export class ConnectorDriverPort extends Context.Service<
    ConnectorDriverPort,
    ConnectorDriverShape
>()('bff/ConnectorDriverPort') {}
