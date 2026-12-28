import { Context, Effect } from 'effect'

import type {
    AuthzDenied,
    Facts,
    Permission,
    Scope,
} from '@deployer/auth/authz'
import {
    Authz,
    AuthzUnavailable,
    type NotFoundConcealed,
} from '@deployer/nest-effect/authz'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { actorFromUserSession } from './actor'

export type AgentAuthorizationInput = {
    readonly session: UserSession
    readonly permissions: readonly Permission[]
    readonly scope: Scope
    readonly facts?: Partial<Omit<Facts, 'actorId' | 'now'>>
}

export type AgentAuthorizationShape = {
    readonly require: (
        input: AgentAuthorizationInput
    ) => Effect.Effect<
        void,
        AuthzDenied | NotFoundConcealed | AuthzUnavailable,
        Authz
    >
}

/**
 * The agent boundary's permission check.
 *
 * It is an additional ceiling, never a replacement for the destination service's
 * authorization: every check runs through the same `Authz` service the oRPC gate
 * uses, with the actor's credential ceiling and MFA facts intact, at the caller's
 * requested scope.
 */
export class AgentAuthorization extends Context.Service<
    AgentAuthorization,
    AgentAuthorizationShape
>()('agent/AgentAuthorization') {
    static readonly live = class AgentAuthorizationImpl implements AgentAuthorizationShape {
        require(
            input: AgentAuthorizationInput
        ): ReturnType<AgentAuthorizationShape['require']> {
            return Effect.gen(function* () {
                const sessionObject: unknown = input.session
                const userObject: unknown =
                    typeof sessionObject === 'object' && sessionObject !== null
                        ? (sessionObject as { readonly user?: unknown }).user
                        : undefined
                const userId: unknown =
                    typeof userObject === 'object' && userObject !== null
                        ? (userObject as { readonly id?: unknown }).id
                        : undefined
                if (typeof userId !== 'string' || userId.length === 0) {
                    return yield* Effect.fail(
                        new AuthzUnavailable({
                            reason: 'the session has no authenticated actor',
                        })
                    )
                }

                const actor = actorFromUserSession(input.session)
                const authz = yield* Authz
                const checked = new Set<Permission>()
                for (const permission of input.permissions) {
                    if (checked.has(permission)) continue
                    checked.add(permission)
                    yield* authz.require({
                        actor,
                        permission,
                        scope: input.scope,
                        ...(input.facts === undefined
                            ? {}
                            : { facts: input.facts }),
                    })
                }
            })
        }
    }
}
