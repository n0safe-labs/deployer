import { domainError } from '@n0safe-labs/effect-core'

/** The editor asked for a dashboard that no longer exists. */
export class ObservabilityDashboardNotFoundError extends domainError(
    'ObservabilityDashboardNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'the observability dashboard was not found'
    }
}
