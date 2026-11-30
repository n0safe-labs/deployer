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
