import { domainError } from '@n0safe-labs/effect-core'

/** A schedule expression could not be validated or turned into a next run. */
export class InvalidScheduleFailure extends domainError(
    'InvalidScheduleFailure',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `Invalid schedule: ${this.reason}`
    }
}
