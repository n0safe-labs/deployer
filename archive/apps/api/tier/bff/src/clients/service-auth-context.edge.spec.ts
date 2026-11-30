import {
    claimKeyPairFromSecret,
    verifyClaim,
    type ClaimReplayGuard,
} from '@deployer/auth/server/actor-claim'
import { describe, expect, it, vi } from 'vitest'

import { currentServiceAuth } from './service-auth-context'
import { serviceAuthContextEdge } from './service-auth-context.edge'

import type { UserSession } from '@/core/modules/auth/orpc/auth-utils'
import type { INestApplication } from '@nestjs/common'
import type { Request, Response } from 'express'

/** Mount the edge on a fake app and hand back the handler it registered. */
function handler(options: Parameters<typeof serviceAuthContextEdge>[0] = {}) {
    let registered:
        ((req: Request, res: Response, next: () => void) => void) | undefined
    serviceAuthContextEdge(options).mount({
        use: (fn: typeof registered) => {
            registered = fn
        },
        // No `get`: the production mount resolves `SessionResolver` there, and its absence must not break the edge.
    } as unknown as INestApplication)
    if (registered === undefined)
        throw new Error('the edge registered no handler')
    return registered
}

const requestWith = (headers: Record<string, string | string[]>) =>
    ({ headers }) as unknown as Request

const session: UserSession = {
    user: { id: 'u-1', role: 'admin' } as UserSession['user'],
    session: { id: 's-1' } as UserSession['session'],
}

describe('serviceAuthContextEdge', () => {
    it("makes the caller's credentials visible to everything `next()` runs", () => {
        let seen: ReturnType<typeof currentServiceAuth> | undefined
        handler()(
            requestWith({
                cookie: 'session=abc',
                authorization: 'Bearer t',
                'x-api-key': 'dk_1',
            }),
            {} as Response,
            () => {
                seen = currentServiceAuth()
            }
        )

        expect(seen).toMatchObject({
            cookie: 'session=abc',
            authorization: 'Bearer t',
            apiKey: 'dk_1',
        })
    })

    it('reads an API key from a `Bearer dk_…` authorization', () => {
        let seen: ReturnType<typeof currentServiceAuth> | undefined
        handler()(
            requestWith({ authorization: 'Bearer dk_xyz' }),
            {} as Response,
            () => {
                seen = currentServiceAuth()
            }
        )
        expect(seen?.apiKey).toBe('dk_xyz')
    })

    it('does not reject an anonymous request — it carries nothing', () => {
        const next = vi.fn(() => currentServiceAuth())
        handler()(requestWith({}), {} as Response, next)
        expect(next).toHaveBeenCalledOnce()
        expect(next.mock.results[0]?.value).toMatchObject({
            cookie: undefined,
            authorization: undefined,
            apiKey: undefined,
        })
    })

    it('leaves nothing behind outside the request', () => {
        handler()(requestWith({ cookie: 'c' }), {} as Response, () => undefined)
        expect(currentServiceAuth()).toEqual({})
    })

    it('resolves the session once and mints a claim per audience for the fan-out', async () => {
        const key = claimKeyPairFromSecret('edge-spec-secret')
        const resolveSession = vi.fn(() => Promise.resolve(session))
        const seen: ReturnType<typeof currentServiceAuth>[] = []

        handler({ resolveSession, claimKey: key })(
            requestWith({ cookie: 'session=abc' }),
            {} as Response,
            () => {
                const auth = currentServiceAuth()
                seen.push(auth)
            }
        )

        // `next()` runs after the async lookup, so wait for it.
        await vi.waitFor(() => {
            expect(seen).toHaveLength(1)
        })
        expect(resolveSession).toHaveBeenCalledOnce()

        const claim = seen[0]?.claimFor?.('project')
        if (claim === undefined) throw new Error('the edge minted no claim')
        const replay: ClaimReplayGuard = {
            claim: () => Promise.resolve(true),
        }
        expect(
            await verifyClaim(claim, {
                audience: 'project',
                publicKey: key.publicKey,
                replay,
            })
        ).toMatchObject({
            sub: 'u-1',
            role: 'admin',
            sid: 's-1',
            aud: 'project',
        })
    })

    it('proceeds anonymously when the session lookup fails, rather than failing the request', async () => {
        const key = claimKeyPairFromSecret('edge-spec-secret')
        const seen: ReturnType<typeof currentServiceAuth>[] = []
        const next = vi.fn(() => {
            seen.push(currentServiceAuth())
        })

        handler({
            resolveSession: () => Promise.reject(new Error('db down')),
            claimKey: key,
        })(requestWith({ cookie: 'session=abc' }), {} as Response, next)

        await vi.waitFor(() => {
            expect(next).toHaveBeenCalledOnce()
        })
        expect(seen[0]?.claimFor).toBeUndefined()
    })
})
