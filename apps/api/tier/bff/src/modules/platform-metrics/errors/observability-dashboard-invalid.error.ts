import { domainError } from '@n0safe-labs/effect-core'

/** A dashboard write broke a rule about what a saved view may mean. */
export class ObservabilityDashboardInvalidError extends domainError(
    'ObservabilityDashboardInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
