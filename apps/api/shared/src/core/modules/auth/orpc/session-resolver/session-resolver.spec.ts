import { Cause, Effect, Exit } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    installMfaOrganizationPolicies,
    installMfaPolicy,
} from '../../../../authz/access-policy/access-policy'
import {
    hashServiceAccountToken,
    mintServiceAccountToken,
    type ServiceAccountTokenRecord,
} from '../../../../authz/service-account-token'

import {
    SessionResolver,
    SessionIpRefused,
    SessionLookupFailed,
    SessionServiceAccountRefused,
    type SessionCredentialQuery,
    type SessionResolverShape,
} from './session-resolver'

import type { Auth } from '../../../../../auth'

const session = { session: { id: 's1' }, user: { id: 'u1', role: 'admin' } }

const resolverFor = (
    getSession: () => Promise<unknown>,
    readCredential?: ConstructorParameters<typeof SessionResolver.live>[1],
    options?: ConstructorParameters<typeof SessionResolver.live>[2]
) =>
    new SessionResolver.live(
        {
            api: { getSession: vi.fn(getSession) },
        } as unknown as Auth,
        readCredential,
        options
    )

const run = (
    resolver: SessionResolverShape,
    headers: Headers = new Headers()
) => Effect.runPromiseExit(resolver.resolve(headers))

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

    describe('API-key IP allowlist enforcement', () => {
        const keySession = {
            session: { id: 'key-1' },
            user: { id: 'u1', role: 'superAdmin' },
        }
        const factsWithAllowlist = (
            ipAllowlist: readonly string[]
        ): ConstructorParameters<typeof SessionResolver.live>[1] => {
            const reader = () =>
                Promise.resolve({
                    apiKey: {
                        role: 'viewer',
                        scope: { type: 'platform' as const },
                        permissions: ['project:read' as const],
                    },
                    mfa: { totp: false, passkey: false },
                    ipAllowlist,
                })
            return reader
        }

        it('threads headers and the trusted client IP into the credential reader', async () => {
            let seen: SessionCredentialQuery | undefined
            const resolver = resolverFor(
                () => Promise.resolve(keySession),
                (query) => {
                    seen = query
                    return Promise.resolve({
                        apiKey: {
                            role: 'viewer',
                            scope: { type: 'platform' as const },
                            permissions: ['project:read' as const],
                        },
                        mfa: { totp: false, passkey: false },
                        ipAllowlist: ['10.0.0.0/8'],
                    })
                },
                { trustedProxyHeaders: ['x-forwarded-for'] }
            )
            const headers = new Headers({
                'x-api-key': 'dk_abc',
                'x-forwarded-for': '10.1.2.3, 10.0.0.2',
            })
            const result = await run(resolver, headers)
            expect(Exit.isSuccess(result)).toBe(true)
            expect(seen).toMatchObject({
                keyId: 'key-1',
                clientIp: '10.1.2.3',
            })
            expect(seen?.headers).toBe(headers)
        })

        it('fails closed with client_ip_unavailable when no trusted proxy header is configured', async () => {
            const resolver = resolverFor(
                () => Promise.resolve(keySession),
                factsWithAllowlist(['10.0.0.0/8']),
                { trustedProxyHeaders: [] }
            )
            const result = await run(
                resolver,
                new Headers({
                    'x-api-key': 'dk_abc',
                    'x-forwarded-for': '10.1.2.3',
                })
            )
            expect(Exit.isFailure(result)).toBe(true)
            if (Exit.isFailure(result)) {
                const failure = Cause.squash(result.cause)
                expect(failure).toBeInstanceOf(SessionIpRefused)
                expect(failure).toMatchObject({
                    code: 'client_ip_unavailable',
                })
            }
        })

        it('refuses a disallowed IP with ip_not_allowed before applying capabilities', async () => {
            const resolver = resolverFor(
                () => Promise.resolve(keySession),
                factsWithAllowlist(['10.0.0.0/8']),
                { trustedProxyHeaders: ['x-forwarded-for'] }
            )
            const result = await run(
                resolver,
                new Headers({
                    'x-api-key': 'dk_abc',
                    'x-forwarded-for': '192.168.1.1',
                })
            )
            expect(Exit.isFailure(result)).toBe(true)
            if (Exit.isFailure(result)) {
                expect(Cause.squash(result.cause)).toMatchObject({
                    _tag: 'SessionIpRefused',
                    code: 'ip_not_allowed',
                })
            }
        })

        it('refuses a malformed trusted proxy header as client_ip_unavailable', async () => {
            const resolver = resolverFor(
                () => Promise.resolve(keySession),
                factsWithAllowlist(['10.0.0.0/8']),
                { trustedProxyHeaders: ['x-forwarded-for'] }
            )
            const result = await run(
                resolver,
                new Headers({
                    'x-api-key': 'dk_abc',
                    'x-forwarded-for': 'garbage',
                })
            )
            expect(Exit.isFailure(result)).toBe(true)
            if (Exit.isFailure(result)) {
                expect(Cause.squash(result.cause)).toMatchObject({
                    _tag: 'SessionIpRefused',
                    code: 'client_ip_unavailable',
                })
            }
        })

        it('still resolves a key with an empty allowlist without any client IP', async () => {
            const resolver = resolverFor(
                () => Promise.resolve(keySession),
                factsWithAllowlist([]),
                { trustedProxyHeaders: [] }
            )
            const result = await run(
                resolver,
                new Headers({ 'x-api-key': 'dk_abc' })
            )
            expect(Exit.isSuccess(result)).toBe(true)
            if (Exit.isSuccess(result)) {
                expect(result.value?.user.credential).toMatchObject({
                    role: 'viewer',
                })
            }
        })

        it('matches canonical IPv6 allowlist rules', async () => {
            const resolver = resolverFor(
                () => Promise.resolve(keySession),
                factsWithAllowlist(['2001:db8::/32']),
                { trustedProxyHeaders: ['x-real-ip'] }
            )
            const allowed = await run(
                resolver,
                new Headers({
                    'x-api-key': 'dk_abc',
                    'x-real-ip': '2001:db8::5',
                })
            )
            const refused = await run(
                resolver,
                new Headers({
                    'x-api-key': 'dk_abc',
                    'x-real-ip': '2001:db9::5',
                })
            )
            expect(Exit.isSuccess(allowed)).toBe(true)
            expect(Exit.isFailure(refused)).toBe(true)
        })
    })
})

describe('SessionResolver organisation MFA policy', () => {
    afterEach(() => {
        installMfaPolicy(null)
        installMfaOrganizationPolicies({})
    })

    const orgSession = (
        activeOrganizationId: string | null,
        twoFactorEnabled = false
    ) => ({
        session: { id: 's-org', activeOrganizationId },
        user: { id: 'u1', role: 'operator', twoFactorEnabled },
    })

    it('enforces the active organisation override from the session tenant', async () => {
        installMfaOrganizationPolicies({
            'org-1': {
                enabled: true,
                factor: 'totp',
                roles: ['operator'],
                projects: [],
            },
        })
        const outstanding = await run(
            resolverFor(() => Promise.resolve(orgSession('org-1')))
        )
        const satisfied = await run(
            resolverFor(() => Promise.resolve(orgSession('org-1', true)))
        )
        const otherOrg = await run(
            resolverFor(() => Promise.resolve(orgSession('org-2')))
        )

        expect(
            Exit.isSuccess(outstanding) && outstanding.value?.user.mfaRequired
        ).toBe(true)
        expect(
            Exit.isSuccess(satisfied) && satisfied.value?.user.mfaRequired
        ).toBeUndefined()
        expect(
            Exit.isSuccess(otherOrg) && otherOrg.value?.user.mfaRequired
        ).toBeUndefined()
    })

    it('does not let the organisation override weaken the platform factor floor', async () => {
        installMfaPolicy({
            enabled: true,
            factor: 'passkey',
            roles: ['operator'],
            projects: [],
        })
        installMfaOrganizationPolicies({
            'org-1': {
                enabled: true,
                factor: 'totp',
                roles: ['operator'],
                projects: [],
            },
        })
        const result = await run(
            resolverFor(() => Promise.resolve(orgSession('org-1', true)))
        )
        expect(Exit.isSuccess(result) && result.value?.user.mfaRequired).toBe(
            true
        )
    })

    it('enforces the platform policy when the active organisation has no override', async () => {
        installMfaPolicy({
            enabled: true,
            factor: 'totp',
            roles: ['operator'],
            projects: [],
        })
        const result = await run(
            resolverFor(() => Promise.resolve(orgSession('org-3')))
        )
        expect(Exit.isSuccess(result) && result.value?.user.mfaRequired).toBe(
            true
        )
    })
})

describe('SessionResolver service account bearer tokens', () => {
    const tokenId = '11111111-1111-4111-8111-111111111111'
    const accountId = '22222222-2222-4222-8222-222222222222'

    const tokenRecord = (
        overrides: Partial<ServiceAccountTokenRecord> = {}
    ): ServiceAccountTokenRecord => ({
        tokenId,
        accountId,
        organizationId: 'org-1',
        role: 'viewer',
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        accountExpiresAt: null,
        accountStatus: 'active',
        ...overrides,
    })

    const failureOf = (result: Awaited<ReturnType<typeof run>>) => {
        if (!Exit.isFailure(result)) throw new Error('expected failure')
        return Cause.squash(result.cause)
    }

    it('resolves a valid Authorization Bearer dsa_ token into the synthetic service-account session', async () => {
        const token = mintServiceAccountToken()
        const getSession = vi.fn(() => Promise.resolve(session))
        const resolveServiceAccountToken = vi.fn(() =>
            Promise.resolve(tokenRecord())
        )
        const markServiceAccountTokenUsed = vi.fn()
        const resolver = resolverFor(getSession, undefined, {
            resolveServiceAccountToken,
            markServiceAccountTokenUsed,
        })

        const result = await run(
            resolver,
            new Headers({ authorization: `Bearer ${token}` })
        )
        const value = Exit.isSuccess(result) ? result.value : null
        await Promise.resolve()

        expect(value).toMatchObject({
            session: {
                id: `sa-token:${tokenId}`,
                userId: accountId,
                activeOrganizationId: 'org-1',
            },
            user: {
                id: accountId,
                role: 'viewer',
                kind: 'service_account',
                email: '',
                twoFactorEnabled: false,
            },
        })
        expect(getSession).not.toHaveBeenCalled()
        expect(resolveServiceAccountToken).toHaveBeenCalledWith(
            hashServiceAccountToken(token)
        )
        expect(markServiceAccountTokenUsed).toHaveBeenCalledWith(tokenId)
        const serialized = JSON.stringify(value)
        expect(serialized).not.toContain(token)
        expect(serialized).not.toContain(hashServiceAccountToken(token))
    })

    it('accepts x-service-account-token and prefers it over a bearer token', async () => {
        const direct = mintServiceAccountToken()
        const bearer = mintServiceAccountToken()
        const resolveServiceAccountToken = vi.fn(() =>
            Promise.resolve(tokenRecord())
        )
        const result = await run(
            resolverFor(() => Promise.resolve(session), undefined, {
                resolveServiceAccountToken,
            }),
            new Headers({
                'x-service-account-token': direct,
                authorization: `Bearer ${bearer}`,
            })
        )
        expect(Exit.isSuccess(result)).toBe(true)
        expect(resolveServiceAccountToken).toHaveBeenCalledWith(
            hashServiceAccountToken(direct)
        )
    })

    it('refuses revoked, expired, forbidden and unknown tokens with typed errors', async () => {
        const token = mintServiceAccountToken()
        const cases: readonly [
            ServiceAccountTokenRecord | null,
            SessionServiceAccountRefused['code'],
        ][] = [
            [
                tokenRecord({ revokedAt: new Date(0) }),
                'service_account_revoked',
            ],
            [
                tokenRecord({ accountStatus: 'revoked' }),
                'service_account_revoked',
            ],
            [
                tokenRecord({ expiresAt: new Date(0) }),
                'service_account_expired',
            ],
            [tokenRecord({ role: ' ' }), 'service_account_forbidden'],
            [null, 'service_account_not_found'],
        ]
        for (const [record, code] of cases) {
            const result = await run(
                resolverFor(() => Promise.resolve(session), undefined, {
                    resolveServiceAccountToken: () => Promise.resolve(record),
                }),
                new Headers({ authorization: `Bearer ${token}` })
            )
            const failure = failureOf(result)
            expect(failure).toBeInstanceOf(SessionServiceAccountRefused)
            expect(failure).toMatchObject({
                _tag: 'SessionServiceAccountRefused',
                code,
            })
            expect(JSON.stringify(failure)).not.toContain(token)
        }
    })

    it('returns null for malformed service tokens without falling back to Better Auth', async () => {
        const getSession = vi.fn(() => Promise.resolve(session))
        const resolveServiceAccountToken = vi.fn(() =>
            Promise.resolve(tokenRecord())
        )
        for (const headers of [
            new Headers({ 'x-service-account-token': 'dsa_short' }),
            new Headers({
                authorization: `Bearer ${mintServiceAccountToken()}x`,
            }),
        ]) {
            const result = await run(
                resolverFor(getSession, undefined, {
                    resolveServiceAccountToken,
                }),
                headers
            )
            expect(Exit.isSuccess(result) && result.value).toBeNull()
        }
        expect(getSession).not.toHaveBeenCalled()
        expect(resolveServiceAccountToken).not.toHaveBeenCalled()
    })

    it('refuses ambiguous API-key plus service-account credentials fail-closed', async () => {
        const resolveServiceAccountToken = vi.fn(() =>
            Promise.resolve(tokenRecord())
        )
        const result = await run(
            resolverFor(() => Promise.resolve(session), undefined, {
                resolveServiceAccountToken,
            }),
            new Headers({
                'x-api-key': 'dk_live-key',
                authorization: `Bearer ${mintServiceAccountToken()}`,
            })
        )
        expect(failureOf(result)).toMatchObject({
            _tag: 'SessionServiceAccountRefused',
            code: 'service_account_forbidden',
            reason: expect.stringContaining('ambiguous'),
        })
        expect(resolveServiceAccountToken).not.toHaveBeenCalled()
    })

    it('returns null without a configured token resolver port and never asks Better Auth', async () => {
        const getSession = vi.fn(() => Promise.resolve(session))
        const result = await run(
            resolverFor(getSession),
            new Headers({
                authorization: `Bearer ${mintServiceAccountToken()}`,
            })
        )
        expect(Exit.isSuccess(result) && result.value).toBeNull()
        expect(getSession).not.toHaveBeenCalled()
    })
})
