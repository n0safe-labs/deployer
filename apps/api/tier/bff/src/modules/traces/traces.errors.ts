import { domainError } from '@n0safe-labs/effect-core'

/** The persisted trace store could not be read; no empty list is fabricated. */
export class TracesStoreUnavailableError extends domainError(
    'TracesStoreUnavailableError',
    'dependency_missing'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return 'The persisted trace store is unavailable, so traces cannot be read.'
    }
}

/** A malformed trace id or search window that no store can answer. */
export class TracesQueryInvalidError extends domainError(
    'TracesQueryInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
