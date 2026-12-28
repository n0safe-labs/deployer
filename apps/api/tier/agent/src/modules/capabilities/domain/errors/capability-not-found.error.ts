import { domainError } from '@n0safe-labs/effect-core'

/** The requested capability id is not in the explicit allowlist. */
export class CapabilityNotFound extends domainError(
    'CapabilityNotFound',
    'not_found'
)<{
    readonly capabilityId: string
}>() {
    override publicData() {
        return { capabilityId: this.capabilityId }
    }

    override publicMessage() {
        return `Capability '${this.capabilityId}' was not found`
    }
}
