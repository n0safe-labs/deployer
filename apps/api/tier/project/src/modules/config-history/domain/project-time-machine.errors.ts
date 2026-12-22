import { domainError } from '@n0safe-labs/effect-core'

/**
 * Typed refusals for the project-wide time machine (I05-5). Each carries a
 * stable machine-readable `code` in both publicData and the message prefix, the
 * same convention as EnvironmentCloneConflict.
 */
export type ProjectTimeMachineErrorCode =
    | 'snapshot_not_found'
    | 'snapshot_invalid'
    | 'restore_unconfirmed'
    | 'restore_conflict'

/** Snapshot id absent in the active tenant/project (or no snapshot at/before T). */
export class ProjectSnapshotNotFound extends domainError(
    'ProjectSnapshotNotFound',
    'not_found'
)<{
    readonly code: 'snapshot_not_found'
    readonly reason: string
    readonly snapshotId?: string
}>() {
    override publicData() {
        return {
            code: this.code,
            reason: this.reason,
            ...(this.snapshotId === undefined
                ? {}
                : { snapshotId: this.snapshotId }),
        }
    }
    override publicMessage() {
        return `${this.code}: ${this.reason}`
    }
}

/** A restore was requested without confirm: true. */
export class ProjectRestoreUnconfirmed extends domainError(
    'ProjectRestoreUnconfirmed',
    'validation'
)<{
    readonly code: 'restore_unconfirmed'
    readonly reason: string
}>() {
    override publicData() {
        return { code: this.code, reason: this.reason }
    }
    override publicMessage() {
        return `${this.code}: ${this.reason}`
    }
}

/** The stored snapshot is not a valid project snapshot document. */
export class ProjectSnapshotInvalid extends domainError(
    'ProjectSnapshotInvalid',
    'validation'
)<{
    readonly code: 'snapshot_invalid'
    readonly reason: string
    readonly snapshotId?: string
}>() {
    override publicData() {
        return {
            code: this.code,
            reason: this.reason,
            ...(this.snapshotId === undefined
                ? {}
                : { snapshotId: this.snapshotId }),
        }
    }
    override publicMessage() {
        return `${this.code}: ${this.reason}`
    }
}

/** Live state no longer permits the restore (missing project/resource race). */
export class ProjectRestoreConflict extends domainError(
    'ProjectRestoreConflict',
    'conflict'
)<{
    readonly code: 'restore_conflict'
    readonly reason: string
}>() {
    override publicData() {
        return { code: this.code, reason: this.reason }
    }
    override publicMessage() {
        return `${this.code}: ${this.reason}`
    }
}

export type ProjectTimeMachineFailure =
    | ProjectSnapshotNotFound
    | ProjectRestoreUnconfirmed
    | ProjectSnapshotInvalid
    | ProjectRestoreConflict
