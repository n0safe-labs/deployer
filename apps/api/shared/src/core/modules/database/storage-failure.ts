import { domainError } from '@n0safe-labs/effect-core'

/** The database failed; the cause stays server-side. */
export class StorageFailure extends domainError(
    'StorageFailure',
    'dependency_missing'
)() {
    override publicMessage() {
        return 'The store is unavailable.'
    }
}
