import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import { userRules } from '../domain/user.rules'
import { UserRepository } from '../repositories/user.repository'

import { rule } from './user.service.utils'

import type { UserFailure } from './user.service'
import type { UserSecurityRow } from '../domain/user.types'

/** The real sign-in security facts the people list needs, one row per requested account. */
export type UserSecurityServiceShape = {
    readonly security: (
        userIds: readonly string[]
    ) => Effect.Effect<
        UserSecurityRow[],
        UserFailure,
        Ambient | UserRepository | DatabasePort
    >
}

/**
 * Read-side companion to `UserService`: the people list composes two-factor status and last
 * activity beside each account without loading sessions for every row.
 *
 * It is a separate service so the large write surface of `UserService` stays untouched; the read
 * still goes through `UserRepository`, so the table and its rules live in one place. The caller
 * needs the same platform-administration rule as the list itself, and the controller adds
 * `user:list` on top.
 */
export class UserSecurityService extends Context.Service<
    UserSecurityService,
    UserSecurityServiceShape
>()('identity/UserSecurityService') {
    static readonly live = class UserSecurityServiceImpl implements UserSecurityServiceShape {
        security(
            userIds: readonly string[]
        ): ReturnType<UserSecurityServiceShape['security']> {
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* rule(() => {
                    userRules.assertCanAdminister(actor)
                })

                const users = yield* UserRepository
                return yield* users.listSecurity(userIds)
            })
        }
    }
}
