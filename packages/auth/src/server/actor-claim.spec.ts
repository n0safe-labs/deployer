import { generateKeyPairSync, sign } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    ACTOR_CLAIM_TTL_SECONDS,
    actorFromClaim,
    claimKeyPairFromPem,
    claimKeyPairFromSecret,
    claimPublicKeyFromSecret,
    claimPublicKeyPem,
    memoryClaimReplayGuard,
    signActorClaim,
    signServiceToken,
    verifyClaim,
    type ActorClaimSubject,
} from './actor-claim'

const secret = 'test-actor-claim-secret'
const key = claimKeyPairFromSecret(secret)
const publicKey = claimPublicKeyFromSecret(secret)

const ada: ActorClaimSubject = {
    id: 'u-1',
    role: 'admin',
    sessionId: 's-1',
    credential: 'session',
    aal: 2,
}

const verify = (
    token: string,
    audience = 'project',
    replay = memoryClaimReplayGuard()
) => verifyClaim(token, { audience, publicKey, replay })

describe('actor claim', () => {
    it('round-trips the caller facts for the addressed service', async () => {
        const claim = await verify(signActorClaim(ada, 'project', key))

        expect(claim?.kind).toBe('actor')
        expect(claim).toMatchObject({
            sub: 'u-1',
            role: 'admin',
            sid: 's-1',
            cred: 'session',
            aal: 2,
            aud: 'project',
        })
        expect(actorFromClaim(claim!)).toEqual({
            id: 'u-1',
            role: 'admin',
            sessionId: 's-1',
        })
    })

    it('carries a trimmed organization claim and omits it when absent, null or invalid', async () => {
        const withOrg = await verify(
            signActorClaim(
                { ...ada, organizationId: '  org-1  ' },
                'project',
                key
            )
        )

        expect(withOrg?.kind).toBe('actor')
        if (withOrg?.kind === 'actor') expect(withOrg.org).toBe('org-1')
        // Existing actorFromClaim shape stays unchanged.
        expect(actorFromClaim(withOrg!)).toEqual({
            id: 'u-1',
            role: 'admin',
            sessionId: 's-1',
        })

        const absent = await verify(signActorClaim(ada, 'project', key))
        expect(absent).not.toHaveProperty('org')

        const nullOrg = await verify(
            signActorClaim({ ...ada, organizationId: null }, 'project', key)
        )
        expect(nullOrg).not.toHaveProperty('org')

        const blankOrg = await verify(
            signActorClaim(
                { ...ada, organizationId: '   ' },
                'project',
                key
            )
        )
        expect(blankOrg).not.toHaveProperty('org')

        const tooLong = await verify(
            signActorClaim(
                { ...ada, organizationId: 'x'.repeat(65) },
                'project',
                key
            )
        )
        expect(tooLong).not.toHaveProperty('org')

        const invalid = await verify(
            signActorClaim(
                { ...ada, organizationId: 'bad org!' },
                'project',
                key
            )
        )
        expect(invalid).not.toHaveProperty('org')
    })

    it('carries an API key’s scope and recorded permissions (AUTH-056)', async () => {
        const token = signActorClaim(
            {
                ...ada,
                credential: 'api_token',
                credentialCeiling: {
                    role: 'viewer',
                    scope: { type: 'project', projectId: 'p-1' },
                    permissions: ['project:read'],
                },
            },
            'project',
            key
        )
        const claim = await verify(token)

        expect(claim).toMatchObject({
            cred: 'api_token',
            credential: {
                role: 'viewer',
                scope: { type: 'project', projectId: 'p-1' },
                permissions: ['project:read'],
            },
        })
        expect(actorFromClaim(claim!)).toMatchObject({
            id: 'u-1',
            credential: {
                role: 'viewer',
                scope: { type: 'project', projectId: 'p-1' },
                permissions: ['project:read'],
            },
        })
    })

    it('expires after the 30 s window', async () => {
        const now = new Date()
        const token = signActorClaim(ada, 'project', key, now)
        const later = new Date(
            now.getTime() + (ACTOR_CLAIM_TTL_SECONDS + 10) * 1000
        )

        expect(
            await verifyClaim(token, {
                audience: 'project',
                publicKey,
                now: later,
            })
        ).toBeNull()
    })

    it('does not verify for another audience', async () => {
        const token = signActorClaim(ada, 'project', key)

        expect(await verify(token, 'runtime')).toBeNull()
    })

    it('refuses a tampered payload or signature', async () => {
        const token = signActorClaim(ada, 'project', key)
        const [header = '', payload = '', signature = ''] = token.split('.')

        expect(await verify(`${header}.${payload}.${signature}x`)).toBeNull()
        expect(
            await verify(
                `${header}.${Buffer.from('{"kind":"actor"}').toString('base64url')}.${signature}`
            )
        ).toBeNull()
    })

    it('refuses a claim signed by another key', async () => {
        const { privateKey } = generateKeyPairSync('ed25519')
        const otherKey = claimKeyPairFromPem(
            privateKey.export({ type: 'pkcs8', format: 'pem' })
        )

        expect(
            await verify(signActorClaim(ada, 'project', otherKey))
        ).toBeNull()
    })

    it('replay-checks the jti: a captured claim works once', async () => {
        const token = signActorClaim(ada, 'project', key)
        const replay = memoryClaimReplayGuard()

        expect(await verify(token, 'project', replay)).not.toBeNull()
        expect(await verify(token, 'project', replay)).toBeNull()
    })

    it('refuses a claim minted with a longer life than the cap', async () => {
        // A leaked key that signs a 10-year token must not be honoured.
        const token = signActorClaim(ada, 'project', key)
        const [header = '', payload = ''] = token.split('.')
        const claim = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as { exp: number }
        claim.exp += 60 * 60 * 24 * 365
        const body = `${header}.${Buffer.from(JSON.stringify(claim)).toString('base64url')}`
        // Re-signing is what a leaked private key can do; the verifier refuses on the TTL arithmetic.
        const sig = sign(
            null,
            Buffer.from(body, 'utf8'),
            key.privateKey
        ).toString('base64url')

        expect(await verify(`${body}.${sig}`)).toBeNull()
    })

    it('keys derived from the same secret match; different secrets do not', async () => {
        const token = signActorClaim(ada, 'project', key)
        const other = claimPublicKeyFromSecret('another-secret')

        expect(
            (await verifyClaim(token, {
                audience: 'project',
                publicKey: other,
            })) ?? null
        ).toBeNull()

        expect(claimPublicKeyPem(key)).toContain('BEGIN PUBLIC KEY')
    })
})

describe('service token', () => {
    it('carries the service principal and no user', async () => {
        const claim = await verify(
            signServiceToken({ subject: 'svc-project' }, 'fleet', key),
            'fleet'
        )

        expect(claim).toMatchObject({
            kind: 'service',
            sub: 'svc-project',
            role: 'service',
            aud: 'fleet',
        })
        expect(claim).not.toHaveProperty('org')
        expect(actorFromClaim(claim!)).toEqual({
            id: 'svc-project',
            role: 'service',
            sessionId: null,
        })
    })

    it('does not verify for another audience, and is replay-checked', async () => {
        const token = signServiceToken(
            { subject: 'scheduler:cleanup' },
            'fleet',
            key
        )
        const replay = memoryClaimReplayGuard()

        expect(await verify(token, 'identity', replay)).toBeNull()
        expect(await verify(token, 'fleet', replay)).not.toBeNull()
        expect(await verify(token, 'fleet', replay)).toBeNull()
    })
})
