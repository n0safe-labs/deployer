import { Data } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { ApprovalFailure } from '@identity/modules/approval/approval.errors'

/** The elevation input breaks a rule about what a request is. */
export class ElevationInvalid extends domainError(
    'ElevationInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The caller may not see, activate or revoke this elevation. */
export class ElevationForbidden extends domainError(
    'ElevationForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Unknown id, or an id in another organization (never disclosed). */
export class ElevationNotFound extends domainError(
    'ElevationNotFound',
    'not_found'
)<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `access elevation "${this.id}" was not found`
    }
}

/** The elevation's time window closed before activation/revocation. */
export class ElevationExpired extends domainError(
    'ElevationExpired',
    'conflict'
)<{
    readonly id: string
    readonly reason?: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return this.reason ?? `access elevation "${this.id}" has expired`
    }
}

/** Already activated; a second activation would mint another grant/token. */
export class ElevationAlreadyActive extends domainError(
    'ElevationAlreadyActive',
    'conflict'
)<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `access elevation "${this.id}" is already active`
    }
}

/** The elevation was already revoked, denied or otherwise settled. */
export class ElevationAlreadyConsumed extends domainError(
    'ElevationAlreadyConsumed',
    'conflict'
)<{
    readonly id: string
    readonly status: string
}>() {
    override publicData() {
        return { id: this.id, status: this.status }
    }
    override publicMessage() {
        return `access elevation "${this.id}" is ${this.status}`
    }
}

/** Step-up was not proved critically (fresh passkey) for activation. */
export class ElevationStepUpRequired extends domainError(
    'ElevationStepUpRequired',
    'unauthorized'
)<{
    readonly reason?: string
}>() {
    override publicMessage() {
        return (
            this.reason ?? 'step-up required: verify with a passkey and retry'
        )
    }
}

/** The platform signing secret is absent, so no node-executable token can be minted. */
export class ElevationSigningUnavailable extends domainError(
    'ElevationSigningUnavailable',
    'dependency_missing'
)<{
    readonly reason?: string
}>() {
    override publicMessage() {
        return (
            this.reason ??
            'elevation signing secret is unavailable; no token was issued'
        )
    }
}

/** The database failed; the original cause stays server-side. */
export class ElevationRepositoryFailure extends Data.TaggedError(
    'ElevationRepositoryFailure'
)<{
    readonly cause: unknown
}> {}

/**
 * Everything a caller of the elevation service may receive. Approval
 * refusals (`ApprovalRequired`, `ApprovalExpired`, `ApprovalForbidden`, …)
 * surface with their own tags so the client sees the real reason instead of
 * a generic elevation failure.
 */
export type ElevationFailure =
    | ElevationInvalid
    | ElevationForbidden
    | ElevationNotFound
    | ElevationExpired
    | ElevationAlreadyActive
    | ElevationAlreadyConsumed
    | ElevationStepUpRequired
    | ElevationSigningUnavailable
    | ElevationRepositoryFailure
    | ApprovalFailure

/** Elevated access is approval-gated; surface approval failures unchanged. */
export type ElevationApprovalFailure = ApprovalFailure
