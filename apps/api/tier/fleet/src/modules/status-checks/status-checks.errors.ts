import { domainError } from '@n0safe-labs/effect-core'

/**
 * A service has no published route to probe.
 *
 * Enabling a check cannot invent a target: the checker only probes hosts the ingress
 * already publishes. The operator is told to publish a verified domain first rather than
 * being given a check that silently never runs.
 */
export class StatusCheckTargetMissingError extends domainError(
    'StatusCheckTargetMissingError',
    'conflict'
)<{ readonly serviceId: string }>() {
    override publicMessage() {
        return 'This service has no verified public domain route to check yet.'
    }
}

/** The published routes could not be read, so no target could be resolved. */
export class StatusCheckTargetsUnavailableError extends domainError(
    'StatusCheckTargetsUnavailableError',
    'dependency_missing'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The service named in the request does not exist. */
export class StatusCheckServiceNotFoundError extends domainError(
    'StatusCheckServiceNotFoundError',
    'not_found'
)<{ readonly serviceId: string }>() {
    override publicMessage() {
        return 'That service does not exist.'
    }
}
