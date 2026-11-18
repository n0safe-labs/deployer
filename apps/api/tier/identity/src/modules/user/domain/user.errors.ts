import { domainError } from '@n0safe-labs/effect-core'

/** A typed 404 rather than a null return, so a client gets a code. */
export class UserNotFound extends domainError('UserNotFound', 'not_found')<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `user "${this.id}" was not found`
    }
}

/** A create/update would collide with an existing account. */
export class EmailTaken extends domainError('EmailTaken', 'conflict')<{
    readonly email: string
}>() {
    override publicMessage() {
        return `an account for "${this.email}" already exists`
    }
}

/** The actor may not do this. `reason` is a sentence written for the client. */
export class UserForbidden extends domainError('UserForbidden', 'forbidden')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The input breaks a rule about what a user is. `reason` is a sentence written for the client. */
export class UserInvalid extends domainError('UserInvalid', 'validation')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * The account still owns projects, so deleting it would cascade them away (`P0-1`).
 *
 * `projects.ownerId` is `onDelete: 'cascade'`: a delete of the user row takes every project they own
 * with it, and the operator never named any of them. The removal is refused until each project is
 * transferred or explicitly deleted.
 */
export class UserOwnsProjects extends domainError(
    'UserOwnsProjects',
    'conflict'
)<{
    readonly projects: readonly { readonly id: string; readonly name: string }[]
}>() {
    override publicData() {
        return { projects: this.projects }
    }
    override publicMessage() {
        const count = this.projects.length
        return `this account owns ${String(count)} project${count === 1 ? '' : 's'}; transfer or delete ${count === 1 ? 'it' : 'them'} first`
    }
}

/** Every failure a user use case can raise on purpose. */
export type UserDomainFailure =
    | UserNotFound
    | EmailTaken
    | UserForbidden
    | UserInvalid
    | UserOwnsProjects
