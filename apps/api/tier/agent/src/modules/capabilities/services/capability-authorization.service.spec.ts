import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { AuthzDenied } from '@deployer/auth/authz'
import {
    Authz,
    type AuthzQuery,
    type AuthzShape,
} from '@deployer/nest-effect/authz'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { AgentAuthorization } from '@/core/access/agent-authorization.service'

import { builtinCapabilities } from '../registry/builtin-capabilities'

import { CapabilityAuthorizationService } from './capability-authorization.service'

import type { CapabilityDefinition } from '../domain/capability'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'

function capabilityOf(id: string): CapabilityDefinition {
    const capability = builtinCapabilities.find((item) => item.id === id)
    if (capability === undefined) throw new Error(`missing fixture ${id}`)
    return capability
}

const session = {
    session: { id: 'session-1' },
    user: { id: 'user-1', role: 'owner' },
} as unknown as UserSession

const apiKeySession = {
    session: { id: 'session-2' },
    user: {
        id: 'user-2',
        role: 'viewer',
        credential: {
            role: 'viewer',
            scope: { type: 'project', projectId: PROJECT_ID },
            permissions: ['project:read'],
        },
    },
} as unknown as UserSession

function fakeAuthz(
    decide: (query: AuthzQuery) => Effect.Effect<void, unknown> = () =>
        Effect.void
): { authz: AuthzShape; calls: AuthzQuery[] } {
    const calls: AuthzQuery[] = []
    const authz = {
        check: () => Effect.die(new Error('check not used')),
        require: (query: AuthzQuery) =>
            Effect.suspend(() => {
                calls.push(query)
                return decide(query)
            }),
        explain: () => Effect.die(new Error('explain not used')),
    } as unknown as AuthzShape
    return { authz, calls }
}

const agentAuthorization = new AgentAuthorization.live()
const service = new CapabilityAuthorizationService.live()

function run<A, E>(
    effect: Effect.Effect<A, E, AgentAuthorization | Authz>,
    authz: AuthzShape
) {
    return effect.pipe(
        Effect.provideService(AgentAuthorization, agentAuthorization),
        Effect.provideService(Authz, authz)
    )
}

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<unknown> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected the effect to fail')
    return Cause.squash(exit.cause)
}

describe('CapabilityAuthorizationService', () => {
    it('derives the exact project scope from projectId and checks all permissions', async () => {
        const fake = fakeAuthz()
        await Effect.runPromise(
            run(
                service.authorize({
                    capability: capabilityOf('deployments.trigger'),
                    session,
                    args: {
                        serviceId: SERVICE_ID,
                        projectId: PROJECT_ID,
                    },
                }),
                fake.authz
            )
        )

        expect(fake.calls.map((call) => call.permission)).toEqual([
            'deployment:create',
            'service:deploy',
        ])
        expect(fake.calls.every((call) => call.scope.kind === 'project')).toBe(
            true
        )
        expect(fake.calls[0]?.scope).toEqual({
            kind: 'project',
            id: PROJECT_ID,
        })
        expect(fake.calls[0]?.scope.kind).not.toBe('platform')
    })

    it('delegates resource-scoped checks without a concrete project to the owning domain service', async () => {
        const fake = fakeAuthz()
        await Effect.runPromise(
            run(
                service.authorize({
                    capability: capabilityOf('deployments.plan'),
                    session,
                    args: { serviceId: SERVICE_ID },
                }),
                fake.authz
            )
        )
        expect(fake.calls).toEqual([])
    })

    it('delegates project-wide list capabilities that carry no project id', async () => {
        const fake = fakeAuthz()
        await Effect.runPromise(
            run(
                service.authorize({
                    capability: capabilityOf('projects.list'),
                    session,
                    args: {},
                }),
                fake.authz
            )
        )
        expect(fake.calls).toEqual([])
    })

    it('uses a platform scope for platform capabilities', async () => {
        const fake = fakeAuthz()
        await Effect.runPromise(
            run(
                service.authorize({
                    capability: capabilityOf('fleet.nodes'),
                    session,
                    args: {},
                }),
                fake.authz
            )
        )
        expect(fake.calls[0]?.scope).toEqual({ kind: 'platform' })
        expect(fake.calls[0]?.permission).toBe('node:read')
    })

    it('preserves the API-key credential ceiling on the actor passed to the decision', async () => {
        const fake = fakeAuthz()
        await Effect.runPromise(
            run(
                service.authorize({
                    capability: capabilityOf('projects.get'),
                    session: apiKeySession,
                    args: { projectId: PROJECT_ID },
                }),
                fake.authz
            )
        )

        expect(fake.calls[0]?.actor).toMatchObject({
            id: 'user-2',
            role: 'viewer',
            credential: {
                role: 'viewer',
                scope: { type: 'project', projectId: PROJECT_ID },
                permissions: ['project:read'],
            },
        })
    })

    it('propagates a permission denial with the exact requested scope', async () => {
        const fake = fakeAuthz((query) =>
            Effect.fail(
                new AuthzDenied(query.permission, query.scope, 'not granted')
            )
        )
        const failure = await failureOf(
            run(
                service.authorize({
                    capability: capabilityOf('projects.get'),
                    session,
                    args: { projectId: PROJECT_ID },
                }),
                fake.authz
            )
        )
        expect(failure).toBeInstanceOf(AuthzDenied)
        expect(fake.calls[0]?.scope).toEqual({
            kind: 'project',
            id: PROJECT_ID,
        })
    })
})
