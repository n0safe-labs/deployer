import { domainError } from '@n0safe-labs/effect-core'

/** A plan created in another organization was presented. */
export class PlanOrganizationMismatch extends domainError(
    'PlanOrganizationMismatch',
    'forbidden'
)<{
    readonly planHash: string
}>() {
    override publicData() {
        return { planHash: this.planHash }
    }

    override publicMessage() {
        return 'The confirmation plan belongs to another organization'
    }
}
