import { Context, Effect } from 'effect'

import type {
    RuntimeAppSecretGrant,
    RuntimeAppSecretGrantCreate,
    RuntimeAppSecretGrantList,
    RuntimeAppSecretGrantListQuery,
    RuntimeAppSecretGrantRevokeBody,
    RuntimeAppSecretGrantUpdate,
} from '@deployer/bff-contracts/modules/runtime-app/secret-grants'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppSecretGrantsRepository,
    decodeSecretGrantCursor,
    type RuntimeAppSecretGrantPatch,
    type RuntimeAppSecretGrantScope,
} from '../repositories/runtime-app-secret-grants.repository'
import {
    RuntimeAppSecretGrantConflictError,
    RuntimeAppSecretGrantInvalidError,
    RuntimeAppSecretGrantNotFoundError,
    RuntimeAppSecretGrantStaleError,
} from '../runtime-app-secret-grants.errors'

export type RuntimeAppSecretGrantServiceShape = {
    readonly list: (
        filter: RuntimeAppSecretGrantListQuery
    ) => Effect.Effect<
        RuntimeAppSecretGrantList,
        unknown,
        RuntimeAppSecretGrantsRepository | DatabasePort
    >
    readonly get: (
        id: string
    ) => Effect.Effect<
        RuntimeAppSecretGrant,
        unknown,
        RuntimeAppSecretGrantsRepository | DatabasePort
    >
    readonly create: (
        userId: string,
        input: RuntimeAppSecretGrantCreate,
        now?: Date
    ) => Effect.Effect<
        RuntimeAppSecretGrant,
        unknown,
        RuntimeAppSecretGrantsRepository | DatabasePort
    >
    readonly update: (
        userId: string,
        id: string,
        input: RuntimeAppSecretGrantUpdate,
        now?: Date
    ) => Effect.Effect<
        RuntimeAppSecretGrant,
        unknown,
        RuntimeAppSecretGrantsRepository | DatabasePort
    >
    readonly revoke: (
        userId: string,
        id: string,
        input: RuntimeAppSecretGrantRevokeBody,
        now?: Date
    ) => Effect.Effect<
        RuntimeAppSecretGrant,
        unknown,
        RuntimeAppSecretGrantsRepository | DatabasePort
    >
}

function invalid(reason: string): RuntimeAppSecretGrantInvalidError {
    return new RuntimeAppSecretGrantInvalidError({ reason })
}

function parseFutureExpiry(
    value: string | null | undefined,
    now: Date
):
    | { readonly ok: true; readonly value: Date | null | undefined }
    | {
          readonly ok: false
          readonly error: RuntimeAppSecretGrantInvalidError
      } {
    if (value === undefined) return { ok: true, value: undefined }
    if (value === null) return { ok: true, value: null }
    const date = new Date(value)
    if (Number.isNaN(date.getTime()) || date.getTime() <= now.getTime()) {
        return {
            ok: false,
            error: invalid('Secret grant expiry must be a future timestamp.'),
        }
    }
    return { ok: true, value: date }
}

function auditBase(
    organizationId: string,
    grant: RuntimeAppSecretGrant,
    userId: string,
    action:
        'secret_grant.create' | 'secret_grant.update' | 'secret_grant.revoke',
    metadata: Record<string, unknown>,
    reason: string | null = null
) {
    return {
        organizationId,
        projectId: grant.projectId,
        environmentId: grant.environmentId,
        serviceId: grant.serviceId,
        deploymentId: grant.deploymentId,
        action,
        resourceType: 'secret_grant',
        resourceId: grant.id,
        outcome: 'allowed' as const,
        reason,
        metadata: { actorUserId: userId, ...metadata },
    }
}

class RuntimeAppSecretGrantServiceImpl implements RuntimeAppSecretGrantServiceShape {
    list(
        filter: RuntimeAppSecretGrantListQuery
    ): ReturnType<RuntimeAppSecretGrantServiceShape['list']> {
        return Effect.gen(function* () {
            if (
                filter.cursor !== undefined &&
                decodeSecretGrantCursor(filter.cursor) === null
            ) {
                return yield* Effect.fail(
                    invalid('Invalid secret grant cursor.')
                )
            }
            const repository = yield* RuntimeAppSecretGrantsRepository
            return yield* repository.list(filter)
        })
    }

    get(id: string): ReturnType<RuntimeAppSecretGrantServiceShape['get']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppSecretGrantsRepository
            const grant = yield* repository.findById(id)
            if (grant === null) {
                return yield* Effect.fail(
                    new RuntimeAppSecretGrantNotFoundError({ grantId: id })
                )
            }
            return grant
        })
    }

    create(
        userId: string,
        input: RuntimeAppSecretGrantCreate,
        now: Date = new Date()
    ): ReturnType<RuntimeAppSecretGrantServiceShape['create']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const expiresAt = parseFutureExpiry(input.expiresAt, now)
            if (!expiresAt.ok) return yield* Effect.fail(expiresAt.error)
            const scope: RuntimeAppSecretGrantScope = {
                projectId: input.projectId,
                environmentId: input.environmentId,
                serviceId: input.serviceId,
            }
            if (scope.environmentId !== null && scope.projectId === null) {
                return yield* Effect.fail(
                    invalid(
                        'An environment-scoped secret grant needs a project.'
                    )
                )
            }
            const repository = yield* RuntimeAppSecretGrantsRepository
            const duplicate = yield* repository.findByScope(
                scope,
                input.secretRef
            )
            if (duplicate !== null) {
                return yield* Effect.fail(
                    new RuntimeAppSecretGrantConflictError({
                        reason: 'grant_exists',
                    })
                )
            }
            const grant = yield* repository.insert({
                ...input,
                expiresAt: expiresAt.value ?? null,
                createdBy: userId,
            })
            yield* repository.recordAudit(
                auditBase(
                    organizationId,
                    grant,
                    userId,
                    'secret_grant.create',
                    {
                        secretRef: grant.secretRef,
                        pathPrefix: grant.pathPrefix,
                        allowRead: grant.allowRead,
                        allowRotate: grant.allowRotate,
                        allowWrite: grant.allowWrite,
                        stepUpRequired: grant.stepUpRequired,
                        rotationIntervalSeconds: grant.rotationIntervalSeconds,
                        expiresAt: grant.expiresAt,
                        revision: grant.revision,
                    }
                )
            )
            return grant
        })
    }

    update(
        userId: string,
        id: string,
        input: RuntimeAppSecretGrantUpdate,
        now: Date = new Date()
    ): ReturnType<RuntimeAppSecretGrantServiceShape['update']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppSecretGrantsRepository
            const existing = yield* repository.findById(id)
            if (existing === null) {
                return yield* Effect.fail(
                    new RuntimeAppSecretGrantNotFoundError({ grantId: id })
                )
            }
            if (existing.revision !== input.revision) {
                return yield* Effect.fail(
                    new RuntimeAppSecretGrantStaleError({
                        expectedRevision: input.revision,
                    })
                )
            }
            const expiresAt = parseFutureExpiry(input.expiresAt, now)
            if (!expiresAt.ok) return yield* Effect.fail(expiresAt.error)
            const nextScope: RuntimeAppSecretGrantScope = {
                projectId:
                    input.projectId === undefined
                        ? existing.projectId
                        : input.projectId,
                environmentId:
                    input.environmentId === undefined
                        ? existing.environmentId
                        : input.environmentId,
                serviceId:
                    input.serviceId === undefined
                        ? existing.serviceId
                        : input.serviceId,
            }
            if (
                nextScope.environmentId !== null &&
                nextScope.projectId === null
            ) {
                return yield* Effect.fail(
                    invalid(
                        'An environment-scoped secret grant needs a project.'
                    )
                )
            }
            const nextSecretRef = input.secretRef ?? existing.secretRef
            const duplicate = yield* repository.findByScope(
                nextScope,
                nextSecretRef
            )
            if (duplicate !== null && duplicate.id !== existing.id) {
                return yield* Effect.fail(
                    new RuntimeAppSecretGrantConflictError({
                        reason: 'grant_exists',
                    })
                )
            }
            const patch: RuntimeAppSecretGrantPatch = {
                ...(input.projectId === undefined
                    ? {}
                    : { projectId: input.projectId }),
                ...(input.environmentId === undefined
                    ? {}
                    : { environmentId: input.environmentId }),
                ...(input.serviceId === undefined
                    ? {}
                    : { serviceId: input.serviceId }),
                ...(input.deploymentId === undefined
                    ? {}
                    : { deploymentId: input.deploymentId }),
                ...(input.secretRef === undefined
                    ? {}
                    : { secretRef: input.secretRef }),
                ...(input.pathPrefix === undefined
                    ? {}
                    : { pathPrefix: input.pathPrefix }),
                ...(input.allowRead === undefined
                    ? {}
                    : { allowRead: input.allowRead }),
                ...(input.allowRotate === undefined
                    ? {}
                    : { allowRotate: input.allowRotate }),
                ...(input.allowWrite === undefined
                    ? {}
                    : { allowWrite: input.allowWrite }),
                ...(input.stepUpRequired === undefined
                    ? {}
                    : { stepUpRequired: input.stepUpRequired }),
                ...(input.rotationIntervalSeconds === undefined
                    ? {}
                    : {
                          rotationIntervalSeconds:
                              input.rotationIntervalSeconds,
                      }),
                ...(expiresAt.value === undefined
                    ? {}
                    : { expiresAt: expiresAt.value }),
            }
            const updated = yield* repository.update({
                id,
                expectedRevision: input.revision,
                patch,
                now,
            })
            if (updated === null) {
                return yield* Effect.fail(
                    new RuntimeAppSecretGrantStaleError({
                        expectedRevision: input.revision,
                    })
                )
            }
            yield* repository.recordAudit(
                auditBase(
                    organizationId,
                    updated,
                    userId,
                    'secret_grant.update',
                    {
                        secretRef: updated.secretRef,
                        pathPrefix: updated.pathPrefix,
                        allowRead: updated.allowRead,
                        allowRotate: updated.allowRotate,
                        allowWrite: updated.allowWrite,
                        stepUpRequired: updated.stepUpRequired,
                        rotationIntervalSeconds:
                            updated.rotationIntervalSeconds,
                        expiresAt: updated.expiresAt,
                        revision: updated.revision,
                    }
                )
            )
            return updated
        })
    }

    revoke(
        userId: string,
        id: string,
        input: RuntimeAppSecretGrantRevokeBody,
        now: Date = new Date()
    ): ReturnType<RuntimeAppSecretGrantServiceShape['revoke']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppSecretGrantsRepository
            const existing = yield* repository.findById(id)
            if (existing === null) {
                return yield* Effect.fail(
                    new RuntimeAppSecretGrantNotFoundError({ grantId: id })
                )
            }
            if (existing.revokedAt !== null) {
                return existing
            }
            if (existing.revision !== input.revision) {
                return yield* Effect.fail(
                    new RuntimeAppSecretGrantStaleError({
                        expectedRevision: input.revision,
                    })
                )
            }
            const revoked = yield* repository.revoke({
                id,
                expectedRevision: input.revision,
                now,
            })
            if (revoked === null) {
                return yield* Effect.fail(
                    new RuntimeAppSecretGrantStaleError({
                        expectedRevision: input.revision,
                    })
                )
            }
            yield* repository.recordAudit(
                auditBase(
                    organizationId,
                    revoked,
                    userId,
                    'secret_grant.revoke',
                    {
                        secretRef: revoked.secretRef,
                        revision: revoked.revision,
                        revokedAt: revoked.revokedAt,
                    },
                    input.reason
                )
            )
            return revoked
        })
    }
}

export class RuntimeAppSecretGrantsService extends Context.Service<
    RuntimeAppSecretGrantsService,
    RuntimeAppSecretGrantServiceShape
>()('bff/RuntimeAppSecretGrantsService') {
    static readonly live = RuntimeAppSecretGrantServiceImpl
}
