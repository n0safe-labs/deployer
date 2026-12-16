import { Data } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

export type ScimErrorType =
    | 'invalidFilter'
    | 'invalidValue'
    | 'invalidSyntax'
    | 'invalidPath'
    | 'noTarget'
    | 'uniqueness'
    | 'mutability'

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
    /** SCIM error `scimType`; defaults to `invalidValue` at the HTTP boundary. */
    readonly scimType?: ScimErrorType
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

/**
 * Postgres `23505` / SQLite unique-constraint, including driver-wrapped causes.
 *
 * Drizzle and Better Auth may nest the database error under `cause` or
 * `driverError`, so walk the chain a few levels instead of checking only the
 * top object. The repository turns this failure class into `ScimConflict`
 * (409 `scimType: uniqueness`), never a 500.
 */
export function isUniqueViolation(cause: unknown): boolean {
    const seen = new Set<unknown>()
    let current: unknown = cause
    for (let depth = 0; depth < 5; depth += 1) {
        if (typeof current !== 'object' || current === null) return false
        if (seen.has(current)) return false
        seen.add(current)
        const record = current as Record<string, unknown>
        const code = record.code
        const message = record.message
        if (
            code === '23505' ||
            code === 'SQLITE_CONSTRAINT_UNIQUE' ||
            (typeof message === 'string' &&
                (message.includes(
                    'duplicate key value violates unique constraint'
                ) ||
                    message.includes('UNIQUE constraint failed')))
        ) {
            return true
        }
        current = record.cause ?? record.driverError ?? null
    }
    return false
}
