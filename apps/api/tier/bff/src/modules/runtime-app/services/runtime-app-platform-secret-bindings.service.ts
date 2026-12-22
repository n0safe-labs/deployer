import { Context, Effect } from 'effect'

import {
    runtimeAppPlatformSecretBindingSealedReference,
    type RuntimeAppPlatformSecretBinding,
    type RuntimeAppPlatformSecretBindingCreate,
    type RuntimeAppPlatformSecretBindingList,
    type RuntimeAppPlatformSecretBindingListQuery,
    type RuntimeAppPlatformSecretBindingRevoke,
} from '@deployer/bff-contracts/modules/runtime-app/platform-secret-bindings'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppPlatformSecretBindingsRepository,
    type RuntimeAppPlatformSecretBindingRecord,
} from '../repositories/runtime-app-platform-secret-bindings.repository'
import {
    RuntimeAppPlatformSecretBindingConflictError,
    RuntimeAppPlatformSecretBindingInvalidError,
    RuntimeAppPlatformSecretBindingNotFoundError,
} from '../runtime-app-platform-secret-bindings.errors'

export type RuntimeAppPlatformSecretBindingCursor = {
    readonly createdAt: Date
    readonly id: string
}

export function encodeRuntimeAppPlatformSecretBindingCursor(
    cursor: RuntimeAppPlatformSecretBindingCursor
): string {
    return Buffer.from(
        JSON.stringify({
            createdAt: cursor.createdAt.toISOString(),
            id: cursor.id,
        }),
        'utf8'
    ).toString('base64url')
}

export function decodeRuntimeAppPlatformSecretBindingCursor(
    raw: string
): RuntimeAppPlatformSecretBindingCursor | null {
    try {
        const parsed: unknown = JSON.parse(
            Buffer.from(raw, 'base64url').toString('utf8')
        )
        if (parsed === null || typeof parsed !== 'object') return null
        const record = parsed as Record<string, unknown>
        if (typeof record.id !== 'string' || record.id.length === 0) {
            return null
        }
        if (typeof record.createdAt !== 'string') return null
        const createdAt = new Date(record.createdAt)
        if (Number.isNaN(createdAt.getTime())) return null
        return { createdAt, id: record.id }
    } catch {
        return null
    }
}

function effectiveStatus(
    record: Pick<RuntimeAppPlatformSecretBindingRecord, 'status' | 'expiresAt'>,
    now: Date
): RuntimeAppPlatformSecretBinding['status'] {
    if (record.status === 'active' && record.expiresAt !== null) {
        if (record.expiresAt.getTime() <= now.getTime()) return 'expired'
    }
    return record.status
}

const isoOrNull = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

/** Metadata-only view; never includes the sealed reference or secret value. */
export function toRuntimeAppPlatformSecretBindingView(
    record: RuntimeAppPlatformSecretBindingRecord,
    now: Date
): RuntimeAppPlatformSecretBinding {
    return {
        id: record.id,
        organizationId: record.organizationId,
        projectId: record.projectId,
        environmentId: record.environmentId,
        environment: record.environment,
        serviceId: record.serviceId,
        deploymentId: record.deploymentId,
        workloadId: record.workloadId,
        grantId: record.grantId,
        platformSecretId: record.platformSecretId,
        platformSecretKey: record.platformSecretKey,
        versionMode: record.versionMode,
        pinnedVersion: record.pinnedVersion,
        status: effectiveStatus(record, now),
        expiresAt: isoOrNull(record.expiresAt),
        rotatedAt: isoOrNull(record.rotatedAt),
        revision: record.revision,
        createdBy: record.createdBy,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

export type RuntimeAppPlatformSecretBindingsServiceShape = {
    readonly list: (
        query: RuntimeAppPlatformSecretBindingListQuery
    ) => Effect.Effect<
        RuntimeAppPlatformSecretBindingList,
        unknown,
        RuntimeAppPlatformSecretBindingsRepository | DatabasePort
    >
    readonly get: (
        bindingId: string
    ) => Effect.Effect<
        RuntimeAppPlatformSecretBinding,
        unknown,
        RuntimeAppPlatformSecretBindingsRepository | DatabasePort
    >
    readonly create: (
        userId: string,
        input: RuntimeAppPlatformSecretBindingCreate,
        now?: Date
    ) => Effect.Effect<
        RuntimeAppPlatformSecretBinding,
        unknown,
        RuntimeAppPlatformSecretBindingsRepository | DatabasePort
    >
    readonly revoke: (
        userId: string,
        bindingId: string,
        input: RuntimeAppPlatformSecretBindingRevoke,
        now?: Date
    ) => Effect.Effect<
        RuntimeAppPlatformSecretBinding,
        unknown,
        RuntimeAppPlatformSecretBindingsRepository | DatabasePort
    >
}

const invalid = (reason: string) =>
    new RuntimeAppPlatformSecretBindingInvalidError({ reason })

const VALID_KINDS = new Set(['string', 'secret', 'file'])

class RuntimeAppPlatformSecretBindingsServiceImpl implements RuntimeAppPlatformSecretBindingsServiceShape {
    list(
        query: RuntimeAppPlatformSecretBindingListQuery
    ): ReturnType<RuntimeAppPlatformSecretBindingsServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppPlatformSecretBindingsRepository
            const now = new Date()
            let cursor: RuntimeAppPlatformSecretBindingCursor | null = null
            if (query.cursor !== undefined) {
                cursor = decodeRuntimeAppPlatformSecretBindingCursor(
                    query.cursor
                )
                if (cursor === null) {
                    return yield* Effect.fail(
                        invalid('The list cursor is invalid.')
                    )
                }
            }
            const limit = query.limit
            const rows = yield* repository.list({
                filter: query,
                limit: limit + 1,
                cursor,
                now,
            })
            const page = rows.slice(0, limit)
            const last = page[page.length - 1]
            const nextCursor =
                rows.length > limit && last !== undefined
                    ? encodeRuntimeAppPlatformSecretBindingCursor({
                          createdAt: last.createdAt,
                          id: last.id,
                      })
                    : null
            return {
                bindings: page.map((row) =>
                    toRuntimeAppPlatformSecretBindingView(row, now)
                ),
                nextCursor,
                generatedAt: now.toISOString(),
            }
        })
    }

    get(
        bindingId: string
    ): ReturnType<RuntimeAppPlatformSecretBindingsServiceShape['get']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppPlatformSecretBindingsRepository
            const record = yield* repository.findById(bindingId)
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeAppPlatformSecretBindingNotFoundError({
                        bindingId,
                    })
                )
            }
            return toRuntimeAppPlatformSecretBindingView(record, new Date())
        })
    }

    create(
        userId: string,
        input: RuntimeAppPlatformSecretBindingCreate,
        now: Date = new Date()
    ): ReturnType<RuntimeAppPlatformSecretBindingsServiceShape['create']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppPlatformSecretBindingsRepository
            const projectId = input.projectId ?? null
            const environmentId = input.environmentId ?? null
            const deploymentId = input.deploymentId ?? null
            const workloadId = input.workloadId ?? null
            const versionMode = input.versionMode
            let targetPinnedVersion: number | null = null
            if (versionMode === 'pinned') {
                const pinnedVersion = input.pinnedVersion ?? null
                if (
                    pinnedVersion === null ||
                    !Number.isInteger(pinnedVersion) ||
                    pinnedVersion < 1
                ) {
                    return yield* Effect.fail(
                        invalid(
                            'A pinned binding requires a positive pinnedVersion.'
                        )
                    )
                }
                targetPinnedVersion = pinnedVersion
            } else if (input.pinnedVersion !== undefined) {
                return yield* Effect.fail(
                    invalid('A latest binding must not set pinnedVersion.')
                )
            }
            if (environmentId !== null && projectId === null) {
                return yield* Effect.fail(
                    invalid('An environment-scoped binding needs a project.')
                )
            }
            let expiresAt: Date | null = null
            if (input.expiresAt !== undefined) {
                expiresAt = new Date(input.expiresAt)
                if (
                    Number.isNaN(expiresAt.getTime()) ||
                    expiresAt.getTime() <= now.getTime()
                ) {
                    return yield* Effect.fail(
                        invalid('Binding expiry must be a future timestamp.')
                    )
                }
            }

            const serviceOwner = yield* repository.findServiceOwner(
                input.serviceId
            )
            if (serviceOwner?.organizationId !== organizationId) {
                return yield* Effect.fail(
                    invalid(
                        'The selected service does not exist in this organization.'
                    )
                )
            }
            if (projectId !== null && serviceOwner.projectId !== projectId) {
                return yield* Effect.fail(
                    invalid(
                        'The service does not belong to the selected project.'
                    )
                )
            }
            if (environmentId !== null) {
                const environmentOwner =
                    yield* repository.findEnvironmentOwner(environmentId)
                if (
                    environmentOwner?.organizationId !== organizationId ||
                    environmentOwner.projectId !== projectId
                ) {
                    return yield* Effect.fail(
                        invalid(
                            'The environment does not belong to the selected project.'
                        )
                    )
                }
            }

            const secret =
                input.platformSecretId !== undefined
                    ? yield* repository.findPlatformSecretById(
                          input.platformSecretId
                      )
                    : yield* repository.findPlatformSecretByKey({
                          projectId,
                          environmentId,
                          key: input.platformSecretKey ?? '',
                      })
            if (secret?.organizationId !== organizationId) {
                return yield* Effect.fail(
                    invalid(
                        'The selected platform secret does not exist in this organization.'
                    )
                )
            }
            if (secret.projectId !== null && secret.projectId !== projectId) {
                return yield* Effect.fail(
                    invalid(
                        'The platform secret is not available in the selected project.'
                    )
                )
            }
            if (
                secret.environmentId !== null &&
                secret.environmentId !== environmentId
            ) {
                return yield* Effect.fail(
                    invalid(
                        'The platform secret is not available in the selected environment.'
                    )
                )
            }

            const targetVersion = targetPinnedVersion ?? secret.currentVersion
            const version = yield* repository.findPlatformSecretVersion(
                secret.id,
                targetVersion
            )
            if (version === null) {
                return yield* Effect.fail(
                    invalid(
                        `Platform secret version ${String(targetVersion)} is not available.`
                    )
                )
            }
            if (version.status !== 'active' || !VALID_KINDS.has(version.kind)) {
                return yield* Effect.fail(
                    invalid(
                        version.status === 'retired'
                            ? 'Platform secret version is retired; choose an active version.'
                            : 'Platform secret version kind is not supported.'
                    )
                )
            }

            const grant = yield* repository.findGrantById(input.grantId)
            if (grant?.organizationId !== organizationId) {
                return yield* Effect.fail(
                    invalid(
                        'The selected secret grant does not exist in this organization.'
                    )
                )
            }
            if (
                grant.serviceId !== null &&
                grant.serviceId !== input.serviceId
            ) {
                return yield* Effect.fail(
                    invalid('The secret grant is not scoped to this service.')
                )
            }
            if (grant.projectId !== null && grant.projectId !== projectId) {
                return yield* Effect.fail(
                    invalid('The secret grant is not scoped to this project.')
                )
            }
            if (
                grant.environmentId !== null &&
                grant.environmentId !== environmentId
            ) {
                return yield* Effect.fail(
                    invalid(
                        'The secret grant is not scoped to this environment.'
                    )
                )
            }
            if (
                grant.deploymentId !== null &&
                grant.deploymentId !== deploymentId
            ) {
                return yield* Effect.fail(
                    invalid(
                        'The secret grant is not scoped to this deployment.'
                    )
                )
            }
            if (grant.revokedAt !== null) {
                return yield* Effect.fail(
                    invalid('The secret grant is revoked.')
                )
            }
            if (
                grant.expiresAt !== null &&
                grant.expiresAt.getTime() <= now.getTime()
            ) {
                return yield* Effect.fail(
                    invalid('The secret grant has expired.')
                )
            }
            const platformSecretRef = `platform-secret:${secret.key}`
            const grantCoversSecret =
                grant.secretRef === platformSecretRef ||
                (typeof grant.pathPrefix === 'string' &&
                    grant.pathPrefix.length > 0 &&
                    platformSecretRef.startsWith(grant.pathPrefix))
            if (!grantCoversSecret) {
                yield* repository.recordAudit({
                    organizationId,
                    projectId,
                    environmentId,
                    serviceId: input.serviceId,
                    deploymentId,
                    workloadId,
                    action: 'platform_secret_binding.create',
                    resourceType: 'platform_secret_binding',
                    resourceId: null,
                    outcome: 'denied',
                    reason: 'grant_denied',
                    metadata: {
                        actorUserId: userId,
                        grantId: grant.id,
                        platformSecretId: secret.id,
                        platformSecretKey: secret.key,
                    },
                    createdAt: now,
                })
                return yield* Effect.fail(
                    invalid(
                        'The secret grant does not cover this platform secret.'
                    )
                )
            }

            const duplicate = yield* repository.findActiveDuplicate({
                serviceId: input.serviceId,
                deploymentId,
                platformSecretId: secret.id,
                now,
            })
            if (duplicate) {
                return yield* Effect.fail(
                    new RuntimeAppPlatformSecretBindingConflictError({
                        reason: 'active_binding_exists',
                    })
                )
            }

            const sealedReference =
                runtimeAppPlatformSecretBindingSealedReference({
                    platformSecretId: secret.id,
                    platformSecretKey: secret.key,
                    versionMode,
                    pinnedVersion: targetPinnedVersion,
                })
            const created = yield* repository.insert({
                projectId,
                environmentId,
                serviceId: input.serviceId,
                deploymentId,
                workloadId,
                grantId: grant.id,
                platformSecretId: secret.id,
                platformSecretKey: secret.key,
                versionMode,
                pinnedVersion: targetPinnedVersion,
                sealedReference,
                expiresAt,
                metadata: input.metadata ?? {},
                createdBy: userId,
                createdAt: now,
                updatedAt: now,
            })
            yield* repository.recordAudit({
                organizationId,
                projectId: created.projectId,
                environmentId: created.environmentId,
                serviceId: created.serviceId,
                deploymentId: created.deploymentId,
                workloadId: created.workloadId,
                action: 'platform_secret_binding.create',
                resourceType: 'platform_secret_binding',
                resourceId: created.id,
                outcome: 'allowed',
                metadata: {
                    actorUserId: userId,
                    grantId: created.grantId,
                    platformSecretId: created.platformSecretId,
                    platformSecretKey: created.platformSecretKey,
                    versionMode: created.versionMode,
                    pinnedVersion: created.pinnedVersion,
                    expiresAt: created.expiresAt?.toISOString() ?? null,
                    revision: created.revision,
                },
                createdAt: now,
            })
            return toRuntimeAppPlatformSecretBindingView(created, now)
        })
    }

    revoke(
        userId: string,
        bindingId: string,
        input: RuntimeAppPlatformSecretBindingRevoke,
        now: Date = new Date()
    ): ReturnType<RuntimeAppPlatformSecretBindingsServiceShape['revoke']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppPlatformSecretBindingsRepository
            const current = yield* repository.findById(bindingId)
            if (current === null) {
                return yield* Effect.fail(
                    new RuntimeAppPlatformSecretBindingNotFoundError({
                        bindingId,
                    })
                )
            }
            if (current.status === 'revoked') {
                return toRuntimeAppPlatformSecretBindingView(current, now)
            }
            const revoked = yield* repository.revoke({
                id: bindingId,
                revokedBy: userId,
                now,
            })
            if (revoked === null) {
                const reloaded = yield* repository.findById(bindingId)
                if (reloaded === null) {
                    return yield* Effect.fail(
                        new RuntimeAppPlatformSecretBindingNotFoundError({
                            bindingId,
                        })
                    )
                }
                return toRuntimeAppPlatformSecretBindingView(reloaded, now)
            }
            yield* repository.recordAudit({
                organizationId,
                projectId: revoked.projectId,
                environmentId: revoked.environmentId,
                serviceId: revoked.serviceId,
                deploymentId: revoked.deploymentId,
                workloadId: revoked.workloadId,
                action: 'platform_secret_binding.revoke',
                resourceType: 'platform_secret_binding',
                resourceId: revoked.id,
                outcome: 'allowed',
                reason: input.reason ?? null,
                metadata: {
                    actorUserId: userId,
                    revision: revoked.revision,
                    reason: input.reason ?? null,
                },
                createdAt: now,
            })
            return toRuntimeAppPlatformSecretBindingView(revoked, now)
        })
    }
}

export class RuntimeAppPlatformSecretBindingsService extends Context.Service<
    RuntimeAppPlatformSecretBindingsService,
    RuntimeAppPlatformSecretBindingsServiceShape
>()('bff/RuntimeAppPlatformSecretBindingsService') {
    static readonly live = RuntimeAppPlatformSecretBindingsServiceImpl
}
