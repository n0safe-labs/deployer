import { domainError } from '@n0safe-labs/effect-core'

/** The named connection does not exist in the caller's organization (404). */
export class ChatopsConnectionNotFoundError extends domainError(
    'ChatopsConnectionNotFoundError',
    'not_found'
)<{ readonly connectionId: string }>() {
    override publicMessage() {
        return 'That ChatOps connection does not exist.'
    }
}

/** A create/update would break the scope/project coherence the schema assumes (400). */
export class ChatopsConnectionInvalidError extends domainError(
    'ChatopsConnectionInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
