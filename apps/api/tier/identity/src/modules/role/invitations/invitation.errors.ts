import { Data } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

/** The caller may not issue, read or revoke invitations. */
export class InvitationForbidden extends domainError(
    'InvitationForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The token is unknown, spent, revoked or expired; or the invited role/email is not usable. */
export class InvitationInvalid extends domainError(
    'InvitationInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** A pending invitation already exists for that address. */
export class InvitationAlreadyPending extends domainError(
    'InvitationAlreadyPending',
    'conflict'
)<{
    readonly email: string
}>() {
    override publicData() {
        return { email: this.email }
    }
    override publicMessage() {
        return `an invitation to ${this.email} is already pending`
    }
}

export class InvitationNotFound extends domainError(
    'InvitationNotFound',
    'not_found'
)<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `invitation "${this.id}" was not found`
    }
}

/** Too many attempts against one invitation/token within the bounded window. */
export class InvitationRateLimited extends domainError(
    'InvitationRateLimited',
    'conflict'
)<{
    readonly retryAfterSeconds: number
    readonly reason: string
}>() {
    override publicData() {
        return { retryAfterSeconds: this.retryAfterSeconds }
    }
    override publicMessage() {
        return this.reason
    }
}

/** A database call failed. Not a `DomainError`: the boundary answers it with a generic internal error. */
export class InvitationRepositoryFailure extends Data.TaggedError(
    'InvitationRepositoryFailure'
)<{
    readonly cause: unknown
}> {}

export type InvitationFailure =
    | InvitationForbidden
    | InvitationInvalid
    | InvitationAlreadyPending
    | InvitationNotFound
    | InvitationRateLimited
    | InvitationRepositoryFailure
