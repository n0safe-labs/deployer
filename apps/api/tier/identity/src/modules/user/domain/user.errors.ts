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
 * The account still owns rows a delete would cascade away.
 *
 * Refusing is the point: an account deletion that silently takes projects and environments with
 * it destroys work no approval covered. The owner must acknowledge the cascade (or transfer the
 * work) first. `ownedResources` carries the counts, so a client can render them without parsing
 * the message.
 */
export class UserConflict extends domainError('UserConflict', 'conflict')<{
    readonly reason: string
    readonly ownedResources?: {
        readonly groups: number
        readonly projects: number
        readonly environments: number
        readonly environmentTemplates: number
        readonly environmentVariables: number
        readonly variableTemplates: number
        readonly total: number
    }
}>() {
    override publicData() {
        return this.ownedResources === undefined
            ? {}
            : { ownedResources: this.ownedResources }
    }
    override publicMessage() {
        return this.reason
    }
}

/** Every failure a user use case can raise on purpose. */
export type UserDomainFailure =
    UserNotFound | EmailTaken | UserForbidden | UserInvalid | UserConflict
