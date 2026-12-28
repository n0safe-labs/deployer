import { domainError } from '@n0safe-labs/effect-core'

/** approve:true was sent without the matching planHash. */
export class PlanHashRequired extends domainError(
    'PlanHashRequired',
    'validation'
)<{
    readonly capabilityId: string
}>() {
    override publicData() {
        return { capabilityId: this.capabilityId }
    }

    override publicMessage() {
        return `Approving '${this.capabilityId}' requires the planHash returned by its plan`
    }
}
