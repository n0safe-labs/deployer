import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    SessionResolver,
    SessionLookupFailed,
    type SessionResolverShape,
} from './session-resolver'

import type { Auth } from '../../../../../auth'

const session = { session: { id: 's1' }, user: { id: 'u1', role: 'admin' } }

const resolverFor = (
    getSession: () => Promise<unknown>,
    readCredential?: ConstructorParameters<typeof SessionResolver.live>[1]
) =>
    new SessionResolver.live(
        {
            api: { getSession: vi.fn(getSession) },
        } as unknown as Auth,
        readCredential
    )

const run = (resolver: SessionResolverShape) =>
    Effect.runPromiseExit(resolver.resolve(new Headers()))

describe('SessionResolver', () => {
    it('returns the session Better Auth hands back, with its factor facts', async () => {
        const result = await run(resolverFor(() => Promise.resolve(session)))
        expect(Exit.isSuccess(result) && result.value).toEqual({
            ...session,
            user: { ...session.user, mfa: { totp: false, passkey: false } },
        })
    })

    it('caps an API-key session and attaches its scoped ceiling', async () => {
        const resolver = resolverFor(
            () =>
                Promise.resolve({
                    session: { id: 'key-1' },
                    user: { id: 'u1', role: 'superAdmin' },
                }),
            () =>
                Promise.resolve({
                    apiKey: {
                        role: 'viewer',
                        scope: { type: 'project', projectId: 'p-1' },
                        permissions: ['project:read'],
                    },
                    mfa: { totp: true, passkey: false },
                })
        )
        const result = await run(resolver)
        const value = Exit.isSuccess(result) ? result.value : null
        expect(value?.user.role).toBe('viewer')
        expect(value?.user.credential).toEqual({
            role: 'viewer',
            scope: { type: 'project', projectId: 'p-1' },
            permissions: ['project:read'],
        })
        expect(value?.user.mfa).toEqual({ totp: true, passkey: false })
    })

    it('reads a session out of a wrapped or bare Response', async () => {
        const wrapped = await run(
            resolverFor(() =>
                Promise.resolve({ response: Response.json(session) })
            )
        )
        const bare = await run(
            resolverFor(() => Promise.resolve(Response.json(session)))
        )
        const resolved = {
            ...session,
            user: { ...session.user, mfa: { totp: false, passkey: false } },
        }
        expect(Exit.isSuccess(wrapped) && wrapped.value).toEqual(resolved)
        expect(Exit.isSuccess(bare) && bare.value).toEqual(resolved)
    })

    it('is null when there is no session or the response is not ok', async () => {
        const none = await run(resolverFor(() => Promise.resolve(null)))
        const refused = await run(
            resolverFor(() =>
                Promise.resolve(new Response('no', { status: 401 }))
            )
        )
        expect(Exit.isSuccess(none) && none.value).toBeNull()
        expect(Exit.isSuccess(refused) && refused.value).toBeNull()
    })

    it('fails with SessionLookupFailed when Better Auth throws', async () => {
        const result = await run(
            resolverFor(() => Promise.reject(new Error('db down')))
        )
        expect(Exit.isFailure(result)).toBe(true)
        if (Exit.isFailure(result))
            expect(Cause.squash(result.cause)).toBeInstanceOf(
                SessionLookupFailed
            )
    })
})
