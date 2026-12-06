import { domainError } from '@n0safe-labs/effect-core'

/** The agent did not answer, so the fleet's secrets cannot be listed. Said plainly: an empty list would look healthy. */
export class SecretInventoryUnavailable extends domainError(
    'SecretInventoryUnavailable',
    'dependency_missing'
)() {
    override publicMessage() {
        return "This node's agent did not answer, so the secrets of the fleet cannot be listed"
    }
}

/** The database could not be read, so the stored values could not be counted. */
export class StoredSecretsUnavailable extends domainError(
    'StoredSecretsUnavailable',
    'dependency_missing'
)() {
    override publicMessage() {
        return 'The stored secrets could not be counted right now'
    }
}

/** The agent said no, and why: the fleet is not ready for it, or the node is not set up. `reason` is the agent's own sentence. */
export class SecretRotationNotAllowed extends domainError(
    'SecretRotationNotAllowed',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
