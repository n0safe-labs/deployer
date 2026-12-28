import { domainError } from '@n0safe-labs/effect-core'

/** A confirmation field (approve/planHash) was sent to a capability that is not two-phase. */
export class ConfirmationNotRequired extends domainError(
    'ConfirmationNotRequired',
    'validation'
)<{
    readonly capabilityId: string
}>() {
    override publicData() {
        return { capabilityId: this.capabilityId }
    }

    override publicMessage() {
        return `Capability '${this.capabilityId}' does not use confirmation plans`
    }
}
