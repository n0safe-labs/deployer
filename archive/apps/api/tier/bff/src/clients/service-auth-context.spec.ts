import {
    claimKeyPairFromSecret,
    signActorClaim,
    verifyClaim,
} from '@deployer/auth/server/actor-claim'
import { describe, expect, it } from 'vitest'

import { runWithServiceAuth, serviceAuthHeaders } from './service-auth-context'

/**
 * What travels on a BFF fan-out leg.
 *
 * Only the caller's identity — never the browser's full header set: relaying `accept-encoding`, `user-agent` or
 * `content-length` onto an internal JSON call makes the service wait for bytes that are not coming. The claim is
 * minted per audience (`ARCH-054`); the API key is listed explicitly because the services' key plugin reads
 * `x-api-key`, and a key minted for the CLI has to keep working when the call goes through the BFF.
 *
 * The cookie expectations are the TRANSITIONAL ones: they disappear with `AUTH-060`, when services verify the claim
 * instead of re-resolving the session.
 */
describe('serviceAuthHeaders', () => {
    const key = claimKeyPairFromSecret('spec-secret')

    it('forwards the session cookie', () => {
        const headers = runWithServiceAuth(
            { cookie: 'session=abc' },
            serviceAuthHeaders
        )

        expect(headers).toEqual({ cookie: 'session=abc' })
    })

    it('forwards a bearer authorization', () => {
        const headers = runWithServiceAuth(
            { authorization: 'Bearer token' },
            serviceAuthHeaders
        )

        expect(headers).toEqual({ authorization: 'Bearer token' })
    })

    it('forwards an API key as x-api-key, which is the header the key plugin reads', () => {
        const headers = runWithServiceAuth(
            { apiKey: 'dk_abc' },
            serviceAuthHeaders
        )

        expect(headers).toEqual({ 'x-api-key': 'dk_abc' })
    })

    it('sends nothing outside a request', () => {
        expect(serviceAuthHeaders()).toEqual({})
    })

    it('does not invent headers for a caller with no credentials', () => {
        expect(runWithServiceAuth({}, serviceAuthHeaders)).toEqual({})
    })

    it('mints the claim for the audience of THIS leg, and it verifies only for that audience', async () => {
        const headers = runWithServiceAuth(
            {
                claimFor: (audience) =>
                    signActorClaim(
                        {
                            id: 'u-1',
                            role: 'admin',
                            sessionId: 's-1',
                            credential: 'session',
                            aal: 1,
                        },
                        audience,
                        key
                    ),
            },
            () => serviceAuthHeaders('project')
        )

        const token = headers['x-actor-claim']
        if (token === undefined) throw new Error('the leg carried no claim')

        const claim = await verifyClaim(token, {
            audience: 'project',
            publicKey: key.publicKey,
        })
        expect(claim).toMatchObject({ sub: 'u-1', aud: 'project' })

        expect(
            await verifyClaim(token, {
                audience: 'fleet',
                publicKey: key.publicKey,
            })
        ).toBeNull()
    })

    it('sends no claim when the request has no session', () => {
        expect(
            runWithServiceAuth({ cookie: 'session=abc' }, () =>
                serviceAuthHeaders('project')
            )
        ).toEqual({ cookie: 'session=abc' })
    })
})
