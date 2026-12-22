import { createHmac } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
    authenticate,
    apiTokenVerifier,
    CredentialsAmbiguous,
    hashSetupClaim,
    ipAllowed,
    sessionVerifier,
    setupClaimVerifier,
    tokenRefusal,
    Unauthenticated,
    webhookVerifier,
    type ApiTokenRecord,
    type CredentialRequest,
} from './credentials'

const now = new Date('2026-11-16T12:00:00.000Z')
const headersOf = (init: Record<string, string>): Headers => new Headers(init)

const tokenRecord = (
    overrides: Partial<ApiTokenRecord> = {}
): ApiTokenRecord => ({
    tokenId: 'token-1',
    owner: { id: 'u-1', role: 'admin', kind: 'human' },
    constraints: { kind: 'pat' },
    ...overrides,
})

const tokenRequest = (
    init: Record<string, string> = { 'x-api-key': 'dk_abc' },
    overrides: Partial<CredentialRequest> = {}
): CredentialRequest => ({
    headers: headersOf(init),
    ip: '10.1.2.3',
    now,
    ...overrides,
})

describe('authenticate', () => {
    const session = {
        userId: 'u-1',
        role: 'admin',
        sessionId: 's-1',
    }

    it('resolves exactly one credential', async () => {
        const actor = await authenticate({ headers: headersOf({}), session }, [
            sessionVerifier(),
        ])

        expect(actor).toMatchObject({
            id: 'u-1',
            credential: 'session',
            sessionId: 's-1',
        })
    })

    it('refuses two credentials instead of picking one', async () => {
        await expect(
            authenticate(tokenRequest({ 'x-api-key': 'dk_abc' }, { session }), [
                sessionVerifier(),
                apiTokenVerifier({
                    resolve: () => Promise.resolve(tokenRecord()),
                }),
            ])
        ).rejects.toBeInstanceOf(CredentialsAmbiguous)
    })

    it('is unauthenticated without a credential unless the procedure is public', async () => {
        await expect(
            authenticate({ headers: headersOf({}) }, [sessionVerifier()])
        ).rejects.toBeInstanceOf(Unauthenticated)

        await expect(
            authenticate({ headers: headersOf({}), allowAnonymous: true }, [
                sessionVerifier(),
            ])
        ).resolves.toMatchObject({ principal: 'anonymous' })
    })

    it('does not fall back to anonymous when a matching credential fails to verify', async () => {
        await expect(
            authenticate(
                tokenRequest(
                    { 'x-api-key': 'dk_bad' },
                    { allowAnonymous: true }
                ),
                [
                    apiTokenVerifier({
                        resolve: () => Promise.resolve(null),
                    }),
                ]
            )
        ).rejects.toBeInstanceOf(Unauthenticated)
    })
})

describe('apiTokenVerifier', () => {
    it('accepts both header spellings and records the credential id, never the token', async () => {
        const resolve = vi.fn(() => Promise.resolve(tokenRecord()))
        const verifier = apiTokenVerifier({ resolve })

        const direct = await verifier.verify(
            tokenRequest({ 'x-api-key': 'dk_direct' })
        )
        const bearer = await verifier.verify(
            tokenRequest({ authorization: 'Bearer dk_bearer' })
        )

        expect(resolve).toHaveBeenCalledWith('dk_direct')
        expect(resolve).toHaveBeenCalledWith('dk_bearer')
        expect(bearer).toMatchObject({ credential: 'api_token' })
        expect(direct).toMatchObject({
            principal: 'user',
            credential: 'api_token',
            credentialId: 'token-1',
            assurance: { aal: 0 },
        })
        expect(JSON.stringify(direct)).not.toContain('dk_')
    })

    it('maps a service account owner to its own principal', async () => {
        const actor = await apiTokenVerifier({
            resolve: () =>
                Promise.resolve(
                    tokenRecord({
                        owner: {
                            id: 'svc-1',
                            role: 'member',
                            kind: 'service_account',
                        },
                    })
                ),
        }).verify(tokenRequest())

        expect(actor).toMatchObject({ principal: 'service_account' })
    })

    it('turns the constraints into a ceiling', async () => {
        const actor = await apiTokenVerifier({
            resolve: () =>
                Promise.resolve(
                    tokenRecord({
                        // The owner must actually HOLD the permission: the ceiling is
                        // an intersection with the owner's grants, never the token's
                        // own list. A custom role carries them explicitly.
                        owner: {
                            id: 'u-1',
                            role: 'custom',
                            permissions: ['deployment:create'],
                            kind: 'human',
                        },
                        constraints: {
                            kind: 'ci',
                            permissions: ['deployment:create'],
                            scopes: [{ kind: 'project', id: 'p-1' }],
                            maxRisk: 'write',
                            readOnly: true,
                            expiresAt: new Date('2026-12-01T00:00:00.000Z'),
                        },
                    })
                ),
        }).verify(tokenRequest())

        expect(actor?.ceiling).toEqual({
            kind: 'scoped',
            permissions: ['deployment:create'],
            scopes: [{ kind: 'project', id: 'p-1' }],
            maxRisk: 'write',
            readOnly: true,
            expiresAt: new Date('2026-12-01T00:00:00.000Z'),
        })
    })

    it('drops a token permission its owner does not hold, so a scoped token never widens access', async () => {
        const actor = await apiTokenVerifier({
            resolve: () =>
                Promise.resolve(
                    tokenRecord({
                        owner: {
                            id: 'u-1',
                            role: 'admin',
                            permissions: ['deployment:create'],
                        },
                        constraints: {
                            kind: 'pat',
                            permissions: ['deployment:create', 'node:revoke'],
                        },
                    })
                ),
        }).verify(tokenRequest())

        expect(actor?.ceiling).toEqual({
            kind: 'scoped',
            permissions: ['deployment:create'],
        })
    })

    it('carries a key’s recorded ceiling and intersects it with the owner (AUTH-056)', async () => {
        const actor = await apiTokenVerifier({
            resolve: () =>
                Promise.resolve(
                    tokenRecord({
                        owner: {
                            id: 'u-1',
                            role: 'admin',
                            permissions: ['project:read', 'user:list'],
                        },
                        constraints: {
                            kind: 'pat',
                            permissions: ['project:read', 'user:list'],
                        },
                        credential: {
                            role: 'viewer',
                            scope: { type: 'project', projectId: 'p-1' },
                            permissions: ['project:read'],
                        },
                    })
                ),
        }).verify(tokenRequest())

        expect(actor?.ceiling).toEqual({
            kind: 'scoped',
            permissions: ['project:read'],
        })
        expect(actor?.credentialCeiling).toMatchObject({
            role: 'viewer',
            scope: { type: 'project', projectId: 'p-1' },
            permissions: ['project:read'],
        })
    })

    const refusedCases: readonly [string, Partial<ApiTokenRecord>][] = [
        [
            'a banned owner',
            { owner: { id: 'u-1', role: 'admin', banned: true } },
        ],
        [
            'a disabled owner',
            {
                owner: {
                    id: 'u-1',
                    role: 'admin',
                    disabledAt: new Date('2026-11-01T00:00:00.000Z'),
                },
            },
        ],
        [
            'an expired token',
            {
                constraints: {
                    kind: 'pat',
                    expiresAt: new Date('2026-11-16T00:00:00.000Z'),
                },
            },
        ],
        [
            'a source outside the allowlist',
            {
                constraints: {
                    kind: 'ci',
                    ipAllow: ['192.168.0.0/16'],
                },
            },
        ],
    ]

    it.each(refusedCases)('refuses %s', async (_name, overrides) => {
        const actor = await apiTokenVerifier({
            resolve: () => Promise.resolve(tokenRecord(overrides)),
        }).verify(tokenRequest())

        expect(actor).toBeNull()
    })

    it('requires a source address when the token has an allowlist', () => {
        expect(
            tokenRefusal({
                constraints: { kind: 'ci', ipAllow: ['10.0.0.0/8'] },
                owner: { id: 'u-1', role: 'admin' },
                now,
            })
        ).toMatchObject({ code: 'client_ip_unavailable' })
    })

    it('returns typed IP refusal codes for missing, mismatched and IPv6 sources', () => {
        expect(
            tokenRefusal({
                constraints: {
                    kind: 'pat',
                    ipAllowlist: ['2001:db8::/32'],
                },
                owner: { id: 'u-1', role: 'admin' },
                ip: '10.0.0.1',
                now,
            })
        ).toMatchObject({ code: 'ip_not_allowed' })
        expect(
            tokenRefusal({
                constraints: {
                    kind: 'pat',
                    ipAllowlist: ['2001:db8::/32'],
                },
                owner: { id: 'u-1', role: 'admin' },
                ip: '2001:db8::5',
                now,
            })
        ).toBeNull()
        expect(
            tokenRefusal({
                constraints: {
                    kind: 'pat',
                    ipAllowlist: [],
                },
                owner: { id: 'u-1', role: 'admin' },
                now,
            })
        ).toBeNull()
    })
})

describe('ipAllowed', () => {
    it('matches exact addresses and IPv4 CIDRs', () => {
        expect(ipAllowed('10.1.2.3', ['10.1.2.3'])).toBe(true)
        expect(ipAllowed('10.1.2.3', ['10.0.0.0/8'])).toBe(true)
        expect(ipAllowed('10.1.2.3', ['10.1.2.0/24'])).toBe(true)
        expect(ipAllowed('192.168.1.1', ['10.0.0.0/8'])).toBe(false)
        expect(ipAllowed('10.1.2.3', ['::1'])).toBe(false)
    })

    it('treats a malformed entry as no match, so a typo never widens access', () => {
        expect(ipAllowed('10.1.2.3', ['10.0.0.0/99'])).toBe(false)
        expect(ipAllowed('10.1.2.3', ['not-an-address'])).toBe(false)
    })
})

describe('webhookVerifier', () => {
    const secret = 'hook-secret'
    const body = '{"event":"deploy"}'
    const sign = (value: string) =>
        createHmac('sha256', secret).update(value, 'utf8').digest('hex')

    it('accepts a body signature', async () => {
        const actor = await webhookVerifier({
            secret,
            webhookId: 'hook-1',
        }).verify({
            headers: headersOf({ 'x-webhook-signature': sign(body) }),
            body,
            now,
        })

        expect(actor).toMatchObject({
            id: 'hook-1',
            principal: 'webhook',
        })
    })

    it('accepts the sha256= prefix and an id header', async () => {
        const actor = await webhookVerifier({ secret }).verify({
            headers: headersOf({
                'x-webhook-signature': `sha256=${sign(body)}`,
                'x-webhook-id': 'hook-2',
            }),
            body,
            now,
        })

        expect(actor?.id).toBe('hook-2')
    })

    it('covers the timestamp, so editing it invalidates the signature', async () => {
        const timestamp = String(Math.floor(now.getTime() / 1000))
        const verifier = webhookVerifier({
            secret,
            webhookId: 'hook-1',
            toleranceSeconds: 60,
        })
        const headers = (value: string) =>
            headersOf({
                'x-webhook-signature': sign(`${value}.${body}`),
                'x-webhook-timestamp': value,
            })

        expect(
            await verifier.verify({ headers: headers(timestamp), body, now })
        ).not.toBeNull()
        expect(
            await verifier.verify({
                headers: headersOf({
                    'x-webhook-signature': sign(`${timestamp}.${body}`),
                    'x-webhook-timestamp': String(Number(timestamp) + 1),
                }),
                body,
                now,
            })
        ).toBeNull()
    })

    it('refuses a stale timestamp, a tampered body and a wrong secret', async () => {
        const verifier = webhookVerifier({
            secret,
            webhookId: 'hook-1',
            toleranceSeconds: 60,
        })
        const stale = String(Math.floor(now.getTime() / 1000) - 600)

        expect(
            await verifier.verify({
                headers: headersOf({
                    'x-webhook-signature': sign(`${stale}.${body}`),
                    'x-webhook-timestamp': stale,
                }),
                body,
                now,
            })
        ).toBeNull()
        expect(
            await verifier.verify({
                headers: headersOf({ 'x-webhook-signature': sign(body) }),
                body: `${body} `,
                now,
            })
        ).toBeNull()
        expect(
            await webhookVerifier({
                secret: 'other',
                webhookId: 'hook-1',
            }).verify({
                headers: headersOf({
                    'x-webhook-signature': sign(body),
                }),
                body,
                now,
            })
        ).toBeNull()
    })

    it('refuses a claim without an id rather than inventing one', async () => {
        expect(
            await webhookVerifier({ secret }).verify({
                headers: headersOf({ 'x-webhook-signature': sign(body) }),
                body,
                now,
            })
        ).toBeNull()
    })
})

describe('setupClaimVerifier', () => {
    const token = 'claim-token'

    it('accepts the token whose hash is the expected one', async () => {
        const actor = await setupClaimVerifier({
            expectedHash: hashSetupClaim(token),
        }).verify({
            headers: headersOf({ 'x-setup-claim': token }),
        })

        expect(actor).toMatchObject({
            principal: 'setup_claim',
            credential: 'setup_claim',
        })
    })

    it('refuses a different token', async () => {
        expect(
            await setupClaimVerifier({
                expectedHash: hashSetupClaim(token),
            }).verify({
                headers: headersOf({ 'x-setup-claim': 'other' }),
            })
        ).toBeNull()
    })

    it('consumes atomically through the store, and only once', async () => {
        let consumed = false
        const store = {
            consume: vi.fn(() => {
                if (consumed) return Promise.resolve(false)
                consumed = true
                return Promise.resolve(true)
            }),
        }
        const verifier = setupClaimVerifier({ store })
        const request = {
            headers: headersOf({ 'x-setup-claim': token }),
        }

        expect(await verifier.verify(request)).not.toBeNull()
        expect(await verifier.verify(request)).toBeNull()
        expect(store.consume).toHaveBeenCalledWith(hashSetupClaim(token))
    })

    it('refuses everything when no hash or store is configured', async () => {
        expect(
            await setupClaimVerifier({}).verify({
                headers: headersOf({ 'x-setup-claim': token }),
            })
        ).toBeNull()
    })
})
