import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    SESSION_TOKEN_COOKIE,
    SESSION_TOKEN_HEADER,
    sessionTokenKeyPair,
    sessionTokenRingKeys,
    signSessionToken,
} from '@deployer/auth/server'

import {
    SessionLookupFailed,
    SessionResolver,
    type SessionResolverShape,
} from './session-resolver'

import type { PurposeKeyRing } from '../../../node-state/purpose-keys'
import type { SecretShape } from '../secrets'
import type { IdentitySessionCredentials } from '@deployer/identity-contracts'

const NOW = new Date('2026-01-01T00:00:00.000Z')
const EXPIRES = new Date('2026-01-01T00:01:00.000Z')

const CURRENT_SESSION_KEY = '11'.repeat(32)
const PREVIOUS_SESSION_KEY = '22'.repeat(32)
const sessionRing: PurposeKeyRing = {
    generation: 2,
    current: CURRENT_SESSION_KEY,
    previous: [{ generation: 1, key: PREVIOUS_SESSION_KEY }],
}
const currentSigner = sessionTokenRingKeys(sessionRing).signing
const previousSigner = sessionTokenKeyPair(PREVIOUS_SESSION_KEY, 1)
const ringReader = () => Effect.succeed<PurposeKeyRing | null>(sessionRing)

type TokenInput = Parameters<typeof signSessionToken>[0]
const tokenInput = (overrides: Partial<TokenInput> = {}): TokenInput => ({
    sub: 'u-1',
    role: 'viewer',
    sid: 's-1',
    sidExpiresAt: Math.floor(NOW.getTime() / 1000) + 3_600,
    epoch: 5,
    twoFactorEnabled: true,
    banned: false,
    impersonatedBy: null,
    mfa: { totp: true, passkey: false },
    ...overrides,
})
const tokenFor = (
    overrides: Partial<TokenInput> = {},
    signer = currentSigner
) =>
    signSessionToken(tokenInput(overrides), signer, {
        now: NOW,
        ttlSeconds: 60,
    })

const secret = (value: string | null): SecretShape => ({
    get: () => Effect.succeed(value),
})

type Answer = {
    session: {
        id: string
        userId: string
        expiresAt: Date
    } | null
    user: {
        id: string
        role: string | null
        twoFactorEnabled: boolean
        banned: boolean | null
        impersonatedBy: string | null
    } | null
    mfa: { totp: boolean; passkey: boolean }
    apiKey: {
        role: string | null
        scope:
            | { type: 'platform' }
            | { type: 'project'; projectId: string }
            | {
                  type: 'environment'
                  projectId: string
                  environmentId: string
              }
        permissions: string[]
        organizationId?: string | null
    } | null
    organizationId?: string | null
}

const answer = (overrides: Partial<Answer> = {}): Answer => ({
    session: { id: 's-1', userId: 'u-1', expiresAt: EXPIRES },
    user: {
        id: 'u-1',
        role: 'viewer',
        twoFactorEnabled: true,
        banned: false,
        impersonatedBy: null,
    },
    mfa: { totp: true, passkey: false },
    apiKey: null,
    ...overrides,
})

const resolverFor = (options: {
    introspect?: (
        input: IdentitySessionCredentials
    ) => Effect.Effect<unknown, unknown>
    secret?: string | null
    sessionKeyRing?: () => Effect.Effect<PurposeKeyRing | null>
    epoch?: () => Effect.Effect<number | null, unknown>
    introspectionTtlMs?: number
    epochTtlMs?: number
    now?: () => Date
    authzEpoch?: (
        input: Record<string, never>
    ) => Effect.Effect<unknown, unknown>
}) => {
    const introspect = vi.fn(
        options.introspect ??
            ((): Effect.Effect<unknown, unknown> => Effect.succeed(null))
    )
    const resolver = new SessionResolver.remote({
        origin: 'http://svc-identity:3102',
        secret: secret(
            options.secret === undefined ? 'platform-secret' : options.secret
        ),
        source: 'svc-bff',
        now: options.now ?? (() => NOW),
        client: {
            introspect,
            ...(options.authzEpoch === undefined
                ? {}
                : { authzEpoch: options.authzEpoch }),
        },
        ...(options.sessionKeyRing === undefined
            ? {}
            : { sessionKeyRing: options.sessionKeyRing }),
        ...(options.epoch === undefined ? {} : { epoch: options.epoch }),
        ...(options.introspectionTtlMs === undefined
            ? {}
            : { introspectionTtlMs: options.introspectionTtlMs }),
        ...(options.epochTtlMs === undefined
            ? {}
            : { epochTtlMs: options.epochTtlMs }),
    })
    return { resolver, introspect }
}

const headers = () =>
    new Headers({
        cookie: 'better-auth.session_token=abc',
        authorization: 'Bearer token-123',
        'x-api-key': 'dk_key_123',
        'x-forwarded-for': '203.0.113.9',
        'user-agent': 'vitest',
    })

const run = (resolver: SessionResolverShape, requestHeaders = headers()) =>
    Effect.runPromiseExit(resolver.resolve(requestHeaders))

const failureOf = <A>(exit: Exit.Exit<A, SessionLookupFailed>) =>
    Exit.isFailure(exit)
        ? (Cause.squash(exit.cause) as SessionLookupFailed)
        : null

describe('SessionResolver.remote', () => {
    it('resolves a valid browser session into the same UserSession shape', async () => {
        const { resolver } = resolverFor({
            introspect: () => Effect.succeed(answer()),
        })
        const exit = await run(resolver)
        expect(Exit.isSuccess(exit)).toBe(true)
        const value = Exit.isSuccess(exit) ? exit.value : null

        expect(value?.session.id).toBe('s-1')
        expect(value?.session.userId).toBe('u-1')
        expect(value?.session.expiresAt).toEqual(EXPIRES)
        // Inert Better Auth columns: only id/role/credential/mfa are read downstream.
        expect(value?.session.token).toBe('')
        expect(value?.session.ipAddress).toBeNull()
        expect(value?.user.id).toBe('u-1')
        expect(value?.user.role).toBe('viewer')
        expect(value?.user.mfa).toEqual({ totp: true, passkey: false })
        expect(value?.user.impersonatedBy).toBeNull()
    })

    it('caps an API-key session to the key role and filters permissions outside the catalogue', async () => {
        const { resolver } = resolverFor({
            introspect: () =>
                Effect.succeed(
                    answer({
                        user: {
                            id: 'u-1',
                            role: 'superAdmin',
                            twoFactorEnabled: false,
                            banned: false,
                            impersonatedBy: null,
                        },
                        apiKey: {
                            role: 'viewer',
                            scope: { type: 'project', projectId: 'p-1' },
                            permissions: ['project:read', 'not:a-permission'],
                        },
                    })
                ),
        })
        const exit = await run(resolver)
        const value = Exit.isSuccess(exit) ? exit.value : null

        expect(value?.user.role).toBe('viewer')
        expect(value?.user.credential).toEqual({
            role: 'viewer',
            scope: { type: 'project', projectId: 'p-1' },
            permissions: ['project:read'],
        })
    })

    it('maps the introspection organization onto session.activeOrganizationId', async () => {
        const rootOrg = resolverFor({
            introspect: () =>
                Effect.succeed(answer({ organizationId: 'org-root' })),
        })
        const rootExit = await run(rootOrg.resolver)
        expect(
            Exit.isSuccess(rootExit) &&
                rootExit.value?.session.activeOrganizationId
        ).toBe('org-root')

        const keyOrg = resolverFor({
            introspect: () =>
                Effect.succeed(
                    answer({
                        apiKey: {
                            role: 'viewer',
                            scope: { type: 'platform' },
                            permissions: ['project:read'],
                            organizationId: 'org-key',
                        },
                    })
                ),
        })
        const keyExit = await run(keyOrg.resolver)
        expect(
            Exit.isSuccess(keyExit) &&
                keyExit.value?.session.activeOrganizationId
        ).toBe('org-key')

        const legacy = resolverFor({
            introspect: () => Effect.succeed(answer()),
        })
        const legacyExit = await run(legacy.resolver)
        expect(
            Exit.isSuccess(legacyExit) &&
                legacyExit.value?.session.activeOrganizationId
        ).toBeNull()
    })

    it('is null when identity answers a null session', async () => {
        const { resolver } = resolverFor({
            introspect: () =>
                Effect.succeed(answer({ session: null, user: null })),
        })
        const exit = await run(resolver)
        expect(Exit.isSuccess(exit) && exit.value).toBeNull()
    })

    it('is null when the session is past its expiry', async () => {
        const { resolver } = resolverFor({
            introspect: () =>
                Effect.succeed(
                    answer({
                        session: {
                            id: 's-1',
                            userId: 'u-1',
                            expiresAt: new Date('2025-12-31T23:59:00.000Z'),
                        },
                    })
                ),
        })
        const exit = await run(resolver)
        expect(Exit.isSuccess(exit) && exit.value).toBeNull()
    })

    it('fails with SessionLookupFailed on a malformed answer', async () => {
        const { resolver } = resolverFor({
            introspect: () => Effect.succeed({ session: 'nope' }),
        })
        const exit = await run(resolver)
        expect(failureOf(exit)).toBeInstanceOf(SessionLookupFailed)
    })

    it('fails with SessionLookupFailed when identity is unreachable', async () => {
        const { resolver } = resolverFor({
            introspect: () => Effect.fail(new Error('connect ECONNREFUSED')),
        })
        const exit = await run(resolver)
        expect(failureOf(exit)).toBeInstanceOf(SessionLookupFailed)
    })

    it('fails closed without calling identity when the platform secret is missing', async () => {
        const { resolver, introspect } = resolverFor({ secret: null })
        const exit = await run(resolver)
        expect(failureOf(exit)).toBeInstanceOf(SessionLookupFailed)
        expect(introspect).not.toHaveBeenCalled()
    })

    it('reads the signing secret from the injected source before calling identity', async () => {
        const get = vi.fn(() => Effect.succeed('platform-secret'))
        const introspect = vi.fn(() => Effect.succeed(answer()))
        const resolver = new SessionResolver.remote({
            origin: 'http://svc-identity:3102',
            secret: { get },
            source: 'svc-bff',
            now: () => NOW,
            client: { introspect },
        })
        const exit = await run(resolver)
        expect(Exit.isSuccess(exit)).toBe(true)
        expect(get).toHaveBeenCalledTimes(1)
        expect(introspect).toHaveBeenCalledTimes(1)
    })

    it('forwards exactly cookie, authorization and x-api-key', async () => {
        const { resolver, introspect } = resolverFor({
            introspect: () => Effect.succeed(answer()),
        })
        await run(resolver)

        expect(introspect).toHaveBeenCalledTimes(1)
        const input = introspect.mock.calls[0]?.[0]
        expect(input).toEqual({
            cookie: 'better-auth.session_token=abc',
            authorization: 'Bearer token-123',
            apiKey: 'dk_key_123',
        })
        expect(Object.keys(input ?? {}).sort()).toEqual([
            'apiKey',
            'authorization',
            'cookie',
        ])
    })

    it('never puts the token or the secret in the failure message', async () => {
        const resolver = new SessionResolver.remote({
            origin: 'http://svc-identity:3102',
            secret: secret('super-secret-value'),
            source: 'svc-bff',
            now: () => NOW,
            client: {
                introspect: () =>
                    Effect.fail(new Error('identity unreachable')),
            },
        })
        const failure = failureOf(await run(resolver))
        const message = JSON.stringify({
            public: failure?.message,
            cause:
                failure?.cause instanceof Error
                    ? failure.cause.message
                    : String(failure?.cause),
        })
        expect(message).not.toContain('super-secret-value')
        expect(message).not.toContain('better-auth.session_token')
        expect(message).not.toContain('dk_key_123')
    })
})

describe('SessionResolver.remote local session tokens', () => {
    const tokenHeaders = (token: string) =>
        new Headers({ [SESSION_TOKEN_HEADER]: token })

    it('verifies a valid explicit header token locally without calling introspect', async () => {
        const token = tokenFor({
            role: 'superAdmin',
            apiKey: {
                role: 'viewer',
                scope: { type: 'project', projectId: 'p-1' },
                permissions: ['project:read', 'not:a:permission'],
            },
        })
        const { resolver, introspect } = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        const exit = await run(resolver, tokenHeaders(token))
        expect(Exit.isSuccess(exit)).toBe(true)
        const value = Exit.isSuccess(exit) ? exit.value : null
        const expectedExpiry = new Date(
            (Math.floor(NOW.getTime() / 1000) + 3_600) * 1_000
        )

        expect(value?.session.id).toBe('s-1')
        expect(value?.session.userId).toBe('u-1')
        expect(value?.session.expiresAt).toEqual(expectedExpiry)
        expect(value?.user.id).toBe('u-1')
        expect(value?.user.role).toBe('viewer')
        expect(value?.user.mfa).toEqual({ totp: true, passkey: false })
        expect(value?.user.credential).toEqual({
            role: 'viewer',
            scope: { type: 'project', projectId: 'p-1' },
            permissions: ['project:read'],
        })
        expect(introspect).not.toHaveBeenCalled()
    })

    it('maps session-token org and API-key organization onto activeOrganizationId', async () => {
        const rootToken = tokenFor({ org: 'org-token-root' })
        const rootResolver = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        const rootExit = await run(
            rootResolver.resolver,
            tokenHeaders(rootToken)
        )
        expect(
            Exit.isSuccess(rootExit) &&
                rootExit.value?.session.activeOrganizationId
        ).toBe('org-token-root')

        const keyToken = tokenFor({
            org: null,
            apiKey: {
                role: 'viewer',
                scope: { type: 'platform' },
                permissions: ['project:read'],
                organizationId: 'org-token-key',
            },
        })
        const keyResolver = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        const keyExit = await run(keyResolver.resolver, tokenHeaders(keyToken))
        expect(
            Exit.isSuccess(keyExit) &&
                keyExit.value?.session.activeOrganizationId
        ).toBe('org-token-key')

        const legacyResolver = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        const legacyExit = await run(
            legacyResolver.resolver,
            tokenHeaders(tokenFor())
        )
        expect(
            Exit.isSuccess(legacyExit) &&
                legacyExit.value?.session.activeOrganizationId
        ).toBeNull()
        expect(rootResolver.introspect).not.toHaveBeenCalled()
        expect(keyResolver.introspect).not.toHaveBeenCalled()
    })

    it('verifies a valid explicit cookie token locally without calling introspect', async () => {
        const token = tokenFor()
        const { resolver, introspect } = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        const exit = await run(
            resolver,
            new Headers({
                cookie: `theme=dark; ${SESSION_TOKEN_COOKIE}=${encodeURIComponent(token)}; other=1`,
            })
        )
        expect(Exit.isSuccess(exit)).toBe(true)
        const value = Exit.isSuccess(exit) ? exit.value : null
        expect(value?.session.id).toBe('s-1')
        expect(value?.user.role).toBe('viewer')
        expect(value?.user.mfa).toEqual({ totp: true, passkey: false })
        expect(introspect).not.toHaveBeenCalled()
    })

    it('returns null for an expired explicit token without calling introspect', async () => {
        const token = signSessionToken(tokenInput(), currentSigner, {
            now: new Date(NOW.getTime() - 61_000),
            ttlSeconds: 60,
        })
        const { resolver, introspect } = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        const exit = await run(resolver, tokenHeaders(token))
        expect(Exit.isSuccess(exit) && exit.value).toBeNull()
        expect(introspect).not.toHaveBeenCalled()
    })

    it('returns null for a tampered payload or signature without calling introspect', async () => {
        const token = tokenFor()
        const [header = '', payload = '', signature = ''] = token.split('.')
        const claims = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as { sub: string }
        claims.sub = 'u-2'
        const tamperedPayload = `${header}.${Buffer.from(
            JSON.stringify(claims)
        ).toString('base64url')}.${signature}`
        const signatureBytes = Buffer.from(signature, 'base64url')
        signatureBytes[0] = signatureBytes.readUInt8(0) ^ 0xff
        const tamperedSignature = `${header}.${payload}.${signatureBytes.toString('base64url')}`

        const { resolver, introspect } = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        for (const badToken of [tamperedPayload, tamperedSignature]) {
            const exit = await run(resolver, tokenHeaders(badToken))
            expect(Exit.isSuccess(exit) && exit.value).toBeNull()
        }
        expect(introspect).not.toHaveBeenCalled()
    })

    it('returns null for an unknown kid or unrelated key without calling introspect', async () => {
        const unknownKid = tokenFor({}, sessionTokenKeyPair('33'.repeat(32), 3))
        const unrelated = tokenFor({}, sessionTokenKeyPair('44'.repeat(32), 1))
        const { resolver, introspect } = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        for (const badToken of [unknownKid, unrelated]) {
            const exit = await run(resolver, tokenHeaders(badToken))
            expect(Exit.isSuccess(exit) && exit.value).toBeNull()
        }
        expect(introspect).not.toHaveBeenCalled()
    })

    it('returns null for a token with the wrong audience without calling introspect', async () => {
        const token = signSessionToken(tokenInput(), currentSigner, {
            now: NOW,
            ttlSeconds: 60,
            audience: 'other-service',
        })
        const { resolver, introspect } = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        const exit = await run(resolver, tokenHeaders(token))
        expect(Exit.isSuccess(exit) && exit.value).toBeNull()
        expect(introspect).not.toHaveBeenCalled()
    })

    it('rejects a token from a revoked epoch and accepts the matching epoch', async () => {
        const token = tokenFor({ epoch: 5 })
        const stale = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(6),
        })
        const staleExit = await run(stale.resolver, tokenHeaders(token))
        expect(Exit.isSuccess(staleExit) && staleExit.value).toBeNull()
        expect(stale.introspect).not.toHaveBeenCalled()

        const current = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })
        const currentExit = await run(current.resolver, tokenHeaders(token))
        expect(
            Exit.isSuccess(currentExit) && currentExit.value?.session.id
        ).toBe('s-1')
        expect(current.introspect).not.toHaveBeenCalled()

        const unavailable = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(null),
        })
        const unavailableExit = await run(
            unavailable.resolver,
            tokenHeaders(token)
        )
        expect(
            Exit.isSuccess(unavailableExit) && unavailableExit.value
        ).toBeNull()
        expect(unavailable.introspect).not.toHaveBeenCalled()
    })

    it('verifies rotated previous-generation tokens and rejects an unknown generation', async () => {
        const previousToken = tokenFor({ sid: 's-prev' }, previousSigner)
        const currentToken = tokenFor({ sid: 's-cur' }, currentSigner)
        const unknownToken = tokenFor(
            { sid: 's-unknown' },
            sessionTokenKeyPair('33'.repeat(32), 3)
        )
        const { resolver, introspect } = resolverFor({
            sessionKeyRing: ringReader,
            epoch: () => Effect.succeed(5),
        })

        const previousExit = await run(resolver, tokenHeaders(previousToken))
        expect(
            Exit.isSuccess(previousExit) && previousExit.value?.session.id
        ).toBe('s-prev')
        const currentExit = await run(resolver, tokenHeaders(currentToken))
        expect(
            Exit.isSuccess(currentExit) && currentExit.value?.session.id
        ).toBe('s-cur')
        const unknownExit = await run(resolver, tokenHeaders(unknownToken))
        expect(Exit.isSuccess(unknownExit) && unknownExit.value).toBeNull()
        expect(introspect).not.toHaveBeenCalled()
    })

    it('fails closed for an explicit token when sessionKeyRing is missing or null', async () => {
        const token = tokenFor()
        const missing = resolverFor({ epoch: () => Effect.succeed(5) })
        const missingExit = await run(missing.resolver, tokenHeaders(token))
        expect(Exit.isSuccess(missingExit) && missingExit.value).toBeNull()
        expect(missing.introspect).not.toHaveBeenCalled()

        const nullRing = resolverFor({
            sessionKeyRing: () => Effect.succeed(null),
            epoch: () => Effect.succeed(5),
        })
        const nullExit = await run(nullRing.resolver, tokenHeaders(token))
        expect(Exit.isSuccess(nullExit) && nullExit.value).toBeNull()
        expect(nullRing.introspect).not.toHaveBeenCalled()
    })

    it('caches an answer with an access token and verifies it locally until the epoch changes', async () => {
        const token = signSessionToken(
            tokenInput({ epoch: 5 }),
            currentSigner,
            {
                now: NOW,
                ttlSeconds: 60,
            }
        )
        let currentNow = NOW
        let currentEpoch = 5
        const introspect = vi.fn(() =>
            Effect.succeed({
                ...answer(),
                epoch: 5,
                accessToken: {
                    token,
                    expiresAt: new Date(NOW.getTime() + 60_000),
                },
            })
        )
        const resolver = new SessionResolver.remote({
            origin: 'http://svc-identity:3102',
            secret: secret('platform-secret'),
            source: 'svc-bff',
            now: () => currentNow,
            epoch: () => Effect.succeed(currentEpoch),
            sessionKeyRing: ringReader,
            client: { introspect },
        })

        const first = await run(resolver)
        expect(Exit.isSuccess(first) && first.value?.session.id).toBe('s-1')
        expect(introspect).toHaveBeenCalledTimes(1)

        currentNow = new Date(NOW.getTime() + 1_000)
        const second = await run(resolver)
        expect(Exit.isSuccess(second) && second.value?.session.id).toBe('s-1')
        expect(Exit.isSuccess(second) && second.value?.user.role).toBe('viewer')
        expect(introspect).toHaveBeenCalledTimes(1)

        currentNow = new Date(NOW.getTime() + 5_001)
        currentEpoch = 6
        const third = await run(resolver)
        expect(Exit.isSuccess(third) && third.value).toBeNull()
        expect(introspect).toHaveBeenCalledTimes(1)
    })

    it('caches an answer without an access token until its epoch changes', async () => {
        let currentNow = NOW
        let currentEpoch = 5
        let introspectCalls = 0
        const introspect = vi.fn(() => {
            introspectCalls += 1
            if (introspectCalls === 1) {
                return Effect.succeed({ ...answer(), epoch: 5 })
            }
            return Effect.succeed({
                ...answer({
                    session: {
                        id: 's-2',
                        userId: 'u-1',
                        expiresAt: EXPIRES,
                    },
                    user: {
                        id: 'u-1',
                        role: 'admin',
                        twoFactorEnabled: true,
                        banned: false,
                        impersonatedBy: null,
                    },
                }),
                epoch: 6,
            })
        })
        const resolver = new SessionResolver.remote({
            origin: 'http://svc-identity:3102',
            secret: secret('platform-secret'),
            source: 'svc-bff',
            now: () => currentNow,
            epoch: () => Effect.succeed(currentEpoch),
            sessionKeyRing: ringReader,
            client: { introspect },
        })

        const first = await run(resolver)
        expect(Exit.isSuccess(first) && first.value?.session.id).toBe('s-1')
        expect(introspect).toHaveBeenCalledTimes(1)

        currentNow = new Date(NOW.getTime() + 1_000)
        const second = await run(resolver)
        expect(Exit.isSuccess(second) && second.value?.session.id).toBe('s-1')
        expect(introspect).toHaveBeenCalledTimes(1)

        currentNow = new Date(NOW.getTime() + 5_001)
        currentEpoch = 6
        const third = await run(resolver)
        expect(Exit.isSuccess(third) && third.value?.session.id).toBe('s-2')
        expect(introspect).toHaveBeenCalledTimes(2)
    })
})
