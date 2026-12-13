import { domainError } from '@n0safe-labs/effect-core'

/**
 * The tier could not be converged, so the phase must not advance.
 *
 * `bad_gateway` is the right wire kind: the orchestrator reached the engine (or
 * tried to) and the dependency it schedules is what failed, so a caller can
 * retry the same handover once the cause is fixed.
 */
export class TierProvisioningFailed extends domainError(
    'TierProvisioningFailed',
    'bad_gateway'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
