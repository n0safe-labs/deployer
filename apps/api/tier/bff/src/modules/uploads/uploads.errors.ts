import { domainError } from '@n0safe-labs/effect-core'

/** Refused before storage: a bad name, type, size, or bytes that do not match the name. */
export class UploadArchiveInvalidError extends domainError(
    'UploadArchiveInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** Refused a second time under the same id with different bytes. */
export class UploadArchiveConflictError extends domainError(
    'UploadArchiveConflictError',
    'conflict'
)<{ readonly archiveId: string }>() {
    override publicMessage() {
        return 'An upload with that reference already exists and holds a different file. Choose the file again.'
    }
}

/** Gone from the preview store: a restart, the TTL, or the memory budget evicted it. */
export class UploadArchiveNotFoundError extends domainError(
    'UploadArchiveNotFoundError',
    'not_found'
)<{ readonly archiveId: string }>() {
    override publicMessage() {
        return 'That uploaded archive is no longer in the platform store. Choose the file again.'
    }
}
