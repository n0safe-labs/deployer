import { domainError } from '@n0safe-labs/effect-core'

/** The destination id names no destination in the caller's organization (hidden as 404). */
export class BackupDestinationNotFoundError extends domainError(
    'BackupDestinationNotFoundError',
    'not_found'
)<{ readonly destinationId: string }>() {
    override publicMessage(): string {
        return 'That backup destination does not exist.'
    }
}

/** Fields failed destination-kind validation (endpoint/bucket/credentials/path). */
export class BackupDestinationInvalidError extends domainError(
    'BackupDestinationInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** Another destination in the same organization already uses this name. */
export class BackupDestinationNameTakenError extends domainError(
    'BackupDestinationNameTakenError',
    'conflict'
)<{ readonly name: string }>() {
    override publicMessage(): string {
        return `A backup destination named “${this.name}” already exists in this organization.`
    }
}

/** Someone else saved first: the write named an older rowVersion. */
export class BackupDestinationStaleError extends domainError(
    'BackupDestinationStaleError',
    'conflict'
)<{ readonly destinationId: string; readonly expectedRowVersion: number }>() {
    override publicMessage(): string {
        return 'This backup destination changed elsewhere. Reload it and try again.'
    }
}

/**
 * The adapter's external dependency is absent: name it plus the manual path.
 *
 * `dependency_missing` (424). The destination is persisted as failed with the
 * same credential-free sentence before this refusal is thrown; a connection
 * test never reports success without a real probe.
 */
export class BackupDestinationDependencyMissingError extends domainError(
    'BackupDestinationDependencyMissingError',
    'dependency_missing'
)<{
    readonly destinationId: string
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `backup_destination_dependency_missing: ${this.dependency} is unavailable; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'backup_destination_dependency_missing',
            destinationId: this.destinationId,
            dependency: this.dependency,
            manualPath: this.manualPath,
            reason: this.reason,
        }
    }
}

/** The real adapter probe ran and failed; the failed result is persisted on the row. */
export class BackupDestinationTestFailedError extends domainError(
    'BackupDestinationTestFailedError',
    'bad_gateway'
)<{ readonly destinationId: string; readonly reason: string }>() {
    override publicMessage(): string {
        return `backup_destination_test_failed: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'backup_destination_test_failed',
            destinationId: this.destinationId,
            reason: this.reason,
        }
    }
}

/**
 * The schedule binding named a destination that cannot be bound.
 *
 * A destination that last failed its connection test must be fixed and tested
 * again before binding, rather than silently failing every scheduled run.
 */
export class BackupScheduleDestinationInvalidError extends domainError(
    'BackupScheduleDestinationInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}
