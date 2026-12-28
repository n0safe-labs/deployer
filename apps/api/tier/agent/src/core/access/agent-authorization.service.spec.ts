import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { AuthzDenied, type Scope } from '@deployer/auth/authz'
import {
    Authz,
    AuthzUnavailable,
    NotFoundConcealed,
    type AuthzQuery,
    type AuthzShape,
} from '@deployer/nest-effect/authz'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { AgentAuthorization } from './agent-authorization.service'

const PROJECT_SCOPE: Scope = { kind: 'project', id: 'project-1' }

const sessionOf = (
    user: Record<string, unknown> = { id: 'user-1', role: 'admin' }
): UserSession =>
    ({
        user,
        session: { id: 'session-1' },
    }) as unknown as UserSession

function fakeAuthz(
    decide: (
        query: AuthzQuery
    ) => Effect.Effect<
        void,
        AuthzDenied | NotFoundConcealed | AuthzUnavailable
    > = () => Effect.void
): {
    authz: AuthzShape
    require: ReturnType<typeof vi.fn>
    calls: AuthzQuery[]
} {
    const calls: AuthzQuery[] = []
    const require = vi.fn(
        (
            query: AuthzQuery
        ): Effect.Effect<
            void,
            AuthzDenied | NotFoundConcealed | AuthzUnavailable
        > =>
            Effect.suspend(() => {
                calls.push(query)
                return decide(query)
            })
    )
    const authz: AuthzShape = {
        check: () => Effect.die(new Error('check not used')),
        require,
        explain: () => Effect.die(new Error('explain not used')),
    }
    return { authz, require, calls }
}

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<unknown> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected the effect to fail')
    return Cause.squash(exit.cause)
}

describe('AgentAuthorization', () => {
    const authorization = new AgentAuthorization.live()

    it('checks every requested permission in order against the requested scope', async () => {
        const fake = fakeAuthz()
        const session = sessionOf()
        const facts = {
            ownerId: 'user-1',
            environmentKind: 'production' as const,
        }

        await Effect.runPromise(
            authorization
                .require({
                    session,
                    permissions: ['project:read', 'deployment:read'],
                    scope: PROJECT_SCOPE,
                    facts,
                })
                .pipe(Effect.provideService(Authz, fake.authz))
        )

        expect(fake.require).toHaveBeenCalledTimes(2)
        expect(fake.calls.map((call) => call.permission)).toEqual([
            'project:read',
            'deployment:read',
        ])
        expect(fake.calls.every((call) => call.scope === PROJECT_SCOPE)).toBe(
            true
        )
        expect(fake.calls[0]?.facts).toEqual(facts)
        expect(fake.calls[0]?.actor).toEqual({ id: 'user-1', role: 'admin' })
    })

    it('dedupes repeated permissions', async () => {
        const fake = fakeAuthz()

        await Effect.runPromise(
            authorization
                .require({
                    session: sessionOf(),
                    permissions: ['project:read', 'project:read'],
                    scope: PROJECT_SCOPE,
                })
                .pipe(Effect.provideService(Authz, fake.authz))
        )

        expect(fake.require).toHaveBeenCalledTimes(1)
    })

    it('passes the API-key credential ceiling and MFA facts to the policy', async () => {
        const fake = fakeAuthz()
        const credential = {
            role: 'viewer',
            scope: { type: 'project' as const, projectId: 'project-1' },
            permissions: ['project:read' as const],
        }
        const session = sessionOf({
            id: 'user-1',
            role: 'viewer',
            credential,
            mfa: { totp: true, passkey: false },
        })

        await Effect.runPromise(
            authorization
                .require({
                    session,
                    permissions: ['project:read'],
                    scope: PROJECT_SCOPE,
                })
                .pipe(Effect.provideService(Authz, fake.authz))
        )

        expect(fake.calls[0]?.actor).toEqual({
            id: 'user-1',
            role: 'viewer',
            credential,
            mfa: { totp: true, passkey: false },
        })
    })

    it('denies a missing permission with the typed Authz failure', async () => {
        const denied = new AuthzDenied(
            'deployment:read',
            PROJECT_SCOPE,
            'not granted in this scope'
        )
        const fake = fakeAuthz((query) =>
            query.permission === 'deployment:read'
                ? Effect.fail(denied)
                : Effect.void
        )

        const failure = await failureOf(
            authorization
                .require({
                    session: sessionOf(),
                    permissions: ['project:read', 'deployment:read'],
                    scope: PROJECT_SCOPE,
                })
                .pipe(Effect.provideService(Authz, fake.authz))
        )

        expect(failure).toBe(denied)
        expect(fake.require).toHaveBeenCalledTimes(2)
    })

    it('propagates NotFoundConcealed without widening the scope', async () => {
        const concealed = new NotFoundConcealed({ scope: PROJECT_SCOPE })
        const fake = fakeAuthz(() => Effect.fail(concealed))

        const failure = await failureOf(
            authorization
                .require({
                    session: sessionOf(),
                    permissions: ['service:update'],
                    scope: PROJECT_SCOPE,
                })
                .pipe(Effect.provideService(Authz, fake.authz))
        )

        expect(failure).toBe(concealed)
        expect(fake.calls[0]?.scope).toEqual({
            kind: 'project',
            id: 'project-1',
        })
        expect(fake.calls[0]?.scope.kind).not.toBe('platform')
    })

    it('fails closed when the session has no identifiable actor', async () => {
        const fake = fakeAuthz()
        const malformed = {
            user: { role: 'admin' },
            session: { id: 'session-1' },
        } as unknown as UserSession

        const failure = await failureOf(
            authorization
                .require({
                    session: malformed,
                    permissions: ['project:read'],
                    scope: PROJECT_SCOPE,
                })
                .pipe(Effect.provideService(Authz, fake.authz))
        )

        expect(failure).toBeInstanceOf(AuthzUnavailable)
        expect(fake.require).not.toHaveBeenCalled()
    })
})
