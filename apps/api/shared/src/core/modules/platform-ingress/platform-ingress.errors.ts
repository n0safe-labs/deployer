import { domainError } from '@n0safe-labs/effect-core'

/** The cluster settings that hold the ingress lanes could not be read or written; the cause stays server-side. */
export class IngressLanesUnavailable extends domainError(
    'IngressLanesUnavailable',
    'dependency_missing'
)<{ readonly operation: string }>() {
    override publicMessage() {
        return `The ingress lanes could not be ${this.operation}.`
    }
}

/** The routes the platform derived from its tables do not match the contract the ingress publishes (a bug in a source). */
export class PlatformRoutesInvalid extends domainError(
    'PlatformRoutesInvalid',
    'dependency_missing'
)() {
    override publicMessage() {
        return 'The platform routes could not be built.'
    }
}

/** The lanes the operator asked for would publish a hostname twice, or expose a non-public suffix. */
export class IngressLanesInvalid extends domainError(
    'IngressLanesInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `Invalid ingress lanes: ${this.reason}`
    }
}

/** Another writer changed the lanes between this one's read and its compare-and-set (NET-049). */
export class IngressLanesConflict extends domainError(
    'IngressLanesConflict',
    'conflict'
)<{ readonly currentRevision: number | null }>() {
    override publicMessage() {
        return 'The ingress lanes changed meanwhile; reload and try again.'
    }
}
