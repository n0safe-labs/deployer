import {
    RuntimeAppG03Error,
    type RuntimeAppG03ErrorCode,
} from './runtime-app.g03.errors'

/**
 * Typed errors for runtime-app volume backups. They extend the canonical G03
 * error so the shared controller mapper emits canonical contract payloads.
 */
export class RuntimeVolumeBackupInvalidArgumentError extends RuntimeAppG03Error {
    constructor(
        reason: string,
        message = 'Invalid volume backup request',
        details: Record<string, unknown> = {}
    ) {
        super('INVALID_ARGUMENT', 400, reason, message, details)
        this.name = 'RuntimeVolumeBackupInvalidArgumentError'
    }
}

export class RuntimeVolumeBackupConflictError extends RuntimeAppG03Error {
    constructor(
        reason: string,
        message = 'Volume backup conflict',
        details: Record<string, unknown> = {}
    ) {
        super('CONFLICT', 409, reason, message, details)
        this.name = 'RuntimeVolumeBackupConflictError'
    }
}

export function volumeBackupError(
    code: RuntimeAppG03ErrorCode,
    statusCode: number,
    reason: string,
    message: string,
    details: Record<string, unknown> = {}
): RuntimeAppG03Error {
    return new RuntimeAppG03Error(code, statusCode, reason, message, details)
}

export function invalidBackupArgument(
    reason: string,
    message: string,
    details: Record<string, unknown> = {}
): RuntimeVolumeBackupInvalidArgumentError {
    return new RuntimeVolumeBackupInvalidArgumentError(reason, message, details)
}

export function backupConflict(
    reason: string,
    message: string,
    details: Record<string, unknown> = {}
): RuntimeVolumeBackupConflictError {
    return new RuntimeVolumeBackupConflictError(reason, message, details)
}

export function backupPrecondition(
    reason: string,
    message: string,
    details: Record<string, unknown> = {}
): RuntimeAppG03Error {
    return new RuntimeAppG03Error(
        'FAILED_PRECONDITION',
        412,
        reason,
        message,
        details
    )
}

export function backupQuotaExceeded(
    message: string,
    details: Record<string, unknown>
): RuntimeAppG03Error {
    return new RuntimeAppG03Error(
        'RESOURCE_EXHAUSTED',
        429,
        'quota_exceeded',
        message,
        details
    )
}

export function backupUnavailable(
    reason: string,
    message: string,
    details: Record<string, unknown> = {}
): RuntimeAppG03Error {
    return new RuntimeAppG03Error('UNAVAILABLE', 503, reason, message, details)
}

export function backupNotFound(
    reason = 'backup_not_found',
    message = 'Volume backup not found'
): RuntimeAppG03Error {
    return new RuntimeAppG03Error('NOT_FOUND', 404, reason, message)
}

export function backupForbidden(
    reason: string,
    message: string
): RuntimeAppG03Error {
    return new RuntimeAppG03Error('PERMISSION_DENIED', 403, reason, message)
}
