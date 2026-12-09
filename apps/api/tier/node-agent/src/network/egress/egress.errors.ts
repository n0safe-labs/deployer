import { domainError } from '@n0safe-labs/effect-core'

/**
 * The host cannot enforce the policy at all: the binary is missing, the agent lacks root/NET_ADMIN,
 * `DOCKER-USER` is absent, or the Docker engine cannot be read. Always a refusal, never an "allow".
 */
export class EgressUnavailable extends domainError(
    'EgressUnavailable',
    'dependency_missing'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The caller named an unknown chain, or the declared policy cannot be enforced safely. */
export class EgressInvalid extends domainError(
    'EgressInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The kernel already holds a conflicting rule that is not ours to replace. */
export class EgressConflict extends domainError('EgressConflict', 'conflict')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}
