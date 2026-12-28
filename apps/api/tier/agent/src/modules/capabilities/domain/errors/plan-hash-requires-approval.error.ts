import { domainError } from '@n0safe-labs/effect-core'

/** planHash was supplied without approve:true on a two-phase capability. */
export class PlanHashRequiresApproval extends domainError(
    'PlanHashRequiresApproval',
    'validation'
)<{
    readonly capabilityId: string
}>() {
    override publicData() {
        return { capabilityId: this.capabilityId }
    }

    override publicMessage() {
        return `A planHash for '${this.capabilityId}' is only accepted together with approve: true`
    }
}
