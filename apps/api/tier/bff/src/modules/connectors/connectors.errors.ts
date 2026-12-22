import { domainError } from '@n0safe-labs/effect-core'

/** The connector id names no connector in the caller's organization (hidden as 404). */
export class DatabaseConnectorNotFoundError extends domainError(
    'DatabaseConnectorNotFoundError',
    'not_found'
)<{ readonly connectorId: string }>() {
    override publicMessage(): string {
        return 'That database connector does not exist.'
    }
}

/** Fields failed dialect validation (host/port/credential/sslMode/options). */
export class DatabaseConnectorInvalidError extends domainError(
    'DatabaseConnectorInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** Another connector in the same organization already uses this name. */
export class DatabaseConnectorNameTakenError extends domainError(
    'DatabaseConnectorNameTakenError',
    'conflict'
)<{ readonly name: string }>() {
    override publicMessage(): string {
        return `A database connector named “${this.name}” already exists in this organization.`
    }
}

/** Someone else saved first: the write named an older rowVersion. */
export class DatabaseConnectorStaleError extends domainError(
    'DatabaseConnectorStaleError',
    'conflict'
)<{ readonly connectorId: string; readonly expectedRowVersion: number }>() {
    override publicMessage(): string {
        return 'This database connector changed elsewhere. Reload it and try again.'
    }
}

/**
 * The SQL statement failed the strict read-only single-statement rules.
 *
 * `validation` (400); the public message starts with the stable code
 * `query_not_read_only` so the dashboard can explain the refusal even though
 * standard domain error payloads only carry a message.
 */
export class DatabaseConnectorQueryNotReadOnlyError extends domainError(
    'DatabaseConnectorQueryNotReadOnlyError',
    'validation'
)<{
    readonly reason: string
    readonly historyId?: string
}>() {
    override publicMessage(): string {
        return `query_not_read_only: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'query_not_read_only',
            reason: this.reason,
            ...(this.historyId === undefined
                ? {}
                : { historyId: this.historyId }),
        }
    }
}

/** Empty statement, oversized statement or out-of-range row/timeout caps. */
export class DatabaseConnectorQueryInvalidError extends domainError(
    'DatabaseConnectorQueryInvalidError',
    'validation'
)<{
    readonly code: 'query_empty' | 'query_too_long' | 'query_invalid'
    readonly reason: string
    readonly historyId?: string
}>() {
    override publicMessage(): string {
        return `${this.code}: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            reason: this.reason,
            ...(this.historyId === undefined
                ? {}
                : { historyId: this.historyId }),
        }
    }
}

/** The driver ran a safe statement and the server/query failed (sanitized). */
export class DatabaseConnectorQueryFailedError extends domainError(
    'DatabaseConnectorQueryFailedError',
    'bad_gateway'
)<{
    readonly connectorId: string
    readonly reason: string
    readonly historyId?: string
}>() {
    override publicMessage(): string {
        return `database_connector_query_failed: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'database_connector_query_failed',
            connectorId: this.connectorId,
            reason: this.reason,
            ...(this.historyId === undefined
                ? {}
                : { historyId: this.historyId }),
        }
    }
}

/** Connectivity test failed; the failed result is already persisted on the row. */
export class DatabaseConnectorTestFailedError extends domainError(
    'DatabaseConnectorTestFailedError',
    'bad_gateway'
)<{ readonly connectorId: string; readonly reason: string }>() {
    override publicMessage(): string {
        return `database_connector_test_failed: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'database_connector_test_failed',
            connectorId: this.connectorId,
            reason: this.reason,
        }
    }
}

/**
 * No implemented driver serves the connector's dialect.
 *
 * `dependency_missing` (424), message starts with `connector_driver_unavailable`
 * and names the dialect plus the manual CLI path. The test row is persisted as
 * failed with the same credential-free sentence before this refusal is thrown.
 */
export class DatabaseConnectorDriverUnavailableError extends domainError(
    'DatabaseConnectorDriverUnavailableError',
    'dependency_missing'
)<{
    readonly dialect: string
    readonly manualPath: string
    readonly historyId?: string
}>() {
    override publicMessage(): string {
        return `connector_driver_unavailable: dialect ${this.dialect} is not supported by this BFF driver; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'connector_driver_unavailable',
            dialect: this.dialect,
            manualPath: this.manualPath,
            ...(this.historyId === undefined
                ? {}
                : { historyId: this.historyId }),
        }
    }
}
