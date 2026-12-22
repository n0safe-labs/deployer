import { Context, Effect } from 'effect'

import {
    CurrentActor,
    fromAbortable,
    type Ambient,
} from '@n0safe-labs/effect-core'

import { isPermission, platformRoleRank } from '@deployer/auth/authz'
import { normalizeIpAllowlist } from '@deployer/auth/server'
import { roleHasPermission } from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    ApiKeyForbidden,
    ApiKeyInvalid,
    ApiKeyIpAllowlistInvalid,
    ApiKeyNotFound,
    ApiKeyRepositoryFailure,
    type ApiKeyFailure,
} from './api-key.errors'
import {
    ApiKeyRepository,
    type ApiKeyListFilter,
    type ApiKeyRow,
    type ApiKeyScopeRecord,
} from './api-key.repository'
import { statementOfScopes } from './api-key.utils'

/** What `create` answers: the row plus the raw key, which is shown exactly once. */
export type IssuedApiKey = {
    readonly apiKey: ApiKeyRow
    readonly key: string
}

/** The resource label a caller asks for. Absent = the account (`platform`). */
export type ApiKeyScopeInput =
    | { readonly type: 'platform' }
    | { readonly type: 'project'; readonly projectId: string }
    | {
          readonly type: 'environment'
          readonly projectId: string
          readonly environmentId: string
      }

export type ApiKeyServiceShape = {
    readonly create: (input: {
        readonly name: string
        readonly role: string
        readonly expiresInDays: number
        readonly scope?: ApiKeyScopeInput
        /** Exact IPs or CIDRs; absent/`[]` means no network restriction. Canonicalized by the service. */
        readonly ipAllowlist?: readonly string[]
    }) => Effect.Effect<
        IssuedApiKey,
        ApiKeyFailure,
        | Ambient
        | DatabasePort
        | ApiKeyRepository
        | AuditService
        | AuthCoreService
        | StepUpService
    >
    readonly list: (
        filter?: ApiKeyListFilter
    ) => Effect.Effect<
        ApiKeyRow[],
        ApiKeyFailure,
        Ambient | DatabasePort | ApiKeyRepository
    >
    /** DSAR admin read: one account's keys across every tenant. */
    readonly dsarListForUser: (
        userId: string
    ) => Effect.Effect<ApiKeyRow[], ApiKeyFailure, DatabasePort>
    readonly rename: (
        id: string,
        name: string
    ) => Effect.Effect<
        ApiKeyRow,
        ApiKeyFailure,
        Ambient | DatabasePort | ApiKeyRepository | AuditService
    >
    readonly rotate: (
        id: string,
        options?: {
            readonly expiresInDays?: number
            readonly overlapHours?: number
            /** Replacement allowlist override; absent preserves the current key's allowlist. */
            readonly ipAllowlist?: readonly string[]
        }
    ) => Effect.Effect<
        IssuedApiKey & { readonly rotated: ApiKeyRow },
        ApiKeyFailure,
        | Ambient
        | DatabasePort
        | ApiKeyRepository
        | AuditService
        | AuthCoreService
        | StepUpService
    >
    readonly revoke: (
        id: string
    ) => Effect.Effect<
        void,
        ApiKeyFailure,
        Ambient | DatabasePort | ApiKeyRepository | AuditService | StepUpService
    >
    /**
     * The SYSTEM-ACTOR rotation: no session, so no step-up. The revoked/expired
     * checks and the role-ceiling validation stay; the answer carries the new
     * material once, for the runtime to seal into a lease.
     */
    readonly rotateScheduled: (
        id: string
    ) => Effect.Effect<
        IssuedApiKey & { readonly rotated: ApiKeyRow },
        ApiKeyFailure,
        | Ambient
        | DatabasePort
        | ApiKeyRepository
        | AuditService
        | AuthCoreService
    >
}

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const DEFAULT_ROTATION_DAYS = 90

function sameAllowlist(
    left: readonly string[],
    right: readonly string[]
): boolean {
    return (
        left.length === right.length &&
        left.every((entry, index) => entry === right[index])
    )
}

/** The column values a scope produces. */
function scopeColumns(scope: ApiKeyScopeInput): {
    scopeType: 'platform' | 'project' | 'environment'
    scopeId: string | null
    scopeProjectId: string | null
} {
    switch (scope.type) {
        case 'project':
            return {
                scopeType: 'project',
                scopeId: scope.projectId,
                scopeProjectId: scope.projectId,
            }
        case 'environment':
            return {
                scopeType: 'environment',
                scopeId: scope.environmentId,
                scopeProjectId: scope.projectId,
            }
        case 'platform':
            return {
                scopeType: 'platform',
                scopeId: null,
                scopeProjectId: null,
            }
    }
}

/** A stored scope is already the shape rotation re-mints with. */
function toScopeInput(scope: ApiKeyScopeRecord): ApiKeyScopeInput {
    return scope
}

function scopeMetadata(
    scope: ApiKeyScopeInput
): Record<string, string> | undefined {
    switch (scope.type) {
        case 'project':
            return { type: scope.type, projectId: scope.projectId }
        case 'environment':
            return {
                type: scope.type,
                projectId: scope.projectId,
                environmentId: scope.environmentId,
            }
        case 'platform':
            return undefined
    }
}

/**
 * The account's own API keys (`AUTH-021`).
 *
 * A key is minted SERVER-SIDE because the capability ceiling cannot be chosen by the browser: Better Auth refuses
 * `permissions` on a client request, and a key that resolves to the owner's whole session is the defect this closes.
 * The ceiling is a platform ROLE ranked strictly below the caller's own, and every one of its permissions must already
 * be the caller's — so a key can never outrank the account that made it.
 *
 * The project/environment `scope` is a LABEL plus a rotation boundary, not a second permission system: a scoped key is
 * still capped by its role. Rotation mints a replacement with the SAME ceiling and scope, and caps the old key's expiry
 * to the overlap end, which is how the dual-key window is enforced without a second auth check.
 */
export class ApiKeyService extends Context.Service<
    ApiKeyService,
    ApiKeyServiceShape
>()('identity/ApiKeyService') {
    static readonly live = class ApiKeyServiceImpl implements ApiKeyServiceShape {
        private readonly repository: ApiKeyRepository['Service']

        constructor(repository: ApiKeyRepository['Service']) {
            this.repository = repository
        }

        /**
         * Prove `roleName` is mintable by `actorRole`: ranked strictly below it,
         * and every permission already held. Shared by create and rotate.
         */
        private ceilingFor(
            actorRole: string,
            roleName: string
        ): Effect.Effect<
            { readonly permissions: string[] },
            ApiKeyFailure,
            ApiKeyRepository | DatabasePort
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const role = yield* repository.findPlatformRole(roleName)
                if (role === null) {
                    return yield* new ApiKeyInvalid({
                        reason: `"${roleName}" is not a platform role`,
                    })
                }
                if (role.rank >= platformRoleRank(actorRole)) {
                    return yield* new ApiKeyForbidden({
                        reason: 'a key must be capped below the role that mints it',
                    })
                }
                const exceeding = role.permissions.find(
                    (permission) =>
                        !isPermission(permission) ||
                        !roleHasPermission(actorRole, permission)
                )
                if (exceeding !== undefined) {
                    return yield* new ApiKeyForbidden({
                        reason: `your own role does not hold "${exceeding}"`,
                    })
                }
                return { permissions: role.permissions }
            })
        }

        /**
         * Minting, rotating and revoking a credential are critical: a stolen session must prove a
         * fresh passkey before it can create or destroy one (`AUTH-062`).
         */
        private assertStepUp(): Effect.Effect<
            void,
            ApiKeyFailure,
            CurrentActor | DatabasePort | StepUpService
        > {
            return Effect.gen(function* () {
                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new ApiKeyForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )
            })
        }

        /** Mint one replacement row through Better Auth, then annotate its scope. */
        private mint(
            input: {
                readonly name: string
                readonly role: string
                readonly scope: ApiKeyScopeInput
                readonly expiresAt: Date
                readonly ipAllowlist: readonly string[]
                readonly rotatedFromId?: string
            },
            actorUserId: string
        ): Effect.Effect<
            IssuedApiKey,
            ApiKeyFailure,
            DatabasePort | ApiKeyRepository | AuthCoreService
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const core = yield* AuthCoreService
                const role = yield* repository.findPlatformRole(input.role)
                const credentialScope = scopeMetadata(input.scope)
                const created = yield* fromAbortable(
                    () =>
                        core.api.createApiKey({
                            body: {
                                name: input.name,
                                userId: actorUserId,
                                expiresIn: Math.max(
                                    60,
                                    Math.ceil(
                                        (input.expiresAt.getTime() -
                                            Date.now()) /
                                            1000
                                    )
                                ),
                                permissions: statementOfScopes(
                                    role?.permissions ?? []
                                ),
                                metadata: {
                                    credentialRole: input.role,
                                    ...(credentialScope === undefined
                                        ? {}
                                        : {
                                              credentialScope,
                                          }),
                                },
                            },
                        }),
                    (cause) => new ApiKeyRepositoryFailure({ cause })
                )

                const columns = scopeColumns(input.scope)
                // Always annotate the row Better Auth just created: this is also
                // where the ACTIVE organization is stamped, so a platform-scoped
                // key is not left without a tenant.
                yield* repository.updateCredentials(created.id, actorUserId, {
                    scopeType: columns.scopeType,
                    scopeId: columns.scopeId,
                    scopeProjectId: columns.scopeProjectId,
                    ipAllowlist: [...input.ipAllowlist],
                    ...(input.rotatedFromId === undefined
                        ? {}
                        : { rotatedFromId: input.rotatedFromId }),
                })

                const roleForRow = yield* repository.findPlatformRole(
                    input.role
                )
                return {
                    apiKey: {
                        id: created.id,
                        name: created.name ?? input.name,
                        start: created.start ?? null,
                        role: input.role,
                        permissions: roleForRow?.permissions ?? [],
                        scope: input.scope,
                        ipAllowlist: [...input.ipAllowlist],
                        rotatedFromId: input.rotatedFromId ?? null,
                        rotatedToId: null,
                        rotationEndsAt: null,
                        expiresAt: created.expiresAt ?? input.expiresAt,
                        createdAt: created.createdAt,
                        lastUsedAt: null,
                        enabled: created.enabled,
                        revokedAt: null,
                    },
                    key: created.key,
                }
            })
        }

        create(
            input: Parameters<ApiKeyServiceShape['create']>[0]
        ): ReturnType<ApiKeyServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertStepUp()
                const name = input.name.trim()
                if (name === '') {
                    return yield* new ApiKeyInvalid({
                        reason: 'a key needs a name so it can be identified later',
                    })
                }
                const scope = input.scope ?? { type: 'platform' as const }
                if (
                    (scope.type === 'project' ||
                        scope.type === 'environment') &&
                    scope.projectId.trim() === ''
                ) {
                    return yield* new ApiKeyInvalid({
                        reason: 'a scoped key needs a project',
                    })
                }
                if (
                    scope.type === 'environment' &&
                    scope.environmentId.trim() === ''
                ) {
                    return yield* new ApiKeyInvalid({
                        reason: 'an environment-scoped key needs an environment',
                    })
                }

                yield* this.ceilingFor(actor.role, input.role)

                const normalizedAllowlist = normalizeIpAllowlist(
                    input.ipAllowlist ?? []
                )
                if (!normalizedAllowlist.ok) {
                    return yield* new ApiKeyIpAllowlistInvalid({
                        reason: normalizedAllowlist.reason,
                    })
                }
                const ipAllowlist = normalizedAllowlist.value

                const expiresAt = new Date(
                    Date.now() + input.expiresInDays * DAY_MS
                )
                const issued = yield* this.mint(
                    {
                        name,
                        role: input.role,
                        scope,
                        expiresAt,
                        ipAllowlist,
                    },
                    actor.userId
                )

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'api-key-created',
                    actorId: actor.userId,
                    targetId: issued.apiKey.id,
                    detail: {
                        name,
                        role: input.role,
                        expiresInDays: input.expiresInDays,
                        scope: scope.type,
                        ipAllowlist,
                        ipAllowlistCount: ipAllowlist.length,
                        ...(scope.type === 'project'
                            ? { projectId: scope.projectId }
                            : {}),
                        ...(scope.type === 'environment'
                            ? {
                                  projectId: scope.projectId,
                                  environmentId: scope.environmentId,
                              }
                            : {}),
                    },
                })

                return issued
            })
        }

        list(
            filter?: ApiKeyListFilter
        ): ReturnType<ApiKeyServiceShape['list']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                return yield* repository.list(actor.userId, filter)
            })
        }

        dsarListForUser(
            userId: string
        ): ReturnType<ApiKeyServiceShape['dsarListForUser']> {
            const repository = this.repository
            return Effect.gen(function* () {
                return yield* repository.listAllForOwner(userId)
            })
        }

        rename(
            id: string,
            name: string
        ): ReturnType<ApiKeyServiceShape['rename']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                const trimmed = name.trim()
                if (trimmed === '') {
                    return yield* new ApiKeyInvalid({
                        reason: 'a key needs a name so it can be identified later',
                    })
                }
                const current = yield* repository.findById(id, actor.userId)
                if (current === null) {
                    return yield* new ApiKeyNotFound({ id })
                }
                const outcome = yield* repository.updateCredentials(
                    id,
                    actor.userId,
                    { name: trimmed }
                )
                if (outcome === 'missing') {
                    return yield* new ApiKeyNotFound({ id })
                }
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'api-key-renamed',
                    actorId: actor.userId,
                    targetId: id,
                    detail: { from: current.name, to: trimmed },
                })
                return { ...current, name: trimmed }
            })
        }

        rotate(
            id: string,
            options?: Parameters<ApiKeyServiceShape['rotate']>[1]
        ): ReturnType<ApiKeyServiceShape['rotate']> {
            return Effect.gen({ self: this }, function* () {
                const repository = this.repository
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertStepUp()
                const current = yield* repository.findById(id, actor.userId)
                if (current === null) {
                    return yield* new ApiKeyNotFound({ id })
                }
                if (!current.enabled || current.revokedAt !== null) {
                    return yield* new ApiKeyForbidden({
                        reason: 'a revoked key cannot be rotated',
                    })
                }
                // A rotated key already has its successor; rotating it again would fork the
                // lineage and leave two live replacements. Rotate the successor instead.
                if (current.rotatedToId !== null) {
                    return yield* new ApiKeyForbidden({
                        reason: 'this key was already rotated; rotate its successor instead',
                    })
                }
                if (
                    current.rotationEndsAt !== null &&
                    current.rotationEndsAt <= new Date()
                ) {
                    return yield* new ApiKeyForbidden({
                        reason: 'the rotation window for this key has ended',
                    })
                }
                if (
                    current.expiresAt !== null &&
                    current.expiresAt <= new Date()
                ) {
                    return yield* new ApiKeyForbidden({
                        reason: 'an expired key cannot be rotated',
                    })
                }
                if (current.role === 'legacy') {
                    return yield* new ApiKeyInvalid({
                        reason: 'this key predates role ceilings; create a replacement instead',
                    })
                }
                yield* this.ceilingFor(actor.role, current.role)

                const previousAllowlist = [...current.ipAllowlist]
                const normalizedAllowlist = normalizeIpAllowlist(
                    options?.ipAllowlist ?? previousAllowlist
                )
                if (!normalizedAllowlist.ok) {
                    return yield* new ApiKeyIpAllowlistInvalid({
                        reason: normalizedAllowlist.reason,
                    })
                }
                const replacementAllowlist = normalizedAllowlist.value

                const now = Date.now()
                const overlapHours = options?.overlapHours ?? 24
                const proposedOverlapEnd = now + overlapHours * HOUR_MS
                const rotationEndsAt = new Date(
                    current.expiresAt === null
                        ? proposedOverlapEnd
                        : Math.min(
                              proposedOverlapEnd,
                              current.expiresAt.getTime()
                          )
                )
                const remainingDays =
                    current.expiresAt === null
                        ? DEFAULT_ROTATION_DAYS
                        : Math.max(
                              1,
                              Math.ceil(
                                  (current.expiresAt.getTime() - now) / DAY_MS
                              )
                          )
                const expiresInDays = Math.min(
                    365,
                    options?.expiresInDays ?? remainingDays
                )
                const expiresAt = new Date(
                    Math.max(
                        now + expiresInDays * DAY_MS,
                        rotationEndsAt.getTime() + 60_000
                    )
                )

                const issued = yield* this.mint(
                    {
                        name: current.name,
                        role: current.role,
                        scope: toScopeInput(current.scope),
                        expiresAt,
                        ipAllowlist: replacementAllowlist,
                        rotatedFromId: current.id,
                    },
                    actor.userId
                )

                const updated = yield* repository.updateCredentials(
                    current.id,
                    actor.userId,
                    {
                        rotatedToId: issued.apiKey.id,
                        rotationEndsAt,
                        expiresAt: rotationEndsAt,
                    }
                )
                if (updated === 'missing') {
                    return yield* new ApiKeyNotFound({ id })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'api-key-rotated',
                    actorId: actor.userId,
                    targetId: current.id,
                    detail: {
                        replacementId: issued.apiKey.id,
                        overlapHours,
                        rotationEndsAt: rotationEndsAt.toISOString(),
                        previousIpAllowlist: previousAllowlist,
                        ipAllowlist: replacementAllowlist,
                        ipAllowlistCount: replacementAllowlist.length,
                        ipAllowlistOverridden:
                            options?.ipAllowlist !== undefined,
                        ipAllowlistChanged: !sameAllowlist(
                            previousAllowlist,
                            replacementAllowlist
                        ),
                    },
                })

                return {
                    ...issued,
                    rotated: {
                        ...current,
                        rotatedToId: issued.apiKey.id,
                        rotationEndsAt,
                        // The old key's own expiry is what Better Auth checks.
                        expiresAt: rotationEndsAt,
                    },
                }
            })
        }

        rotateScheduled(
            id: string
        ): ReturnType<ApiKeyServiceShape['rotateScheduled']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                // No `CurrentActor` and no step-up: the caller is a peer service
                // authenticated by its signed claim, not a person with a session.
                const target = yield* repository.findForRotation(id)
                if (target === null) {
                    return yield* new ApiKeyNotFound({ id })
                }
                const current = target.row
                if (!current.enabled || current.revokedAt !== null) {
                    return yield* new ApiKeyForbidden({
                        reason: 'a revoked key cannot be rotated',
                    })
                }
                // A rotated key already has its successor; rotating it again would fork the
                // lineage and leave two live replacements. Rotate the successor instead.
                if (current.rotatedToId !== null) {
                    return yield* new ApiKeyForbidden({
                        reason: 'this key was already rotated; rotate its successor instead',
                    })
                }
                if (
                    current.rotationEndsAt !== null &&
                    current.rotationEndsAt <= new Date()
                ) {
                    return yield* new ApiKeyForbidden({
                        reason: 'the rotation window for this key has ended',
                    })
                }
                if (
                    current.expiresAt !== null &&
                    current.expiresAt <= new Date()
                ) {
                    return yield* new ApiKeyForbidden({
                        reason: 'an expired key cannot be rotated',
                    })
                }
                if (current.role === 'legacy') {
                    return yield* new ApiKeyInvalid({
                        reason: 'this key predates role ceilings; create a replacement instead',
                    })
                }

                // The ceiling check a system caller CAN make: the key's role must
                // still exist and every permission it grants must be known. There
                // is no caller role to rank against — the key's own role is the
                // ceiling, and rotation preserves it.
                const role = yield* repository.findPlatformRole(current.role)
                if (role === null) {
                    return yield* new ApiKeyInvalid({
                        reason: `the key's role "${current.role}" no longer exists`,
                    })
                }
                const unknown = role.permissions.find(
                    (permission) => !isPermission(permission)
                )
                if (unknown !== undefined) {
                    return yield* new ApiKeyInvalid({
                        reason: `the key's role grants unknown permission "${unknown}"`,
                    })
                }

                const previousAllowlist = [...current.ipAllowlist]
                const normalizedAllowlist =
                    normalizeIpAllowlist(previousAllowlist)
                if (!normalizedAllowlist.ok) {
                    return yield* new ApiKeyIpAllowlistInvalid({
                        reason: normalizedAllowlist.reason,
                    })
                }
                const replacementAllowlist = normalizedAllowlist.value

                const now = Date.now()
                const overlapHours = 24
                const proposedOverlapEnd = now + overlapHours * HOUR_MS
                const rotationEndsAt = new Date(
                    current.expiresAt === null
                        ? proposedOverlapEnd
                        : Math.min(
                              proposedOverlapEnd,
                              current.expiresAt.getTime()
                          )
                )
                const remainingDays =
                    current.expiresAt === null
                        ? DEFAULT_ROTATION_DAYS
                        : Math.max(
                              1,
                              Math.ceil(
                                  (current.expiresAt.getTime() - now) / DAY_MS
                              )
                          )
                const expiresAt = new Date(
                    Math.max(
                        now + Math.min(365, remainingDays) * DAY_MS,
                        rotationEndsAt.getTime() + 60_000
                    )
                )

                const issued = yield* this.mint(
                    {
                        name: current.name,
                        role: current.role,
                        scope: toScopeInput(current.scope),
                        expiresAt,
                        ipAllowlist: replacementAllowlist,
                        rotatedFromId: current.id,
                    },
                    target.ownerId
                )

                const updated = yield* repository.updateCredentialsForRotation(
                    current.id,
                    {
                        rotatedToId: issued.apiKey.id,
                        rotationEndsAt,
                        expiresAt: rotationEndsAt,
                    }
                )
                if (updated === 'missing') {
                    return yield* new ApiKeyNotFound({ id })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'api-key-rotated',
                    actorId: 'system:secret-rotation',
                    targetId: current.id,
                    detail: {
                        replacementId: issued.apiKey.id,
                        overlapHours,
                        rotationEndsAt: rotationEndsAt.toISOString(),
                        trigger: 'scheduled',
                        previousIpAllowlist: previousAllowlist,
                        ipAllowlist: replacementAllowlist,
                        ipAllowlistCount: replacementAllowlist.length,
                        ipAllowlistOverridden: false,
                        ipAllowlistChanged: !sameAllowlist(
                            previousAllowlist,
                            replacementAllowlist
                        ),
                    },
                })

                return {
                    ...issued,
                    rotated: {
                        ...current,
                        rotatedToId: issued.apiKey.id,
                        rotationEndsAt,
                        expiresAt: rotationEndsAt,
                    },
                }
            })
        }

        revoke(id: string): ReturnType<ApiKeyServiceShape['revoke']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertStepUp()
                const outcome = yield* repository.updateCredentials(
                    id,
                    actor.userId,
                    {
                        enabled: false,
                        revokedAt: new Date(),
                        // A soft-revoked row must not authenticate even if a
                        // Better Auth release stops honouring `enabled`.
                        expiresAt: new Date(),
                    }
                )
                if (outcome === 'missing')
                    return yield* new ApiKeyNotFound({ id })

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'api-key-revoked',
                    actorId: actor.userId,
                    targetId: id,
                })
            })
        }
    }
}
