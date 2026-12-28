import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { isPlatformAdministrator } from '@deployer/auth/authz'
import type {
    MfaPolicy as MfaPolicyView,
    MfaPolicyUpdate,
} from '@deployer/identity-contracts'
import { authMfaPolicy } from '@deployer/schema/global/identity/mfa-policy'
import { roleExists } from '@deployer/shared/core/authz/role-catalog/role-catalog'

import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import {
    SecurityPolicyForbidden,
    SecurityPolicyInvalid,
    SecurityPolicyUnavailable,
} from './security-policy.errors'

const DEFAULT_POLICY: MfaPolicyView = {
    enabled: false,
    factor: 'either',
    roles: [],
    projects: [],
    updatedAt: null,
    updatedBy: null,
}

export type SecurityPolicyServiceShape = {
    readonly getMfaPolicy: () => Effect.Effect<
        MfaPolicyView,
        SecurityPolicyUnavailable,
        DatabasePort
    >
    readonly updateMfaPolicy: (
        input: MfaPolicyUpdate,
        updatedBy: string
    ) => Effect.Effect<
        MfaPolicyView,
        | SecurityPolicyInvalid
        | SecurityPolicyUnavailable
        | SecurityPolicyForbidden,
        DatabasePort | Ambient
    >
}

function toView(row: typeof authMfaPolicy.$inferSelect): MfaPolicyView {
    return {
        enabled: row.enabled,
        factor:
            row.factor === 'totp' || row.factor === 'passkey'
                ? row.factor
                : 'either',
        roles: [...row.roles],
        projects: [...row.projects],
        updatedAt: row.updatedAt,
        updatedBy: row.updatedBy,
    }
}

function mapStorageUnavailable<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, SecurityPolicyUnavailable, R> {
    return effect.pipe(
        Effect.mapError((error) => {
            const cause =
                error instanceof StorageFailure
                    ? (error.cause ?? error)
                    : error
            return new SecurityPolicyUnavailable({
                reason:
                    cause instanceof Error
                        ? cause.message
                        : 'the security policy row could not be read',
            })
        })
    )
}

/**
 * The organisation's sign-in factor policy (`AUTH-064`).
 *
 * The row is a singleton (`id = 'platform'`) and the service is the only writer. The reader that ENFORCES it is the
 * catalogue refresher (`loadRoleCatalogue`), so a save here is visible on the next refresh tick — the same cadence as a
 * role edit — without a second source of truth.
 */
export class SecurityPolicyService extends Context.Service<
    SecurityPolicyService,
    SecurityPolicyServiceShape
>()('identity/SecurityPolicyService') {
    static readonly live = class SecurityPolicyServiceImpl implements SecurityPolicyServiceShape {
        getMfaPolicy(): ReturnType<SecurityPolicyServiceShape['getMfaPolicy']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* mapStorageUnavailable(
                    storage(database, (db) =>
                        Effect.gen(function* () {
                            return yield* db
                                .select()
                                .from(authMfaPolicy)
                                .where(eq(authMfaPolicy.id, 'platform'))
                                .limit(1)
                        })
                    )
                )
                const row = rows[0]
                return row === undefined ? DEFAULT_POLICY : toView(row)
            })
        }

        updateMfaPolicy(
            input: MfaPolicyUpdate,
            updatedBy: string
        ): ReturnType<SecurityPolicyServiceShape['updateMfaPolicy']> {
            return Effect.gen(function* () {
                // The policy gates every account's sign-in, so it is a platform-administrator
                // action even when the capability middleware is off (`AUTHZ_MODE=off`). The
                // role is read from the actor the request boundary resolved, never from input.
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!isPlatformAdministrator(actor.role)) {
                    return yield* new SecurityPolicyForbidden({})
                }

                const unknown = input.roles.find((role) => !roleExists(role))
                if (unknown !== undefined) {
                    return yield* new SecurityPolicyInvalid({
                        reason: `"${unknown}" is not a platform role`,
                    })
                }

                const database = yield* DatabasePort
                const rows = yield* mapStorageUnavailable(
                    storage(database, (db) =>
                        Effect.gen(function* () {
                            return yield* db
                                .insert(authMfaPolicy)
                                .values({
                                    id: 'platform',
                                    enabled: input.enabled,
                                    factor: input.factor,
                                    roles: [...input.roles],
                                    projects: [...input.projects],
                                    updatedBy,
                                })
                                .onConflictDoUpdate({
                                    target: authMfaPolicy.id,
                                    set: {
                                        enabled: input.enabled,
                                        factor: input.factor,
                                        roles: [...input.roles],
                                        projects: [...input.projects],
                                        updatedBy,
                                        updatedAt: new Date(),
                                    },
                                })
                                .returning()
                        })
                    )
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* new SecurityPolicyUnavailable({
                        reason: 'the security policy row was not written',
                    })
                }
                return toView(row)
            })
        }
    }
}
