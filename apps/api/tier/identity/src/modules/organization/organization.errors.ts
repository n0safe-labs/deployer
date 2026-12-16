import { Data } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

/** The caller may not administer this organization, or is not a member of it. */
export class OrganizationForbidden extends domainError(
    'OrganizationForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The request is well-formed but the domain refuses it (bad role, blank name, unusable token). */
export class OrganizationInvalid extends domainError(
    'OrganizationInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class OrganizationNotFound extends domainError(
    'OrganizationNotFound',
    'not_found'
)<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `organization "${this.id}" was not found`
    }
}

/** A state conflict: slug collision, already a member, already invited. */
export class OrganizationConflict extends domainError(
    'OrganizationConflict',
    'conflict'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The invitation token is unknown, spent, revoked, declined or expired. */
export class OrganizationInvitationInvalid extends domainError(
    'OrganizationInvitationInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class OrganizationInvitationNotFound extends domainError(
    'OrganizationInvitationNotFound',
    'not_found'
)<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `organization invitation "${this.id}" was not found`
    }
}

/** Too many resends for one invitation or from one inviter inside the bounded window. */
export class OrganizationInvitationRateLimited extends domainError(
    'OrganizationInvitationRateLimited',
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

export class OrganizationMemberNotFound extends domainError(
    'OrganizationMemberNotFound',
    'not_found'
)<{
    readonly userId: string
}>() {
    override publicData() {
        return { userId: this.userId }
    }
    override publicMessage() {
        return `user "${this.userId}" is not a member of this organization`
    }
}

/** The binding id does not exist inside the target organization. */
export class OrganizationRoleBindingNotFound extends domainError(
    'OrganizationRoleBindingNotFound',
    'not_found'
)<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `organization role binding "${this.id}" was not found`
    }
}

/** A database call failed. Not a `DomainError`: the boundary answers it with a generic internal error. */
export class OrganizationRepositoryFailure extends Data.TaggedError(
    'OrganizationRepositoryFailure'
)<{
    readonly cause: unknown
}> {}

export type OrganizationFailure =
    | OrganizationForbidden
    | OrganizationInvalid
    | OrganizationNotFound
    | OrganizationConflict
    | OrganizationInvitationInvalid
    | OrganizationInvitationNotFound
    | OrganizationInvitationRateLimited
    | OrganizationMemberNotFound
    | OrganizationRoleBindingNotFound
    | OrganizationRepositoryFailure
