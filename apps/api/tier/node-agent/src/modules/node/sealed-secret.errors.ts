import { domainError } from '@n0safe-labs/effect-core'

/** This node holds no sealed secret under that id. */
export class SealedSecretNotFound extends domainError(
    'SealedSecretNotFound',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return `This node holds no sealed secret '${this.id}'`
    }
}

/** The roster setting exists but is not a sealed box this agent can read: refuse rather than serve garbage. */
export class SealedSecretUnreadable extends domainError(
    'SealedSecretUnreadable',
    'validation'
)<{ readonly id: string; readonly reason: string }>() {
    override publicMessage() {
        return `The sealed secret '${this.id}' cannot be read: ${this.reason}`
    }
}

/** A revocation this node cannot perform: it cannot open the box, or the caller named itself. */
export class SealedSecretRefused extends domainError(
    'SealedSecretRefused',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
