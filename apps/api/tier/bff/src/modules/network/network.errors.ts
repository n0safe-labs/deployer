import { domainError } from '@n0safe-labs/effect-core'

/** The DNS account is not in the list the fleet service returned (removed since the page loaded). */
export class NetworkProviderNotFoundError extends domainError(
    'NetworkProviderNotFoundError',
    'not_found'
)<{ readonly providerId: string }>() {
    override publicMessage() {
        return 'That DNS account no longer exists. Reload the list.'
    }
}

/**
 * The provider answered the request but refused it (the service reports it as a soft `error` field, not a
 * failure). Surfacing it as a failure is what lets the screen say what broke instead of showing a success.
 */
export class NetworkProviderRefusedError extends domainError(
    'NetworkProviderRefusedError',
    'bad_gateway'
)<{ readonly detail: string }>() {
    override publicMessage() {
        return this.detail
    }
}

/** The tunnel carries the public lane: removing it would take the lane down behind the operator's back. */
export class NetworkTunnelInUseError extends domainError(
    'NetworkTunnelInUseError',
    'conflict'
)<{ readonly tunnelId: string }>() {
    override publicMessage() {
        return 'This tunnel carries the public lane. Tear the public lane down first, then remove the tunnel.'
    }
}

/** The safety check before removing a tunnel could not run, so the removal is refused rather than guessed. */
export class NetworkTunnelUnverifiedError extends domainError(
    'NetworkTunnelUnverifiedError',
    'dependency_missing'
)<{ readonly tunnelId: string }>() {
    override publicMessage() {
        return 'The lanes could not be read, so it is not known whether this tunnel carries the public lane. Try again in a moment.'
    }
}

/**
 * The refresh call came back but the inventory did not move: the fleet's refresh folds a sweep
 * failure into its answer, so "200 with the same rows" is a probe that never ran, not a fresh one.
 */
export class NetworkCertificateProbeError extends domainError(
    'NetworkCertificateProbeError',
    'bad_gateway'
)() {
    override publicMessage() {
        return 'The certificate probe did not run, so the rows are unchanged. Retry in a moment.'
    }
}

/** The DNS account carries the public edge: switching it off would take the lane down silently. */
export class NetworkProviderEdgeInUseError extends domainError(
    'NetworkProviderEdgeInUseError',
    'conflict'
)<{ readonly providerId: string }>() {
    override publicMessage() {
        return 'This DNS account carries the public edge. Tear the public lane down or move it to another account before disabling it.'
    }
}

/** The guard before disabling an account could not run, so the change is refused rather than guessed. */
export class NetworkProviderEdgeUnverifiedError extends domainError(
    'NetworkProviderEdgeUnverifiedError',
    'dependency_missing'
)<{ readonly providerId: string }>() {
    override publicMessage() {
        return 'The lanes could not be read, so it is not known whether this account carries the public edge. Try again in a moment.'
    }
}
