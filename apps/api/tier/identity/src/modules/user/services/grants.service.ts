import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { platformRoleRank } from '@deployer/auth/authz'
import { assertGrantable } from '@deployer/auth/permissions'
import { permissionsOfRole } from '@deployer/shared/core/authz/role-catalog/role-catalog'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'
import { AuditService } from '@identity/modules/audit/audit/audit.service'
import { RoleService } from '@identity/modules/role/role.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { UserForbidden, UserInvalid, UserNotFound } from '../domain/user.errors'
import { userRules } from '../domain/user.rules'
import { UserRepository } from '../repositories/user.repository'

import { rule } from './user.service.utils'

import type { UserDomainFailure } from '../domain/user.errors'
import type { User, UserPatch } from '../domain/user.types'
import type { UserRepositoryFailure } from '../user.failures'

/** The role an account holds before any grant. */
export const BASELINE_ROLE = 'user'

export type GrantFailure = UserDomainFailure | UserRepositoryFailure

/**
 * The ONLY writer of `user.role` (`AUTH-052`).
 *
 * `role` is a projection over the platform grant, not a profile field: the column is `input: false`
 * in Better Auth, Better Auth's admin plugin is gone, and every route that changes a role —
 * `user.setRole`, a `user.update` carrying `role`, `user.create` with a role — goes through `assign`
 * or `revoke` here. Routes keep their own capability checks; this is the grant itself:
 * strictly-lower rank, a known role, a fresh passkey, the last-owner guard, and the row plus the
 * credentials the change invalidates in one transaction.
 */
export type GrantsServiceShape = {
    /** Grant `role` to `id`; `extra` lets a profile update commit in the same transaction. */
    readonly assign: (
        id: string,
        role: NonNullable<User['role']>,
        extra?: UserPatch
    ) => Effect.Effect<
        User,
        GrantFailure,
        | Ambient
        | UserRepository
        | DatabasePort
        | StepUpService
        | RoleService
        | AuditService
    >
    /** Remove the grant: the account falls back to the baseline role. */
    readonly revoke: (
        id: string,
        extra?: UserPatch
    ) => Effect.Effect<
        User,
        GrantFailure,
        | Ambient
        | UserRepository
        | DatabasePort
        | StepUpService
        | RoleService
        | AuditService
    >
}

export class GrantsService extends Context.Service<
    GrantsService,
    GrantsServiceShape
>()('identity/GrantsService') {
    static readonly live = class GrantsServiceImpl implements GrantsServiceShape {
        assign(
            id: string,
            role: NonNullable<User['role']>,
            extra: UserPatch = {}
        ): ReturnType<GrantsServiceShape['assign']> {
            return this.change(id, role, extra)
        }

        revoke(
            id: string,
            extra: UserPatch = {}
        ): ReturnType<GrantsServiceShape['revoke']> {
            return this.change(id, BASELINE_ROLE, extra)
        }

        private change(
            id: string,
            role: NonNullable<User['role']>,
            extra: UserPatch
        ): ReturnType<GrantsServiceShape['assign']> {
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* rule(() => {
                    userRules.assertCapability(actor, 'user:set-role')
                    userRules.assertCanAdminister(actor)
                })

                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new UserForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )

                const roles = yield* RoleService
                const target = yield* roles.platformRole(role)
                if (target === null) {
                    return yield* new UserInvalid({
                        reason: `"${role}" is not a platform role`,
                    })
                }

                // No escalation (`SEC-054`): the grant must be a SUBSET of the actor's own capabilities, at a strictly
                // lower rank. Rank alone is not enough — a low-rank custom role can hold a powerful permission.
                const refusal = assertGrantable({
                    grantor: {
                        permissions: permissionsOfRole(actor.role),
                        rank: platformRoleRank(actor.role),
                        role: actor.role,
                    },
                    request: {
                        effect: 'allow',
                        target: { kind: 'role', role },
                        permissions: target.permissions,
                        scope: { kind: 'platform' },
                        rank: target.rank,
                        source: 'assign',
                    },
                })
                if (refusal !== null) {
                    return yield* new UserForbidden({
                        reason: refusal.message,
                    })
                }

                const users = yield* UserRepository
                const current = yield* users.findById(id)
                if (current === null) return yield* new UserNotFound({ id })

                yield* rule(() => {
                    userRules.assertNotSelfDestruct(actor, id, 'set-role')
                    userRules.assertOutranks(actor, current.role)
                    userRules.assertOutranks(actor, role)
                })

                const { role: _ignored, ...fields } = extra
                const changed = current.role !== role

                if (!changed && Object.keys(fields).length === 0) return current

                // Removing the last usable owner is a lockout (`SEC-081`).
                if (current.role === 'superAdmin' && changed) {
                    const remaining =
                        yield* users.countActiveByRole('superAdmin')
                    yield* rule(() => {
                        userRules.assertOwnerRemains(current.role, remaining)
                    })
                }

                // One transaction: the projection and the credentials it invalidates commit together.
                const updated = yield* users.applySecurityChange(id, {
                    ...fields,
                    role,
                })

                if (changed) {
                    const audit = yield* AuditService
                    yield* audit.record({
                        action: 'role-change',
                        actorId: actor.userId,
                        targetId: id,
                        detail: {
                            from: current.role ?? BASELINE_ROLE,
                            to: role,
                        },
                    })
                }

                return updated
            })
        }
    }
}
