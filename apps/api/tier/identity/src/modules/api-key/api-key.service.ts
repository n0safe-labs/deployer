import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { isPermission, platformRoleRank } from '@deployer/auth/authz'
import { roleHasPermission } from '@deployer/shared/core/authz/role-catalog'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'

import { DatabasePort } from '@identity/core/database/database.port'
import { actorFromCurrent } from '@identity/core/utils/actor.utils'
import { AuditService } from '@identity/modules/audit/audit.service'

import {
    ApiKeyForbidden,
    ApiKeyInvalid,
    ApiKeyNotFound,
    ApiKeyRepositoryFailure,
    type ApiKeyFailure,
} from './api-key.errors'
import { ApiKeyRepository, type ApiKeyRow } from './api-key.repository'
import { statementOfScopes } from './api-key.utils'

/** What `create` answers: the row plus the raw key, which is shown exactly once. */
export type IssuedApiKey = {
    readonly apiKey: ApiKeyRow
    readonly key: string
}

export type ApiKeyServiceShape = {
    readonly create: (input: {
        readonly name: string
        readonly role: string
        readonly expiresInDays: number
    }) => Effect.Effect<
        IssuedApiKey,
        ApiKeyFailure,
        | Ambient
        | DatabasePort
        | ApiKeyRepository
        | AuditService
        | AuthCoreService
    >
    readonly list: () => Effect.Effect<
        ApiKeyRow[],
        ApiKeyFailure,
        Ambient | DatabasePort | ApiKeyRepository
    >
    readonly revoke: (
        id: string
    ) => Effect.Effect<
        void,
        ApiKeyFailure,
        Ambient | DatabasePort | ApiKeyRepository | AuditService
    >
}

/**
 * The account's own API keys (`AUTH-021`).
 *
 * A key is minted SERVER-SIDE because the capability ceiling cannot be chosen by the browser: Better Auth refuses
 * `permissions` on a client request, and a key that resolves to the owner's whole session is the defect this closes.
 * The ceiling is a platform ROLE ranked strictly below the caller's own, and every one of its permissions must already
 * be the caller's — so a key can never outrank the account that made it.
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

        create(
            input: Parameters<ApiKeyServiceShape['create']>[0]
        ): ReturnType<ApiKeyServiceShape['create']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                const name = input.name.trim()
                if (name === '') {
                    return yield* new ApiKeyInvalid({
                        reason: 'a key needs a name so it can be identified later',
                    })
                }

                const role = yield* repository.findPlatformRole(input.role)
                if (role === null) {
                    return yield* new ApiKeyInvalid({
                        reason: `"${input.role}" is not a platform role`,
                    })
                }
                if (role.rank >= platformRoleRank(actor.role)) {
                    return yield* new ApiKeyForbidden({
                        reason: 'a key must be capped below the role that mints it',
                    })
                }
                const exceeding = role.permissions.find(
                    (permission) =>
                        !isPermission(permission) ||
                        !roleHasPermission(actor.role, permission)
                )
                if (exceeding !== undefined) {
                    return yield* new ApiKeyForbidden({
                        reason: `your own role does not hold "${exceeding}"`,
                    })
                }

                const core = yield* AuthCoreService
                const created = yield* Effect.tryPromise({
                    try: () =>
                        core.api.createApiKey({
                            body: {
                                name,
                                userId: actor.userId,
                                expiresIn: input.expiresInDays * 24 * 60 * 60,
                                permissions: statementOfScopes(
                                    role.permissions
                                ),
                                metadata: { credentialRole: input.role },
                            },
                        }),
                    catch: (cause) => new ApiKeyRepositoryFailure({ cause }),
                })

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'api-key-created',
                    actorId: actor.userId,
                    targetId: created.id,
                    detail: {
                        name,
                        role: input.role,
                        expiresInDays: input.expiresInDays,
                    },
                })

                return {
                    apiKey: {
                        id: created.id,
                        name: created.name ?? name,
                        start: created.start ?? null,
                        role: input.role,
                        permissions: role.permissions,
                        expiresAt: created.expiresAt ?? null,
                        createdAt: created.createdAt,
                        lastUsedAt: null,
                        enabled: created.enabled,
                    },
                    key: created.key,
                }
            })
        }

        list(): ReturnType<ApiKeyServiceShape['list']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                return yield* repository.list(actor.userId)
            })
        }

        revoke(id: string): ReturnType<ApiKeyServiceShape['revoke']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                const outcome = yield* repository.remove(id, actor.userId)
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
