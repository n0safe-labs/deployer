import { domainError } from '@n0safe-labs/effect-core'

/** The log-search query string is malformed; the caller must fix it. */
export class LogSearchQueryInvalidError extends domainError(
    'LogSearchQueryInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
