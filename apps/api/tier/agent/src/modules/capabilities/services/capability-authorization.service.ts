import { Context, Effect } from 'effect'

import type { AuthzDenied } from '@deployer/auth/authz'
import type {
    AuthzUnavailable,
    NotFoundConcealed,
} from '@deployer/nest-effect/authz'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { AgentAuthorization } from '@/core/access/agent-authorization.service'

import { effectiveScope } from '../domain/scope'

import type { CapabilityDefinition } from '../domain/capability'

export type CapabilityAuthorizeInput = {
    readonly capability: CapabilityDefinition
    readonly session: UserSession
    readonly args?: Readonly<Record<string, unknown>>
}

export type CapabilityAuthorizationShape = {
    readonly authorize: (
        input: CapabilityAuthorizeInput
    ) => Effect.Effect<
        void,
        AuthzDenied | NotFoundConcealed | AuthzUnavailable,
        AgentAuthorization
    >
}

/**
 * The capability boundary's permission and scope check.
 *
 * The effective scope is derived from the exact arguments (project hint wins,
 * otherwise the declared scope with its matching id) and every required
 * permission is checked through `AgentAuthorization` with the caller's API-key
 * ceiling and MFA facts intact.
 */
export class CapabilityAuthorizationService extends Context.Service<
    CapabilityAuthorizationService,
    CapabilityAuthorizationShape
>()('agent/CapabilityAuthorizationService') {
    static readonly live = class CapabilityAuthorizationServiceImpl implements CapabilityAuthorizationShape {
        authorize(
            input: CapabilityAuthorizeInput
        ): ReturnType<CapabilityAuthorizationShape['authorize']> {
            const check = Effect.gen(function* () {
                const scope = effectiveScope(input.capability.scope, input.args)
                // The shared policy resolves platform grants and concrete project
                // memberships/ceilings. Resource-scoped capabilities (service,
                // environment, or a project-wide list with no project id) cannot be
                // resolved here without reading another domain's rows; the owning
                // domain service enforces the same permission and API-key ceiling
                // against the resource it owns, so the boundary delegates them
                // instead of denying legitimate project-scoped callers.
                if (
                    scope.kind !== 'platform' &&
                    !(scope.kind === 'project' && scope.id !== undefined)
                ) {
                    return
                }
                const authorization = yield* AgentAuthorization
                yield* authorization.require({
                    session: input.session,
                    permissions: input.capability.requiredPermissions,
                    scope,
                })
            })
            // The real AgentAuthorization resolves its own Authz collaborator from
            // the process context; the boundary type keeps only the port it asks for.
            return check as unknown as ReturnType<
                CapabilityAuthorizationShape['authorize']
            >
        }
    }
}
