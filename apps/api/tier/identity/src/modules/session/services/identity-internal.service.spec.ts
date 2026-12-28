import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    SESSION_TOKEN_AUDIENCE,
    sessionTokenRingKeys,
    type SessionCredentialFacts,
    verifySessionToken,
} from '@deployer/auth/server'
import type { IdentitySessionCredentials } from '@deployer/identity-contracts'
import type { SessionCredentialQuery } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import {
    PurposeSecrets,
    type PurposeSecretsShape,
} from '@deployer/shared/core/modules/node-state/purpose-secrets'

import {
    IdentityInternalService,
    readDbCredentialFacts,
    type IdentityInternalServiceShape,
} from './identity-internal.service'

const ANONYMOUS = {
    session: null,
    user: null,
    mfa: { totp: false, passkey: false },
    apiKey: null,
}

const SESSION_RING = {
    generation: 1,
    current: 'a'.repeat(64),
    previous: [],
} as const

const BROWSER_INPUT: IdentitySessionCredentials = {
    cookie: 'session=cookie-value',
    authorization: null,
    apiKey: null,
}

const KEY_INPUT: IdentitySessionCredentials = {
    cookie: null,
    authorization: null,
    apiKey: 'dk_live_key',
}

function betterAuthSession(
    overrides: {
        readonly expiresAt?: Date
        readonly role?: string | null
        readonly twoFactorEnabled?: boolean
        readonly activeOrganizationId?: string | null
    } = {}
) {
    return {
        session: {
            id: 'session-1',
            userId: 'user-1',
            token: 'session-token-value',
            expiresAt: overrides.expiresAt ?? new Date(Date.now() + 60_000),
            activeOrganizationId: overrides.activeOrganizationId ?? null,
        },
        user: {
            id: 'user-1',
            email: 'person@example.com',
            name: 'Person',
            emailVerified: true,
            role: overrides.role ?? 'admin',
            twoFactorEnabled: overrides.twoFactorEnabled ?? false,
            banned: false,
            impersonatedBy: null,
            createdAt: new Date(),
            updatedAt: new Date(),
        },
    }
}

function fakePurposeSecrets(
    ring: typeof SESSION_RING | null
): PurposeSecretsShape {
    return {
        get: (purpose) =>
            Effect.succeed(
                purpose === 'session' ? (ring?.current ?? null) : null
            ),
        accepted: (purpose) =>
            Effect.succeed(
                purpose === 'session' && ring !== null ? [ring.current] : []
            ),
        ring: (purpose) => Effect.succeed(purpose === 'session' ? ring : null),
    }
}

type ReadCredential = (
    query: SessionCredentialQuery
) => Effect.Effect<SessionCredentialFacts | null, unknown>

function runIntrospection(
    getSession: ReturnType<typeof vi.fn>,
    readCredential: ReadCredential,
    input: IdentitySessionCredentials,
    options: {
        readonly readEpochFor?: (
            database: DatabaseShape
        ) => Effect.Effect<number | null, unknown>
        readonly secrets?: PurposeSecretsShape
    } = {}
) {
    const service = new IdentityInternalService.live(
        (_database, query) => readCredential(query),
        undefined,
        undefined,
        options.readEpochFor
    )
    const program = service.introspect(input).pipe(
        Effect.provideService(AuthCoreService, {
            instance: { api: { getSession } },
        } as never),
        Effect.provideService(DatabasePort, { db: {} } as never)
    )
    return Effect.runPromise(
        options.secrets === undefined
            ? program
            : program.pipe(
                  Effect.provideService(PurposeSecrets, options.secrets)
              )
    )
}

function runAuthzEpoch(
    service: IdentityInternalServiceShape,
    db: DatabaseShape['db'] = {} as DatabaseShape['db']
) {
    return Effect.runPromise(
        service
            .authzEpoch()
            .pipe(Effect.provideService(DatabasePort, { db } as never))
    )
}

function sentHeaders(getSession: ReturnType<typeof vi.fn>): Headers {
    const call = getSession.mock.calls[0]?.[0] as
        { readonly headers?: Headers } | undefined
    if (call?.headers === undefined)
        throw new Error('getSession got no headers')
    return call.headers
}

describe('IdentityInternalService', () => {
    it('maps a valid browser session and never leaks its token or email', async () => {
        const getSession = vi.fn(() => Promise.resolve(betterAuthSession()))
        const readCredential = vi.fn<ReadCredential>(() =>
            Effect.succeed({
                mfa: { totp: true, passkey: true },
            })
        )

        const result = await runIntrospection(
            getSession,
            readCredential,
            BROWSER_INPUT
        )

        expect(result.session).toMatchObject({
            id: 'session-1',
            userId: 'user-1',
        })
        expect(result.session?.expiresAt).toBeInstanceOf(Date)
        expect(result.user).toMatchObject({
            id: 'user-1',
            role: 'admin',
            twoFactorEnabled: false,
            banned: false,
            impersonatedBy: null,
        })
        expect(result.mfa).toEqual({ totp: true, passkey: true })
        expect(result.apiKey).toBeNull()

        const headers = sentHeaders(getSession)
        expect(headers.get('cookie')).toBe('session=cookie-value')
        expect(headers.get('authorization')).toBeNull()
        expect(headers.get('x-api-key')).toBeNull()

        // The reader answers the account's enrolled factors for a browser session too.
        expect(readCredential).toHaveBeenCalledWith({
            keyId: null,
            sessionId: 'session-1',
            userId: 'user-1',
            twoFactorEnabled: false,
        })

        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain('session-token-value')
        expect(serialized).not.toContain('person@example.com')
    })

    it('returns the API-key facts without applying the role cap', async () => {
        const getSession = vi.fn(() =>
            Promise.resolve(
                betterAuthSession({
                    role: 'superAdmin',
                    twoFactorEnabled: true,
                })
            )
        )
        const readCredential = vi.fn<ReadCredential>(() =>
            Effect.succeed({
                apiKey: {
                    role: 'viewer',
                    scope: { type: 'project', projectId: 'project-1' },
                    permissions: ['project:read'],
                },
                mfa: { totp: true, passkey: false },
            })
        )

        const result = await runIntrospection(
            getSession,
            readCredential,
            KEY_INPUT
        )

        expect(sentHeaders(getSession).get('x-api-key')).toBe('dk_live_key')
        expect(readCredential).toHaveBeenCalledWith({
            keyId: 'session-1',
            sessionId: 'session-1',
            userId: 'user-1',
            twoFactorEnabled: true,
        })
        expect(result.apiKey).toEqual({
            role: 'viewer',
            scope: { type: 'project', projectId: 'project-1' },
            permissions: ['project:read'],
        })
        // The key's ceiling is the consumer's to apply; identity returns the owner's
        // raw session role beside the key facts.
        expect(result.user?.role).toBe('superAdmin')
        expect(result.mfa).toEqual({ totp: true, passkey: false })
    })

    it('propagates a Better Auth failure instead of answering anonymously', async () => {
        const getSession = vi.fn(() =>
            Promise.reject(new Error('auth store unavailable'))
        )
        const readCredential = vi.fn<ReadCredential>()

        await expect(
            runIntrospection(getSession, readCredential, BROWSER_INPUT)
        ).rejects.toThrow('auth store unavailable')
        expect(readCredential).not.toHaveBeenCalled()
    })

    it('answers anonymously when Better Auth finds no session', async () => {
        const getSession = vi.fn(() => Promise.resolve(null))
        const readCredential = vi.fn<ReadCredential>()

        const result = await runIntrospection(
            getSession,
            readCredential,
            BROWSER_INPUT
        )

        expect(result).toEqual(ANONYMOUS)
        expect(readCredential).not.toHaveBeenCalled()
    })

    it('answers anonymously for an expired session', async () => {
        const getSession = vi.fn(() =>
            Promise.resolve(
                betterAuthSession({ expiresAt: new Date(Date.now() - 1_000) })
            )
        )
        const readCredential = vi.fn<ReadCredential>()

        const result = await runIntrospection(
            getSession,
            readCredential,
            BROWSER_INPUT
        )

        expect(result).toEqual(ANONYMOUS)
        expect(readCredential).not.toHaveBeenCalled()
    })

    it.each([
        [
            'rejects',
            () => Effect.fail(new Error('credential store unavailable')),
        ],
        ['returns null', () => Effect.succeed(null)],
    ] as const)(
        'caps a key request when the credential read %s',
        async (_name, read) => {
            const getSession = vi.fn(() =>
                Promise.resolve(betterAuthSession({ twoFactorEnabled: true }))
            )
            const readCredential = vi.fn<ReadCredential>(read)

            const result = await runIntrospection(
                getSession,
                readCredential,
                KEY_INPUT
            )

            expect(result.organizationId).toBeNull()
            expect(result.apiKey).toEqual({
                role: null,
                scope: { type: 'platform' },
                permissions: [],
                organizationId: null,
            })
            expect(result.mfa).toEqual({ totp: true, passkey: false })
        }
    )

    it('falls back to the enrolled factor for a browser session the reader fails', async () => {
        const getSession = vi.fn(() =>
            Promise.resolve(betterAuthSession({ twoFactorEnabled: true }))
        )
        const readCredential = vi.fn<ReadCredential>(() =>
            Effect.fail(new Error('credential store unavailable'))
        )

        const result = await runIntrospection(
            getSession,
            readCredential,
            BROWSER_INPUT
        )

        expect(result.apiKey).toBeNull()
        expect(result.mfa).toEqual({ totp: true, passkey: false })
    })

    it('mints a verifiable session token from the current authorization epoch', async () => {
        const getSession = vi.fn(() =>
            Promise.resolve(
                betterAuthSession({
                    role: 'admin',
                    twoFactorEnabled: true,
                })
            )
        )
        const readCredential = vi.fn<ReadCredential>(() =>
            Effect.succeed({
                apiKey: {
                    role: 'viewer',
                    scope: { type: 'project', projectId: 'project-1' },
                    permissions: ['project:read'],
                },
                mfa: { totp: true, passkey: false },
            })
        )

        const result = await runIntrospection(
            getSession,
            readCredential,
            KEY_INPUT,
            {
                readEpochFor: () => Effect.succeed(3),
                secrets: fakePurposeSecrets(SESSION_RING),
            }
        )

        expect(result.epoch).toBe(3)
        expect(result.apiKey).toEqual({
            role: 'viewer',
            scope: { type: 'project', projectId: 'project-1' },
            permissions: ['project:read'],
        })
        expect(result.accessToken).not.toBeNull()
        const accessToken = result.accessToken
        if (accessToken === null || accessToken === undefined) {
            throw new Error('expected an access token')
        }
        expect(accessToken.expiresAt).toBeInstanceOf(Date)

        const verified = verifySessionToken(accessToken.token, {
            audience: SESSION_TOKEN_AUDIENCE,
            publicKeys: sessionTokenRingKeys(SESSION_RING).publicKeys,
            now: new Date(),
            currentEpoch: 3,
        })
        if (!verified.ok) throw new Error('minted token did not verify')
        expect(verified.claims).toMatchObject({
            sub: 'user-1',
            role: 'admin',
            sid: 'session-1',
            epoch: 3,
            twoFactorEnabled: true,
            banned: false,
            impersonatedBy: null,
            mfa: { totp: true, passkey: false },
        })
        expect(verified.claims.apiKey).toEqual({
            role: 'viewer',
            scope: { type: 'project', projectId: 'project-1' },
            permissions: ['project:read'],
        })

        const payload = Buffer.from(
            accessToken.token.split('.')[1] ?? '',
            'base64url'
        ).toString('utf8')
        expect(payload).not.toContain('session-token-value')
        expect(payload).not.toContain('person@example.com')
        expect(accessToken.token).not.toContain('session-token-value')
        expect(accessToken.token).not.toContain('person@example.com')
    })

    it('mints browser session tokens with a null apiKey claim', async () => {
        const getSession = vi.fn(() =>
            Promise.resolve(
                betterAuthSession({
                    role: 'admin',
                    twoFactorEnabled: true,
                })
            )
        )
        const readCredential = vi.fn<ReadCredential>(() =>
            Effect.succeed({
                mfa: { totp: true, passkey: true },
            })
        )

        const result = await runIntrospection(
            getSession,
            readCredential,
            BROWSER_INPUT,
            {
                readEpochFor: () => Effect.succeed(3),
                secrets: fakePurposeSecrets(SESSION_RING),
            }
        )

        expect(result.apiKey).toBeNull()
        expect(result.accessToken).not.toBeNull()
        const accessToken = result.accessToken
        if (accessToken === null || accessToken === undefined) {
            throw new Error('expected an access token')
        }

        const verified = verifySessionToken(accessToken.token, {
            audience: SESSION_TOKEN_AUDIENCE,
            publicKeys: sessionTokenRingKeys(SESSION_RING).publicKeys,
            now: new Date(),
            currentEpoch: 3,
        })
        if (!verified.ok) throw new Error('minted token did not verify')
        expect(verified.claims).toMatchObject({
            sub: 'user-1',
            role: 'admin',
            sid: 'session-1',
            epoch: 3,
            twoFactorEnabled: true,
            banned: false,
            impersonatedBy: null,
            mfa: { totp: true, passkey: true },
        })
        expect(verified.claims.apiKey).toBeNull()
    })

    it('exposes the browser session organization and mints it into the token', async () => {
        const getSession = vi.fn(() =>
            Promise.resolve(betterAuthSession({ role: 'admin' }))
        )
        const readCredential = vi.fn<ReadCredential>(() =>
            Effect.succeed({
                mfa: { totp: true, passkey: true },
                organizationId: 'org-browser',
            })
        )

        const result = await runIntrospection(
            getSession,
            readCredential,
            BROWSER_INPUT,
            {
                readEpochFor: () => Effect.succeed(3),
                secrets: fakePurposeSecrets(SESSION_RING),
            }
        )

        expect(result.organizationId).toBe('org-browser')
        expect(result.apiKey).toBeNull()
        const accessToken = result.accessToken
        if (accessToken === null || accessToken === undefined) {
            throw new Error('expected an access token')
        }
        const verified = verifySessionToken(accessToken.token, {
            audience: SESSION_TOKEN_AUDIENCE,
            publicKeys: sessionTokenRingKeys(SESSION_RING).publicKeys,
            now: new Date(),
            currentEpoch: 3,
        })
        if (!verified.ok) throw new Error('minted token did not verify')
        expect(verified.claims.org).toBe('org-browser')
        expect(verified.claims.apiKey).toBeNull()
    })

    it('exposes the API-key organization on the root and apiKey and mints both claims', async () => {
        const getSession = vi.fn(() =>
            Promise.resolve(betterAuthSession({ role: 'admin' }))
        )
        const apiKey = {
            role: 'viewer',
            scope: { type: 'project' as const, projectId: 'project-1' },
            permissions: ['project:read'] as const,
        }
        const readCredential = vi.fn<ReadCredential>(() =>
            Effect.succeed({
                apiKey,
                mfa: { totp: true, passkey: false },
                organizationId: 'org-key',
            })
        )

        const result = await runIntrospection(
            getSession,
            readCredential,
            KEY_INPUT,
            {
                readEpochFor: () => Effect.succeed(3),
                secrets: fakePurposeSecrets(SESSION_RING),
            }
        )

        expect(result.organizationId).toBe('org-key')
        expect(result.apiKey).toEqual({
            ...apiKey,
            organizationId: 'org-key',
        })
        const accessToken = result.accessToken
        if (accessToken === null || accessToken === undefined) {
            throw new Error('expected an access token')
        }
        const verified = verifySessionToken(accessToken.token, {
            audience: SESSION_TOKEN_AUDIENCE,
            publicKeys: sessionTokenRingKeys(SESSION_RING).publicKeys,
            now: new Date(),
            currentEpoch: 3,
        })
        if (!verified.ok) throw new Error('minted token did not verify')
        expect(verified.claims.org).toBe('org-key')
        expect(verified.claims.apiKey?.organizationId).toBe('org-key')
    })

    it('falls back to the Better Auth session organization when the browser reader fails', async () => {
        const getSession = vi.fn(() =>
            Promise.resolve(
                betterAuthSession({ activeOrganizationId: ' org-session ' })
            )
        )
        const readCredential = vi.fn<ReadCredential>(() =>
            Effect.fail(new Error('credential store unavailable'))
        )

        const result = await runIntrospection(
            getSession,
            readCredential,
            BROWSER_INPUT
        )

        expect(result.organizationId).toBe('org-session')
        expect(result.apiKey).toBeNull()
    })

    it('maps the session but omits the token when the epoch is unreadable', async () => {
        const getSession = vi.fn(() =>
            Promise.resolve(betterAuthSession({ role: 'admin' }))
        )
        const readCredential = vi.fn<ReadCredential>(() =>
            Effect.succeed({
                mfa: { totp: true, passkey: true },
            })
        )

        const result = await runIntrospection(
            getSession,
            readCredential,
            BROWSER_INPUT,
            {
                readEpochFor: () => Effect.succeed(null),
                secrets: fakePurposeSecrets(SESSION_RING),
            }
        )

        expect(result.session).toMatchObject({
            id: 'session-1',
            userId: 'user-1',
        })
        expect(result.user).toMatchObject({ id: 'user-1', role: 'admin' })
        expect(result.epoch).toBeNull()
        expect(result.accessToken).toBeNull()
    })

    it('answers the epoch from the injected reader', async () => {
        const service = new IdentityInternalService.live(
            undefined,
            undefined,
            undefined,
            () => Effect.succeed(3)
        )

        expect(await runAuthzEpoch(service)).toEqual({ value: 3 })
    })

    it('answers epoch 0 for a missing row or fake db without select', async () => {
        const fakeDb = {
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: () => Effect.succeed([]),
                    }),
                }),
            }),
        }

        expect(await runAuthzEpoch(new IdentityInternalService.live())).toEqual(
            { value: 0 }
        )
        expect(
            await runAuthzEpoch(
                new IdentityInternalService.live(),
                fakeDb as never
            )
        ).toEqual({ value: 0 })
    })

    it('answers a null epoch when the epoch read fails', async () => {
        const failingDb = {
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: () =>
                            Effect.fail(new Error('epoch store unavailable')),
                    }),
                }),
            }),
        }

        expect(
            await runAuthzEpoch(
                new IdentityInternalService.live(),
                failingDb as never
            )
        ).toEqual({ value: null })
    })
})

function fakeCredentialDatabase(rows: {
    readonly apikey?: readonly Record<string, unknown>[]
    readonly passkey?: readonly Record<string, unknown>[]
    readonly session?: readonly Record<string, unknown>[]
}) {
    const selects: string[][] = []
    const database = {
        db: {
            select: (columns: Record<string, unknown>) => {
                selects.push(Object.keys(columns))
                return {
                    from: () => ({
                        where: () => ({
                            limit: () =>
                                Effect.succeed(
                                    'metadata' in columns
                                        ? (rows.apikey ?? [])
                                        : 'activeOrganizationId' in columns
                                          ? (rows.session ?? [])
                                          : (rows.passkey ?? [])
                                ),
                        }),
                    }),
                }
            },
        },
    } as unknown as DatabaseShape
    return { database, selects }
}

describe('readDbCredentialFacts', () => {
    it('reads the key row organization and fails closed when the key row is missing', async () => {
        const withKey = fakeCredentialDatabase({
            apikey: [
                {
                    metadata: JSON.stringify({ credentialRole: 'viewer' }),
                    permissions: JSON.stringify({ project: ['read'] }),
                    organizationId: ' org-key ',
                },
            ],
        })
        const facts = await Effect.runPromise(
            readDbCredentialFacts(withKey.database, {
                keyId: 'key-1',
                sessionId: 'session-1',
                userId: 'user-1',
                twoFactorEnabled: true,
            })
        )

        expect(withKey.selects[0]).toContain('organizationId')
        expect(facts).toEqual({
            apiKey: {
                role: 'viewer',
                scope: { type: 'platform' },
                permissions: ['project:read'],
            },
            mfa: { totp: true, passkey: false },
            organizationId: 'org-key',
        })

        const missing = fakeCredentialDatabase({})
        const missingFacts = await Effect.runPromise(
            readDbCredentialFacts(missing.database, {
                keyId: 'key-1',
                sessionId: 'session-1',
                userId: 'user-1',
                twoFactorEnabled: false,
            })
        )
        expect(missingFacts).toEqual({
            mfa: { totp: false, passkey: false },
            organizationId: null,
        })
    })

    it('reads the browser session organization and omits it when no sessionId is supplied', async () => {
        const withSession = fakeCredentialDatabase({
            session: [{ activeOrganizationId: ' org-browser ' }],
            passkey: [{ id: 'pk-1' }],
        })
        const facts = await Effect.runPromise(
            readDbCredentialFacts(withSession.database, {
                keyId: null,
                sessionId: 'session-1',
                userId: 'user-1',
                twoFactorEnabled: false,
            })
        )

        expect(withSession.selects[0]).toContain('activeOrganizationId')
        expect(facts).toEqual({
            mfa: { totp: false, passkey: true },
            organizationId: 'org-browser',
        })

        const invalid = await Effect.runPromise(
            readDbCredentialFacts(
                fakeCredentialDatabase({
                    session: [{ activeOrganizationId: 'bad org!' }],
                    passkey: [],
                }).database,
                {
                    keyId: null,
                    sessionId: 'session-1',
                    userId: 'user-1',
                    twoFactorEnabled: false,
                }
            )
        )
        expect(invalid?.organizationId).toBeNull()

        const absent = await Effect.runPromise(
            readDbCredentialFacts(fakeCredentialDatabase({}).database, {
                keyId: null,
                userId: 'user-1',
                twoFactorEnabled: false,
            })
        )
        expect(absent).toEqual({ mfa: { totp: false, passkey: false } })
        expect(absent).not.toHaveProperty('organizationId')
    })
})
