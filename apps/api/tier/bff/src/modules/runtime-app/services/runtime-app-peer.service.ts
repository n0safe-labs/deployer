import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import {
    derivePeerKeyMaterial,
    hashPeerKeyMaterial,
    type RuntimeAppPeerGrant,
    type RuntimeAppPeerGrantCreate,
    type RuntimeAppPeerGrantList,
    type RuntimeAppPeerGrantListQuery,
    type RuntimeAppPeerGrantRevokeBody,
    type RuntimeAppPeerKey,
    type RuntimeAppPeerKeyList,
    type RuntimeAppPeerKeyListQuery,
    type RuntimeAppPeerKeyRetireInput,
    type RuntimeAppPeerKeyRevokeInput,
    type RuntimeAppPeerKeyRotateInput,
} from '@deployer/bff-contracts/modules/runtime-app/peer'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeAppPeerRepository } from '../repositories/runtime-app-peer.repository'
import {
    RuntimeAppPeerGrantConflictError,
    RuntimeAppPeerGrantInvalidError,
    RuntimeAppPeerGrantNotFoundError,
    RuntimeAppPeerGrantStaleError,
    RuntimeAppPeerKeyNotFoundError,
    RuntimeAppPeerKeyUnavailableError,
} from '../runtime-app-peer.errors'

const DEFAULT_KEY_OVERLAP_SECONDS = 300
const MAX_KEY_OVERLAP_SECONDS = 86_400

export type RuntimeAppPeerServiceShape = {
    readonly list: (
        filter: RuntimeAppPeerGrantListQuery
    ) => Effect.Effect<
        RuntimeAppPeerGrantList,
        unknown,
        RuntimeAppPeerRepository | DatabasePort
    >
    readonly create: (
        userId: string,
        input: RuntimeAppPeerGrantCreate,
        now?: Date
    ) => Effect.Effect<
        RuntimeAppPeerGrant,
        unknown,
        RuntimeAppPeerRepository | DatabasePort
    >
    readonly revoke: (
        userId: string,
        id: string,
        input: RuntimeAppPeerGrantRevokeBody
    ) => Effect.Effect<
        RuntimeAppPeerGrant,
        unknown,
        RuntimeAppPeerRepository | DatabasePort
    >
    readonly listKeys: (
        grantId: string,
        filter?: RuntimeAppPeerKeyListQuery
    ) => Effect.Effect<
        RuntimeAppPeerKeyList,
        unknown,
        RuntimeAppPeerRepository | DatabasePort
    >
    readonly rotateKey: (
        userId: string,
        grantId: string,
        input: RuntimeAppPeerKeyRotateInput,
        now?: Date
    ) => Effect.Effect<
        RuntimeAppPeerKey,
        unknown,
        RuntimeAppPeerRepository | DatabasePort | PlatformSecret
    >
    readonly retireKey: (
        userId: string,
        grantId: string,
        keyId: string,
        input: RuntimeAppPeerKeyRetireInput,
        now?: Date
    ) => Effect.Effect<
        RuntimeAppPeerKey,
        unknown,
        RuntimeAppPeerRepository | DatabasePort
    >
    readonly revokeKey: (
        userId: string,
        grantId: string,
        keyId: string,
        input: RuntimeAppPeerKeyRevokeInput,
        now?: Date
    ) => Effect.Effect<
        RuntimeAppPeerKey,
        unknown,
        RuntimeAppPeerRepository | DatabasePort
    >
}

/** Clamp the overlap window the operator asked for into the supported 0..24h range. */
export function normalizeKeyOverlapSeconds(value: number | undefined): number {
    if (value === undefined || !Number.isFinite(value)) {
        return DEFAULT_KEY_OVERLAP_SECONDS
    }
    return Math.min(MAX_KEY_OVERLAP_SECONDS, Math.max(0, Math.trunc(value)))
}

const SCOPE_PATTERN = /^[a-z][a-z0-9_.:-]{0,63}$/
const AUDIENCE_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,199}$/

const invalid = (reason: string) =>
    new RuntimeAppPeerGrantInvalidError({ reason })

function uniqueStrings(values: readonly string[]): string[] {
    return [...new Set(values)]
}

/** Validate and normalize the operator-provided peer grant lists. */
export function validatePeerGrantFields(input: {
    readonly sourceServiceId: string
    readonly targetServiceId: string
    readonly allowedScopes: readonly string[]
    readonly allowedAudiences: readonly string[]
    readonly expiresAt: string | null
    readonly now?: Date
}):
    | {
          readonly ok: true
          readonly scopes: string[]
          readonly audiences: string[]
          readonly expiresAt: Date | null
      }
    | { readonly ok: false; readonly reason: string } {
    if (input.sourceServiceId === input.targetServiceId) {
        return {
            ok: false,
            reason: 'Source and target service must be different.',
        }
    }
    const scopes = uniqueStrings(input.allowedScopes)
    if (
        scopes.length === 0 ||
        scopes.some((scope) => !SCOPE_PATTERN.test(scope))
    ) {
        return {
            ok: false,
            reason: 'Each peer scope must be a lowercase identifier.',
        }
    }
    const audiences = uniqueStrings(input.allowedAudiences)
    if (
        audiences.length === 0 ||
        audiences.some((audience) => !AUDIENCE_PATTERN.test(audience))
    ) {
        return {
            ok: false,
            reason: 'Each peer audience must be a lowercase identifier.',
        }
    }
    let expiresAt: Date | null = null
    if (input.expiresAt !== null) {
        expiresAt = new Date(input.expiresAt)
        if (
            Number.isNaN(expiresAt.getTime()) ||
            expiresAt.getTime() <= (input.now ?? new Date()).getTime()
        ) {
            return {
                ok: false,
                reason: 'Peer grant expiry must be a future timestamp.',
            }
        }
    }
    return { ok: true, scopes, audiences, expiresAt }
}

class RuntimeAppPeerServiceImpl implements RuntimeAppPeerServiceShape {
    list(
        filter: RuntimeAppPeerGrantListQuery
    ): ReturnType<RuntimeAppPeerServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppPeerRepository
            const records = yield* repository.list(filter)
            return { grants: [...records] }
        })
    }

    create(
        userId: string,
        input: RuntimeAppPeerGrantCreate,
        now: Date = new Date()
    ): ReturnType<RuntimeAppPeerServiceShape['create']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const validated = validatePeerGrantFields({
                sourceServiceId: input.sourceServiceId,
                targetServiceId: input.targetServiceId,
                allowedScopes: input.allowedScopes,
                allowedAudiences: input.allowedAudiences,
                expiresAt: input.expiresAt,
                now,
            })
            if (!validated.ok) return yield* invalid(validated.reason)

            const projectId = input.projectId ?? null
            const environmentId = input.environmentId ?? null
            const repository = yield* RuntimeAppPeerRepository

            const sourceOwner = yield* repository.findServiceOwner(
                input.sourceServiceId
            )
            if (sourceOwner?.organizationId !== organizationId) {
                return yield* invalid(
                    'The source service does not belong to this organization.'
                )
            }
            const targetOwner = yield* repository.findServiceOwner(
                input.targetServiceId
            )
            if (targetOwner?.organizationId !== organizationId) {
                return yield* invalid(
                    'The target service does not belong to this organization.'
                )
            }
            if (
                projectId !== null &&
                (sourceOwner.projectId !== projectId ||
                    targetOwner.projectId !== projectId)
            ) {
                return yield* invalid(
                    'Both services must belong to the selected project.'
                )
            }
            if (environmentId !== null) {
                if (projectId === null) {
                    return yield* invalid(
                        'An environment-scoped peer grant needs a project.'
                    )
                }
                const environmentOwner =
                    yield* repository.findEnvironmentOwner(environmentId)
                if (
                    environmentOwner?.organizationId !== organizationId ||
                    environmentOwner.projectId !== projectId
                ) {
                    return yield* invalid(
                        'The environment does not belong to the selected project.'
                    )
                }
            }

            const duplicate = yield* repository.findActivePair({
                sourceServiceId: input.sourceServiceId,
                targetServiceId: input.targetServiceId,
                environmentId,
            })
            if (duplicate) {
                return yield* new RuntimeAppPeerGrantConflictError({
                    reason: 'active_grant_exists',
                })
            }

            const grant = yield* repository.insert({
                projectId,
                environmentId,
                sourceServiceId: input.sourceServiceId,
                targetServiceId: input.targetServiceId,
                allowedScopes: validated.scopes,
                allowedAudiences: validated.audiences,
                enabled: input.enabled,
                expiresAt: validated.expiresAt,
                reason: input.reason ?? null,
                createdBy: userId,
            })
            yield* repository.recordAudit({
                organizationId,
                projectId: grant.projectId,
                environmentId: grant.environmentId,
                serviceId: grant.sourceServiceId,
                action: 'auth.peer.grant.create',
                resourceType: 'peer_grant',
                resourceId: grant.id,
                outcome: 'allowed',
                metadata: {
                    actorUserId: userId,
                    sourceServiceId: grant.sourceServiceId,
                    targetServiceId: grant.targetServiceId,
                    allowedScopes: grant.allowedScopes,
                    allowedAudiences: grant.allowedAudiences,
                    enabled: grant.enabled,
                    expiresAt: grant.expiresAt,
                },
            })
            return grant
        })
    }

    revoke(
        userId: string,
        id: string,
        input: RuntimeAppPeerGrantRevokeBody
    ): ReturnType<RuntimeAppPeerServiceShape['revoke']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppPeerRepository
            const current = yield* repository.findById(id)
            if (current === null) {
                return yield* new RuntimeAppPeerGrantNotFoundError({
                    grantId: id,
                })
            }
            if (current.revision !== input.revision) {
                return yield* new RuntimeAppPeerGrantStaleError({
                    expectedRevision: input.revision,
                })
            }
            if (current.status === 'revoked') {
                return yield* invalid('The peer grant is already revoked.')
            }
            const updated = yield* repository.revoke({
                id,
                expectedRevision: input.revision,
                revokedBy: userId,
                reason: input.reason ?? null,
            })
            if (updated === null) {
                return yield* new RuntimeAppPeerGrantStaleError({
                    expectedRevision: input.revision,
                })
            }
            yield* repository.recordAudit({
                organizationId,
                projectId: updated.projectId,
                environmentId: updated.environmentId,
                serviceId: updated.sourceServiceId,
                action: 'auth.peer.grant.revoke',
                resourceType: 'peer_grant',
                resourceId: updated.id,
                outcome: 'allowed',
                reason: input.reason ?? null,
                metadata: {
                    actorUserId: userId,
                    sourceServiceId: updated.sourceServiceId,
                    targetServiceId: updated.targetServiceId,
                    revision: updated.revision,
                },
            })
            return updated
        })
    }

    listKeys(
        grantId: string,
        filter: RuntimeAppPeerKeyListQuery = {}
    ): ReturnType<RuntimeAppPeerServiceShape['listKeys']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppPeerRepository
            const grant = yield* repository.findById(grantId)
            if (grant === null) {
                return yield* new RuntimeAppPeerGrantNotFoundError({
                    grantId,
                })
            }
            const keys = yield* repository.listKeys(grant.id, filter)
            return { keys: [...keys] }
        })
    }

    rotateKey(
        userId: string,
        grantId: string,
        input: RuntimeAppPeerKeyRotateInput,
        now: Date = new Date()
    ): ReturnType<RuntimeAppPeerServiceShape['rotateKey']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppPeerRepository
            const grant = yield* repository.findById(grantId)
            if (grant === null) {
                return yield* new RuntimeAppPeerGrantNotFoundError({
                    grantId,
                })
            }
            if (grant.status === 'revoked') {
                return yield* invalid(
                    'A revoked peer grant cannot rotate keys.'
                )
            }
            if (
                input.revision !== undefined &&
                grant.revision !== input.revision
            ) {
                return yield* new RuntimeAppPeerGrantStaleError({
                    expectedRevision: input.revision,
                })
            }
            const expectedRevision = input.revision ?? grant.revision
            const overlapSeconds = normalizeKeyOverlapSeconds(
                input.overlapSeconds
            )
            const existingKeys = yield* repository.listKeys(grant.id)
            const generation =
                existingKeys.reduce(
                    (max, key) => Math.max(max, key.generation),
                    0
                ) + 1
            const platformSecret = yield* PlatformSecret
            const current = yield* platformSecret
                .get()
                .pipe(Effect.catch(() => Effect.succeed(null)))
            let secret =
                typeof current === 'string' && current.trim().length > 0
                    ? current
                    : null
            if (secret === null) {
                const accepted = yield* platformSecret
                    .accepted()
                    .pipe(Effect.catch(() => Effect.succeed([])))
                secret =
                    accepted.find(
                        (value): value is string =>
                            typeof value === 'string' && value.trim().length > 0
                    ) ?? null
            }
            if (secret === null) {
                return yield* new RuntimeAppPeerKeyUnavailableError({
                    reason: 'the platform secret is unavailable, so no peer key can be derived',
                })
            }
            const keyId = `pk_${randomUUID()}`
            const material = derivePeerKeyMaterial(secret, keyId, generation)
            const keyHash = hashPeerKeyMaterial(material)
            const rotated = yield* repository.rotateKey({
                grantId: grant.id,
                expectedRevision,
                overlapSeconds,
                now,
                key: {
                    organizationId,
                    grantId: grant.id,
                    sourceServiceId: grant.sourceServiceId,
                    targetServiceId: grant.targetServiceId,
                    keyId,
                    keyHash,
                    algorithm: 'hmac-sha256',
                    status: 'active',
                    generation,
                    notBefore: now,
                    expiresAt: null,
                    metadata: { rotatedBy: userId, overlapSeconds },
                    createdAt: now,
                    updatedAt: now,
                },
            })
            if (rotated === null) {
                return yield* new RuntimeAppPeerGrantStaleError({
                    expectedRevision,
                })
            }
            yield* repository.recordAudit({
                organizationId,
                projectId: rotated.grant.projectId,
                environmentId: rotated.grant.environmentId,
                serviceId: rotated.grant.sourceServiceId,
                action: 'auth.peer.key.rotate',
                resourceType: 'peer_key',
                resourceId: rotated.key.keyId,
                outcome: 'allowed',
                reason: input.reason ?? null,
                metadata: {
                    actorUserId: userId,
                    grantId: rotated.grant.id,
                    keyId: rotated.key.keyId,
                    generation: rotated.key.generation,
                    overlapSeconds,
                    revision: rotated.grant.revision,
                },
            })
            return rotated.key
        })
    }

    retireKey(
        userId: string,
        grantId: string,
        keyId: string,
        input: RuntimeAppPeerKeyRetireInput,
        now: Date = new Date()
    ): ReturnType<RuntimeAppPeerServiceShape['retireKey']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppPeerRepository
            const grant = yield* repository.findById(grantId)
            if (grant === null) {
                return yield* new RuntimeAppPeerGrantNotFoundError({
                    grantId,
                })
            }
            const result = yield* repository.retireKey({
                grantId: grant.id,
                keyId,
                now,
            })
            if (result.status === 'not_found') {
                return yield* new RuntimeAppPeerKeyNotFoundError({
                    grantId,
                    keyId,
                })
            }
            if (result.status === 'revoked') {
                return yield* invalid('A revoked peer key cannot be retired.')
            }
            if (result.status === 'unchanged') return result.key
            yield* repository.recordAudit({
                organizationId: currentOrganizationId(),
                projectId: grant.projectId,
                environmentId: grant.environmentId,
                serviceId: grant.sourceServiceId,
                action: 'auth.peer.key.retire',
                resourceType: 'peer_key',
                resourceId: result.key.keyId,
                outcome: 'allowed',
                reason: input.reason ?? null,
                metadata: {
                    actorUserId: userId,
                    grantId: grant.id,
                    keyId: result.key.keyId,
                    generation: result.key.generation,
                },
            })
            return result.key
        })
    }

    revokeKey(
        userId: string,
        grantId: string,
        keyId: string,
        input: RuntimeAppPeerKeyRevokeInput,
        now: Date = new Date()
    ): ReturnType<RuntimeAppPeerServiceShape['revokeKey']> {
        return Effect.gen(function* () {
            const repository = yield* RuntimeAppPeerRepository
            const grant = yield* repository.findById(grantId)
            if (grant === null) {
                return yield* new RuntimeAppPeerGrantNotFoundError({
                    grantId,
                })
            }
            const result = yield* repository.revokeKey({
                grantId: grant.id,
                keyId,
                actorId: userId,
                reason: input.reason ?? null,
                now,
            })
            if (result.status === 'not_found') {
                return yield* new RuntimeAppPeerKeyNotFoundError({
                    grantId,
                    keyId,
                })
            }
            if (result.status === 'revoked') {
                return yield* invalid('A revoked peer key cannot be revoked.')
            }
            if (result.status === 'unchanged') return result.key
            yield* repository.recordAudit({
                organizationId: currentOrganizationId(),
                projectId: grant.projectId,
                environmentId: grant.environmentId,
                serviceId: grant.sourceServiceId,
                action: 'auth.peer.key.revoke',
                resourceType: 'peer_key',
                resourceId: result.key.keyId,
                outcome: 'allowed',
                reason: input.reason ?? null,
                metadata: {
                    actorUserId: userId,
                    grantId: grant.id,
                    keyId: result.key.keyId,
                    generation: result.key.generation,
                },
            })
            return result.key
        })
    }
}

export class RuntimeAppPeerService extends Context.Service<
    RuntimeAppPeerService,
    RuntimeAppPeerServiceShape
>()('bff/RuntimeAppPeerService') {
    static readonly live = RuntimeAppPeerServiceImpl
}
