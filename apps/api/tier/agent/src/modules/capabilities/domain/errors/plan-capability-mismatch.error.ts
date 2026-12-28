import { domainError } from '@n0safe-labs/effect-core'

/** A plan for one capability was presented against another capability. */
export class PlanCapabilityMismatch extends domainError(
    'PlanCapabilityMismatch',
    'validation'
)<{
    readonly planHash: string
}>() {
    override publicData() {
        return { planHash: this.planHash }
    }

    override publicMessage() {
        return 'The confirmation plan was issued for another capability'
    }
}
