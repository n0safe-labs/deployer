import { domainError } from '@n0safe-labs/effect-core'

/** Two capabilities in the explicit allowlist declared the same id. */
export class DuplicateCapabilityError extends domainError(
    'DuplicateCapabilityError',
    'validation'
)<{
    readonly capabilityId: string
}>() {
    override publicData() {
        return { capabilityId: this.capabilityId }
    }

    override publicMessage() {
        return `Capability '${this.capabilityId}' is already registered`
    }
}
