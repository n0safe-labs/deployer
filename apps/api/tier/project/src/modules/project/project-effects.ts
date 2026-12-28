import { HttpException } from '@nestjs/common'
import { Cause, Effect } from 'effect'
import { ZodError } from 'zod/v4'

import {
    BadRequestError,
    ForbiddenError,
    ValidationError,
} from '@n0safe-labs/errors'
import { isRecord } from '@n0safe-labs/type-guards'

import { DbError } from '@deployer/effect-infra'
import type { RuntimeConfigurationInvalid } from '@deployer/shared/core/modules/configuration/configuration.errors'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import {
    DomainAlreadyExistsError,
    DomainNotVerifiedError,
    DomainReservedHostError,
    InvalidBasePathFormatError,
    InvalidSubdomainFormatError,
    ProjectDomainNotFoundError,
    ServiceDomainMappingNotFoundError,
    ServiceMappingMismatchError,
    SubdomainConflictError,
    SubdomainNotAllowedError,
} from '@deployer/shared/core/modules/domain/errors/index'

import {
    ProjectConflict,
    ProjectForbidden,
    ProjectInvalid,
    ResourceMissing,
} from './domain/project/project.errors'
import { ProjectInfraFailure } from './project.failures'

/** What a promise-shaped collaborator can refuse with, in domain terms. */
export type AttemptFailure =
    | ProjectInfraFailure
    | ResourceMissing
    | ProjectForbidden
    | ProjectInvalid
    | ProjectConflict

/**
 * Lift a Promise-returning call.
 *
 * Shared platform services are still promise-shaped and refuse with Nest exceptions or their own domain error classes (`ProjectAccessService`
 * throws `NotFoundException` for a missing project): the four statuses a client can act on become the matching
 * domain failure. Any other rejection is an infrastructure failure.
 */
export function attempt<A>(
    run: () => Promise<A>
): Effect.Effect<A, AttemptFailure> {
    return Effect.tryPromise({
        try: run,
        catch: (cause): AttemptFailure => toFailure(cause),
    })
}

/** Lift an Effect from a shared service: its tagged failures become this service's domain failures. */
export function refuse<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, AttemptFailure, R> {
    return Effect.mapError(effect, (cause): AttemptFailure => toFailure(cause))
}

/**
 * Translate a refusal from a promise-shaped collaborator (a Nest exception, or one of the shared
 * domain error classes) into this service's domain failure; anything else is infrastructure.
 */
export function toFailure(cause: unknown): AttemptFailure {
    // The shared domain services refuse with their own error classes.
    if (
        cause instanceof ProjectDomainNotFoundError ||
        cause instanceof ServiceDomainMappingNotFoundError
    ) {
        return new ResourceMissing({ reason: cause.message })
    }
    if (
        cause instanceof DomainAlreadyExistsError ||
        cause instanceof DomainReservedHostError ||
        cause instanceof SubdomainConflictError
    ) {
        return new ProjectConflict({ reason: cause.message })
    }
    if (
        cause instanceof DomainNotVerifiedError ||
        cause instanceof ServiceMappingMismatchError ||
        cause instanceof SubdomainNotAllowedError ||
        cause instanceof InvalidSubdomainFormatError ||
        cause instanceof InvalidBasePathFormatError
    ) {
        return new ProjectInvalid({ reason: cause.message })
    }
    if (cause instanceof HttpException) {
        const reason = cause.message
        switch (cause.getStatus()) {
            case 400:
                return new ProjectInvalid({ reason })
            case 403:
                return new ProjectForbidden({ reason })
            case 404:
                return new ResourceMissing({ reason })
            case 409:
                return new ProjectConflict({ reason })
        }
    }
    // A storage failure is only ever a conflict (a unique index lost a race) or infrastructure.
    if (cause instanceof StorageFailure) {
        return (
            conflictFromUniqueViolation(cause) ??
            new ProjectInfraFailure({ cause })
        )
    }
    // A unique index is a conflict even when the caller never saw the row.
    const conflict = conflictFromUniqueViolation(cause)
    if (conflict) return conflict
    return new ProjectInfraFailure({ cause })
}

/**
 * A Postgres unique violation is a conflict the caller can act on, not an
 * infrastructure failure: the write lost a race the service-layer pre-check
 * could not see. `constraint` is the index name, so the message names the thing
 * that collided; an unknown index still answers 409 without leaking SQL.
 */
const UNIQUE_VIOLATION_REASONS: Record<string, string> = {
    services_project_name_uniq:
        'A service with this name already exists in this project',
    environments_project_name_uniq:
        'An environment with this name already exists in this project',
    environments_project_slug_uniq:
        'An environment with this slug already exists in this project',
    service_environments_unique:
        'This service is already linked to that environment',
}

/** How far down a wrapped error's graph to look for the unique violation. */
const MAX_CAUSE_HOPS = 10

/** Map a driver error to the domain conflict when it is a unique violation. */
export function conflictFromUniqueViolation(
    cause: unknown
): ProjectConflict | null {
    const seen = new Set<object>()
    const queue: Array<{ readonly value: unknown; readonly hops: number }> = [
        { value: cause, hops: 0 },
    ]

    for (let head = 0; head < queue.length; head++) {
        const { value, hops } = queue[head]!
        if (!isRecord(value) || seen.has(value)) continue
        seen.add(value)

        if (value.code === '23505') {
            const constraint = value.constraint
            return new ProjectConflict({
                reason:
                    UNIQUE_VIOLATION_REASONS[String(constraint)] ??
                    'This change collides with an existing row',
            })
        }
        if (hops >= MAX_CAUSE_HOPS) continue

        const enqueue = (next: unknown) => {
            if (isRecord(next)) queue.push({ value: next, hops: hops + 1 })
        }

        if (Cause.isCause(value)) {
            for (const reason of value.reasons) {
                if (Cause.isFailReason(reason)) enqueue(reason.error)
                else if (Cause.isDieReason(reason)) enqueue(reason.defect)
            }
            continue
        }

        if ('cause' in value) enqueue(value.cause)
        if ('reason' in value) enqueue(value.reason)
    }

    return null
}

/**
 * The Effect form of {@link conflictFromUniqueViolation}: a write that loses a
 * race on a unique index fails as a conflict instead of an infrastructure
 * failure. Every other database error keeps its own type.
 */
export function translateUniqueViolation<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E | ProjectConflict, R> {
    return effect.pipe(
        Effect.catchIf(
            (error): error is E & (DbError | StorageFailure) =>
                error instanceof DbError || error instanceof StorageFailure,
            (error) =>
                Effect.fail(conflictFromUniqueViolation(error) ?? error)
        )
    )
}

/**
 * Lift a synchronous rule or parse into the Effect error channel.
 *
 * The rules throw `@n0safe-labs/errors` classes and the parsers throw `ZodError`: the known refusals
 * become the project domain's tagged failures, anything else is a defect (a bug, not a refusal).
 */
export function rule<A>(
    run: () => A
): Effect.Effect<A, ProjectForbidden | ProjectInvalid> {
    return Effect.suspend(
        (): Effect.Effect<A, ProjectForbidden | ProjectInvalid> => {
            try {
                return Effect.succeed(run())
            } catch (error) {
                if (error instanceof ForbiddenError)
                    return Effect.fail(
                        new ProjectForbidden({ reason: error.message })
                    )
                if (
                    error instanceof ValidationError ||
                    error instanceof BadRequestError ||
                    error instanceof ZodError
                ) {
                    return Effect.fail(
                        new ProjectInvalid({ reason: error.message })
                    )
                }
                return Effect.die(error)
            }
        }
    )
}

/** A runtime configuration that does not resolve is the caller's invalid input: the project domain's refusal. */
export function configurationRule<A>(
    resolution: Effect.Effect<A, RuntimeConfigurationInvalid>
): Effect.Effect<A, ProjectInvalid> {
    return resolution.pipe(
        Effect.mapError(
            (error) => new ProjectInvalid({ reason: error.publicMessage() })
        )
    )
}
