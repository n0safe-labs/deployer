import { Data } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

/** No (or a revoked) SCIM bearer token. The HTTP controller answers 401. */
export class ScimUnauthorized extends domainError(
    'ScimUnauthorized',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class ScimForbidden extends domainError('ScimForbidden', 'forbidden')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class ScimInvalid extends domainError('ScimInvalid', 'validation')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class ScimNotFound extends domainError('ScimNotFound', 'not_found')<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `"${this.id}" was not found`
    }
}

/** A uniqueness clash the IdP must see as a SCIM 409 rather than a retry loop. */
export class ScimConflict extends domainError('ScimConflict', 'conflict')<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class ScimRepositoryFailure extends Data.TaggedError(
    'ScimRepositoryFailure'
)<{
    readonly cause: unknown
}> {}

export type ScimFailure =
    | ScimUnauthorized
    | ScimForbidden
    | ScimInvalid
    | ScimNotFound
    | ScimConflict
    | ScimRepositoryFailure
