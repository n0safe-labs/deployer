import { domainError } from '@n0safe-labs/effect-core'

/**
 * Why an exchange was refused, named for the operator remedy it implies.
 *
 * The public message stays generic (a workload must not learn which part of
 * its claim failed); the `refusalKind` is the server-side diagnosis recorded in the
 * audit trail. An unknown issuer, a wrong audience and an expired token are
 * three different fixes, so they never collapse into one error.
 */
export type WorkloadExchangeRefusalKind =
    | 'malformed_token'
    | 'unknown_issuer'
    | 'unknown_subject'
    | 'wrong_audience'
    | 'bad_signature'
    | 'unsupported_alg'
    | 'unknown_kid'
    | 'expired'
    | 'not_yet_valid'
    | 'identity_disabled'
    | 'identity_revoked'
    | 'identity_expired'
    | 'scope_beyond_grant'
    | 'discovery_failed'

export class WorkloadExchangeError extends domainError(
    'WorkloadExchangeError',
    'forbidden'
)<{ readonly refusalKind: WorkloadExchangeRefusalKind }>() {
    override publicMessage() {
        return 'This workload token cannot be exchanged.'
    }
}

/** The named registration does not exist in the caller's organization (404). */
export class WorkloadIdentityNotFoundError extends domainError(
    'WorkloadIdentityNotFoundError',
    'not_found'
)<{ readonly identityId: string }>() {
    override publicMessage() {
        return 'That workload identity does not exist.'
    }
}

/**
 * The granted role sits above the granting actor's own ceiling (403).
 * Enforced with the platform hierarchy (`refuseRoleGrant`): an administrator
 * may grant strictly below its own rank, and only the root role grants root.
 */
export class WorkloadRoleCeilingError extends domainError(
    'WorkloadRoleCeilingError',
    'forbidden'
)<{ readonly grantedRole: string; readonly actorRole: string | null }>() {
    override publicMessage() {
        return 'A workload identity may not grant a role at or above your own.'
    }
}
