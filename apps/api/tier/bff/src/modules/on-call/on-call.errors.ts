import { domainError } from '@n0safe-labs/effect-core'

/** The on-call schedule, override or policy breaks a rule about what a row may mean. */
export class OnCallInvalidError extends domainError(
    'OnCallInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

export class OnCallNotFoundError extends domainError(
    'OnCallNotFoundError',
    'not_found'
)<{ readonly entity: string; readonly id: string }>() {
    override publicMessage() {
        return `${this.entity} was not found`
    }
}
