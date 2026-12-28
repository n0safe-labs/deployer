import { oc } from '@orpc/contract'
import { call } from '@orpc/server'
import { Context, Effect, Logger, References } from 'effect'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import z from 'zod/v4'

import { CurrentActor } from '@n0safe-labs/effect-core'

import {
    claimKeyPairFromSecret,
    signActorClaim,
    signServiceToken,
} from '@deployer/auth/server/actor-claim'
import { CLAIM_HEADER } from '@deployer/auth/server/claim-header'
import { procedure, type RequiredBy } from '@deployer/nest-effect'

import { PurposeSecrets } from '../../../node-state/purpose-secrets'
import {
    currentOrganizationId,
    runWithTenant,
} from '../../../tenant/tenant-context'
import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
    SYSTEM_ACTOR_TTL_SECONDS,
    type SystemActorClaimRejectionReason,
} from '../../system-actor'

import { AuthUtils, AuthUtilsEmpty } from '../auth-utils/auth-utils'
import { logOrpcErrors } from '../interceptors/interceptors'
import {
    publicAccess,
    requireAuth,
    requirePlatformRole,
    requireSystemActor,
} from './middlewares'
import {
    SessionResolver,
    type SessionResolverShape,
} from '../session-resolver/session-resolver'
import { assertAuthenticated, type ORPCAuthContext } from '../types/types'

import type {
    PurposeKeyRing,
    PurposeName,
} from '../../../node-state/purpose-keys'
import type { UserSession } from '../auth-utils/auth-utils'

/**
 * The auth middlewares are Effects whose dependencies are services, so every case supplies them with a Context (what a Layer
 * builds) and calls the real procedure: the same path a request takes, with nothing mocked but the credential sources.
 */
const contract = oc.input(z.object({}))

const sessionOf = (id: string, role = 'user'): UserSession =>
    ({
        session: { id: `session-${id}` },
        user: { id, role },
    }) as unknown as UserSession

const sessions = (found: UserSession | null): SessionResolverShape => ({
    resolve: () => Effect.succeed(found),
})
/** The claim purpose ring: the current value first, then the earlier generations still accepted. */
const claimRing = (current: string, ...earlier: string[]): PurposeKeyRing => ({
    generation: 1,
    current,
    previous: earlier.map((key, index) => ({
        generation: index + 1,
        key,
    })),
})

/**
 * Fake PurposeSecrets: only the claim purpose is configured; every other purpose answers with a junk key so a
 * middleware that consults the wrong purpose cannot verify a claim, and `consulted` records the asked purposes.
 */
const purposeSecrets = (options: {
    platform?: string | null
    earlier?: string[]
    consulted?: PurposeName[]
}): Context.Service.Shape<typeof PurposeSecrets> => {
    const current = options.platform ?? null
    const ring =
        current === null ? null : claimRing(current, ...(options.earlier ?? []))
    const consult = (purpose: PurposeName) => options.consulted?.push(purpose)
    return {
        get: (purpose) => {
            consult(purpose)
            return Effect.succeed(
                purpose === 'claim' ? current : 'other-purpose-key'
            )
        },
        accepted: (purpose) => {
            consult(purpose)
            return Effect.succeed(
                purpose !== 'claim'
                    ? ['other-purpose-key']
                    : ring === null
                      ? []
                      : [
                            ring.current,
                            ...ring.previous.map((entry) => entry.key),
                        ]
            )
        },
        ring: (purpose) => {
            consult(purpose)
            return Effect.succeed(
                purpose === 'claim' ? ring : claimRing('other-purpose-key')
            )
        },
    }
}

type Services = SessionResolver | PurposeSecrets

function captureLogs() {
    const entries: { level: string; message: string }[] = []
    const logger = Logger.make(({ message, logLevel }) => {
        entries.push({
            level: String(logLevel),
            message: Array.isArray(message)
                ? message.map((part) => String(part)).join(' ')
                : String(message),
        })
    })
    const attach = <S>(context: Context.Context<S>) =>
        context.pipe(
            Context.add(Logger.CurrentLoggers, new Set([logger])),
            Context.add(References.MinimumLogLevel, 'Debug')
        )
    return {
        entries,
        attach,
        warnings: () => entries.filter((entry) => entry.level === 'Warn'),
        debugs: () => entries.filter((entry) => entry.level === 'Debug'),
    }
}

const parsedLog = (entry: { message: string } | undefined): unknown =>
    JSON.parse(entry?.message ?? '{}')

/** A request as the host builds it: a real `Request`, and `auth` anonymous until a middleware resolves the session. */
const request = (
    headers: Record<string, string> = {},
    init: { method?: string; url?: string } = {}
) => ({
    request: new Request(init.url ?? 'http://service.test/rpc', {
        method: init.method ?? 'GET',
        headers,
    }),
    auth: new AuthUtilsEmpty(),
})

const world = (options: {
    session?: UserSession | null
    platform?: string | null
    /** Earlier generations of the claim purpose key that are still accepted. */
    earlier?: string[]
    consulted?: PurposeName[]
}): Context.Context<Services> =>
    Context.make(SessionResolver, sessions(options.session ?? null)).pipe(
        Context.add(
            PurposeSecrets,
            purposeSecrets({
                platform: options.platform,
                earlier: options.earlier,
                consulted: options.consulted,
            })
        )
    )

describe('requireAuth', () => {
    const whoAmI = () =>
        procedure(contract)
            .use(requireAuth())
            .effect(function* ({ context }) {
                const actor = yield* CurrentActor
                return { actor: actor.id, via: context.auth.user.id }
            })

    it('resolves the session through SessionResolver and provides the actor it validated', async () => {
        const context = {
            ...request(),
            'effect/context': world({ session: sessionOf('u1', 'admin') }),
        }
        await expect(call(whoAmI(), {}, { context })).resolves.toEqual({
            actor: 'u1',
            via: 'u1',
        })
    })

    it('uses a session the request already carries, without asking again', async () => {
        const asked: string[] = []
        const resolver: SessionResolverShape = {
            resolve: () => {
                asked.push('resolve')
                return Effect.succeed(null)
            },
        }
        const context = {
            ...request(),
            auth: assertAuthenticated(new AuthUtils(sessionOf('u2'))),
            'effect/context': Context.make(SessionResolver, resolver),
        }
        await expect(call(whoAmI(), {}, { context })).resolves.toEqual({
            actor: 'u2',
            via: 'u2',
        })
        expect(asked).toEqual([])
    })

    it('fails with a typed 401 before the handler when there is no session', async () => {
        let ran = false
        const guarded = procedure(contract)
            .use(requireAuth())
            .effect(function* () {
                ran = true
                yield* Effect.void
                return 1
            })
        const context = {
            ...request(),
            'effect/context': world({ session: null }),
        }
        await expect(call(guarded, {}, { context })).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
        })
        expect(ran).toBe(false)
    })

    it('treats a failed session lookup as no session, not as a 500, logging one structured WARN', async () => {
        const failing: SessionResolverShape = {
            resolve: () =>
                Effect.fail({
                    _tag: 'SessionLookupFailed',
                    cause: 'db down',
                } as never),
        }
        const logs = captureLogs()
        const context = {
            ...request({
                cookie: 'deployer.session_token=secret-cookie-token',
                'x-request-id': 'req-lookup',
                'x-correlation-id': 'cid-lookup',
            }),
            'effect/context': logs.attach(
                Context.make(SessionResolver, failing)
            ),
        }
        await expect(call(whoAmI(), {}, { context })).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
            message: 'Authentication required',
        })
        expect(logs.warnings()).toHaveLength(1)
        expect(parsedLog(logs.warnings()[0])).toEqual({
            event: 'auth.refused',
            service:
                process.env.SERVICE_NAME ||
                process.env.OTEL_SERVICE_NAME ||
                'unknown',
            audience: null,
            reason: 'session-lookup-failed',
            source: null,
            claimedAudience: null,
            expiresAt: null,
            method: 'GET',
            path: '/rpc',
            requestId: 'req-lookup',
            correlationId: 'cid-lookup',
            caller: 'cookie',
            errorMessage: 'db down',
        })
        expect(JSON.stringify(logs.entries)).not.toContain(
            'secret-cookie-token'
        )
    })

    it('does not let the interceptor log a second WARN after a failed session lookup', async () => {
        const failing: SessionResolverShape = {
            resolve: () =>
                Effect.fail({
                    _tag: 'SessionLookupFailed',
                    cause: 'db down',
                } as never),
        }
        const logs = captureLogs()
        const context = {
            ...request({ 'x-request-id': 'req-lookup-interceptor' }),
            'effect/context': logs.attach(
                Context.make(SessionResolver, failing)
            ),
        }
        let failure: unknown
        try {
            await call(whoAmI(), {}, { context })
        } catch (error) {
            failure = error
        }
        expect(failure).toMatchObject({ code: 'UNAUTHORIZED' })
        expect(logs.warnings()).toHaveLength(1)

        const interceptorLogger = {
            warn: vi.fn(),
            error: vi.fn(),
            debug: vi.fn(),
        }
        const run = logOrpcErrors(interceptorLogger as never)({
            next: () => Promise.reject(failure),
            request: {
                method: 'GET',
                url: 'http://service.test/rpc',
                headers: { 'x-request-id': 'req-lookup-interceptor' },
            },
            path: ['whoAmI'],
            context,
        } as never)
        await expect(run).rejects.toBe(failure)
        expect(interceptorLogger.warn).not.toHaveBeenCalled()
    })

    it('logs a single structured DEBUG diagnostic for an expected anonymous caller', async () => {
        const logs = captureLogs()
        const context = {
            ...request(
                { 'x-request-id': 'req-anon', 'x-correlation-id': 'cid-anon' },
                { method: 'POST', url: 'http://service.test/things/create' }
            ),
            'effect/context': logs.attach(world({ session: null })),
        }
        await expect(call(whoAmI(), {}, { context })).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
            message: 'Authentication required',
        })
        expect(logs.warnings()).toHaveLength(0)
        expect(logs.debugs()).toHaveLength(1)
        expect(parsedLog(logs.debugs()[0])).toMatchObject({
            event: 'auth.refused',
            reason: 'anonymous',
            source: null,
            claimedAudience: null,
            expiresAt: null,
            method: 'POST',
            path: '/things/create',
            requestId: 'req-anon',
            correlationId: 'cid-anon',
            caller: 'anonymous',
        })
    })

    it('names an invalid API key without logging the key', async () => {
        const logs = captureLogs()
        const context = {
            ...request({ 'x-api-key': 'dk_live_secret_key_value' }),
            'effect/context': logs.attach(world({ session: null })),
        }
        await expect(call(whoAmI(), {}, { context })).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
        })
        expect(logs.warnings()).toHaveLength(0)
        expect(logs.debugs()).toHaveLength(1)
        expect(parsedLog(logs.debugs()[0])).toMatchObject({
            reason: 'invalid-api-key',
            caller: 'api-key',
        })
        expect(JSON.stringify(logs.entries)).not.toContain(
            'dk_live_secret_key_value'
        )
    })
})

describe('publicAccess', () => {
    const open = () =>
        procedure(contract)
            .use(publicAccess())
            .effect(function* ({ context }) {
                yield* Effect.void
                return context.auth.isLoggedIn
            })

    it('lets an anonymous caller through with the empty auth face', async () => {
        const context = {
            ...request(),
            'effect/context': world({ session: null }),
        }
        await expect(call(open(), {}, { context })).resolves.toBe(false)
    })

    it('still knows the caller when there is a session', async () => {
        const context = {
            ...request(),
            'effect/context': world({ session: sessionOf('u3') }),
        }
        await expect(call(open(), {}, { context })).resolves.toBe(true)
    })
})

describe('requirePlatformRole', () => {
    const admin = () =>
        procedure(contract)
            .use(requireAuth())
            .use(requirePlatformRole(['admin', 'superAdmin']))
            .effect(function* () {
                yield* Effect.void
                return 'ok' as const
            })

    it('allows a holder of an allowed role and refuses everyone else with 403', async () => {
        const as = (role: string) => ({
            ...request(),
            'effect/context': world({ session: sessionOf('u', role) }),
        })
        await expect(call(admin(), {}, { context: as('admin') })).resolves.toBe(
            'ok'
        )
        await expect(
            call(admin(), {}, { context: as('viewer') })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining('admin, superAdmin'),
        })
    })
})

describe('requireSystemActor', () => {
    const hook = () =>
        procedure(contract)
            .use(requireSystemActor('runtime'))
            .effect(function* ({ context }) {
                const actor = yield* CurrentActor
                return { actor: actor.kind, source: context.systemActor.source }
            })
    const as = (
        headers: Record<string, string>,
        platform: string | null = 'platform-secret-platform',
        earlier: string[] = [],
        consulted?: PurposeName[]
    ) => ({
        ...request(headers),
        'effect/context': world({ platform, earlier, consulted }),
    })
    const asWithLogs = (
        headers: Record<string, string>,
        logs: ReturnType<typeof captureLogs>,
        options: { platform?: string | null } = {}
    ) => ({
        ...request(headers),
        'effect/context': logs.attach(
            world({
                platform:
                    options.platform === undefined
                        ? 'platform-secret-platform'
                        : options.platform,
            })
        ),
    })

    it('provides the system actor a verified claim stands for', async () => {
        const token = signSystemActorClaim(
            { source: 'github-push', aud: 'runtime' },
            'platform-secret-platform'
        )
        await expect(
            call(hook(), {}, { context: as({ [SYSTEM_ACTOR_HEADER]: token }) })
        ).resolves.toEqual({ actor: 'system', source: 'github-push' })
    })

    it('verifies only with the claim purpose accepted keys', async () => {
        const consulted: PurposeName[] = []
        const token = signSystemActorClaim(
            { source: 'github-push', aud: 'runtime' },
            'platform-secret-platform'
        )
        await expect(
            call(
                hook(),
                {},
                {
                    context: as(
                        { [SYSTEM_ACTOR_HEADER]: token },
                        'platform-secret-platform',
                        [],
                        consulted
                    ),
                }
            )
        ).resolves.toEqual({ actor: 'system', source: 'github-push' })
        expect(consulted).toEqual(['claim'])
    })

    it('still accepts a claim signed under the generation before a rotation, and refuses one from a retired generation', async () => {
        const beforeRotation = signSystemActorClaim(
            { source: 'github-push', aud: 'runtime' },
            'older-platform-secret'
        )
        await expect(
            call(
                hook(),
                {},
                {
                    context: as(
                        { [SYSTEM_ACTOR_HEADER]: beforeRotation },
                        'platform-secret-platform',
                        ['older-platform-secret']
                    ),
                }
            )
        ).resolves.toEqual({ actor: 'system', source: 'github-push' })
        await expect(
            call(
                hook(),
                {},
                { context: as({ [SYSTEM_ACTOR_HEADER]: beforeRotation }) }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it('answers 401 for a missing, forged or wrongly addressed claim, and 403 without a platform secret', async () => {
        const good = signSystemActorClaim(
            { source: 's', aud: 'runtime' },
            'platform-secret-platform'
        )
        const wrongAudience = signSystemActorClaim(
            { source: 's', aud: 'fleet' },
            'platform-secret-platform'
        )
        const attempts: Record<string, string>[] = [
            {},
            { [SYSTEM_ACTOR_HEADER]: `${good}x` },
            { [SYSTEM_ACTOR_HEADER]: wrongAudience },
        ]
        for (const headers of attempts) {
            await expect(
                call(hook(), {}, { context: as(headers) })
            ).rejects.toMatchObject({
                code: 'UNAUTHORIZED',
            })
        }
        await expect(
            call(
                hook(),
                {},
                { context: as({ [SYSTEM_ACTOR_HEADER]: good }, null) }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    describe('structured refusal diagnostics', () => {
        const secret = 'platform-secret-platform'
        const now = new Date()
        const goodToken = signSystemActorClaim(
            { source: 'github-push', aud: 'runtime' },
            secret,
            now
        )
        const goodExpiry =
            Math.floor(now.getTime() / 1000) + SYSTEM_ACTOR_TTL_SECONDS
        const badSecretToken = signSystemActorClaim(
            { source: 'github-push', aud: 'runtime' },
            'another-secret-another-secret',
            now
        )
        const wrongAudienceToken = signSystemActorClaim(
            { source: 'github-push', aud: 'fleet' },
            secret,
            now
        )
        const expiredAt = new Date(
            Date.now() - (SYSTEM_ACTOR_TTL_SECONDS + 120) * 1000
        )
        const expiredToken = signSystemActorClaim(
            { source: 'github-push', aud: 'runtime' },
            secret,
            expiredAt
        )
        const expiredExpiry =
            Math.floor(expiredAt.getTime() / 1000) + SYSTEM_ACTOR_TTL_SECONDS
        const requestLogFields = {
            method: 'GET',
            path: '/rpc',
            requestId: 'req-sys',
            correlationId: 'cid-sys',
        }
        const cases: {
            reason: SystemActorClaimRejectionReason
            headers: Record<string, string>
            token?: string
            platform?: string | null
            code: 'UNAUTHORIZED' | 'FORBIDDEN'
            message: string
            source: string | null
            claimedAudience: string | null
            expiresAt: number | null
            caller: 'anonymous' | 'system-actor'
        }[] = [
            {
                reason: 'missing-token',
                headers: {},
                code: 'UNAUTHORIZED',
                message: 'System actor claim required',
                source: null,
                claimedAudience: null,
                expiresAt: null,
                caller: 'anonymous',
            },
            {
                reason: 'no-secret',
                headers: { [SYSTEM_ACTOR_HEADER]: goodToken },
                token: goodToken,
                platform: null,
                code: 'FORBIDDEN',
                message: 'Platform secret is not configured',
                source: 'github-push',
                claimedAudience: 'runtime',
                expiresAt: goodExpiry,
                caller: 'system-actor',
            },
            {
                reason: 'bad-signature',
                headers: { [SYSTEM_ACTOR_HEADER]: badSecretToken },
                token: badSecretToken,
                code: 'UNAUTHORIZED',
                message: 'Invalid or expired system actor claim',
                source: 'github-push',
                claimedAudience: 'runtime',
                expiresAt: goodExpiry,
                caller: 'system-actor',
            },
            {
                reason: 'wrong-audience',
                headers: { [SYSTEM_ACTOR_HEADER]: wrongAudienceToken },
                token: wrongAudienceToken,
                code: 'UNAUTHORIZED',
                message: 'Invalid or expired system actor claim',
                source: 'github-push',
                claimedAudience: 'fleet',
                expiresAt: goodExpiry,
                caller: 'system-actor',
            },
            {
                reason: 'expired',
                headers: { [SYSTEM_ACTOR_HEADER]: expiredToken },
                token: expiredToken,
                code: 'UNAUTHORIZED',
                message: 'Invalid or expired system actor claim',
                source: 'github-push',
                claimedAudience: 'runtime',
                expiresAt: expiredExpiry,
                caller: 'system-actor',
            },
            {
                reason: 'malformed',
                headers: { [SYSTEM_ACTOR_HEADER]: 'not-a-token' },
                token: 'not-a-token',
                code: 'UNAUTHORIZED',
                message: 'Invalid or expired system actor claim',
                source: null,
                claimedAudience: null,
                expiresAt: null,
                caller: 'system-actor',
            },
        ]

        for (const testCase of cases) {
            it(`logs one structured WARN for ${testCase.reason} and keeps the refusal generic`, async () => {
                const logs = captureLogs()
                const headers = {
                    ...testCase.headers,
                    'x-request-id': 'req-sys',
                    'x-correlation-id': 'cid-sys',
                }
                const context = asWithLogs(headers, logs, {
                    ...(testCase.platform === undefined
                        ? {}
                        : { platform: testCase.platform }),
                })
                await expect(
                    call(hook(), {}, { context })
                ).rejects.toMatchObject({
                    code: testCase.code,
                    message: testCase.message,
                })
                expect(logs.warnings()).toHaveLength(1)
                expect(parsedLog(logs.warnings()[0])).toEqual({
                    event: 'auth.refused',
                    service:
                        process.env.SERVICE_NAME ||
                        process.env.OTEL_SERVICE_NAME ||
                        'unknown',
                    audience: 'runtime',
                    reason: testCase.reason,
                    source: testCase.source,
                    claimedAudience: testCase.claimedAudience,
                    expiresAt: testCase.expiresAt,
                    ...requestLogFields,
                    caller: testCase.caller,
                    errorMessage: null,
                })
                const raw = JSON.stringify(logs.entries)
                if (testCase.token !== undefined) {
                    expect(raw).not.toContain(testCase.token)
                }
                expect(raw).not.toContain(secret)
            })
        }

        it('does not let the interceptor log a second WARN for a system actor refusal', async () => {
            const logs = captureLogs()
            const context = asWithLogs(
                { [SYSTEM_ACTOR_HEADER]: 'not-a-token' },
                logs
            )
            let failure: unknown
            try {
                await call(hook(), {}, { context })
            } catch (error) {
                failure = error
            }
            expect(failure).toMatchObject({ code: 'UNAUTHORIZED' })
            expect(logs.warnings()).toHaveLength(1)

            const interceptorLogger = {
                warn: vi.fn(),
                error: vi.fn(),
                debug: vi.fn(),
            }
            const run = logOrpcErrors(interceptorLogger as never)({
                next: () => Promise.reject(failure),
                request: { method: 'GET', url: 'http://service.test/rpc' },
                path: ['hook'],
                context,
            } as never)
            await expect(run).rejects.toBe(failure)
            expect(interceptorLogger.warn).not.toHaveBeenCalled()
        })
    })
})

describe('actor claims and session organization', () => {
    const SECRET = 'middleware-actor-claim-secret-0123456789abcdef'
    const key = claimKeyPairFromSecret(SECRET)

    const configureVerification = (): void => {
        vi.stubEnv('ACTOR_CLAIM_SECRET', SECRET)
        vi.stubEnv('SERVICE_NAME', 'svc-project')
    }

    const claimToken = (
        overrides: Partial<Parameters<typeof signActorClaim>[0]> = {},
        audience = 'project',
        now?: Date
    ) =>
        signActorClaim(
            {
                id: 'u-claim',
                role: 'admin',
                sessionId: 's-claim',
                credential: 'session' as const,
                aal: 1 as const,
                mfa: { totp: false, passkey: false },
                ...overrides,
            },
            audience,
            key,
            now
        )

    const spyResolver = (found: UserSession | null = null) => {
        const resolve = vi.fn<SessionResolverShape['resolve']>(() =>
            Effect.succeed(found)
        )
        return {
            resolve,
            shape: { resolve } satisfies SessionResolverShape,
        }
    }

    const contextOf = (options: {
        headers?: Record<string, string>
        resolver?: SessionResolverShape
        existingAuth?: ORPCAuthContext
    }) => ({
        ...request(options.headers ?? {}),
        ...(options.existingAuth === undefined
            ? {}
            : { auth: options.existingAuth }),
        'effect/context': Context.make(
            SessionResolver,
            options.resolver ?? spyResolver().shape
        ),
    })

    const sessionWithOrg = (
        id: string,
        organizationId: string | null
    ): UserSession => ({
        ...sessionOf(id),
        session: {
            ...sessionOf(id).session,
            activeOrganizationId: organizationId,
        },
    })

    const inspectAuth = () =>
        procedure(contract)
            .use(requireAuth())
            .effect(function* ({ context }) {
                const actor = yield* CurrentActor
                const session = context.auth.session as unknown as {
                    readonly id?: string
                    readonly activeOrganizationId?: string | null
                } | null
                return {
                    actorId: actor.id,
                    sessionId: session?.id ?? null,
                    sessionOrg: session?.activeOrganizationId ?? null,
                    role: context.auth.user?.role ?? null,
                    tenant: currentOrganizationId(),
                }
            })

    const openInspect = () =>
        procedure(contract)
            .use(publicAccess())
            .effect(function* ({ context }) {
                yield* Effect.void
                return {
                    loggedIn: context.auth.isLoggedIn,
                    tenant: currentOrganizationId(),
                }
            })

    afterEach(() => {
        vi.unstubAllEnvs()
    })

    it('authenticates a valid actor claim and sets its org as tenant without SessionResolver', async () => {
        configureVerification()
        const token = claimToken({
            id: 'u-claim',
            role: 'admin',
            sessionId: 's-claim',
            organizationId: 'org-claim',
        })
        const spy = spyResolver(sessionOf('u-resolver'))
        const context = contextOf({
            headers: { [CLAIM_HEADER]: token },
            resolver: spy.shape,
        })

        const result = await runWithTenant('org-requested', () =>
            call(inspectAuth(), {}, { context })
        )

        expect(result).toEqual({
            actorId: 'u-claim',
            sessionId: 's-claim',
            sessionOrg: 'org-claim',
            role: 'admin',
            tenant: 'org-claim',
        })
        expect(spy.resolve).not.toHaveBeenCalled()
    })

    it('carries the API-key ceiling from a valid actor claim', async () => {
        configureVerification()
        const token = claimToken({
            id: 'u-claim',
            role: 'superAdmin',
            credential: 'api_token',
            credentialCeiling: {
                role: 'viewer',
                scope: { type: 'project', projectId: 'p-1' },
                permissions: ['project:read'],
            },
        })
        const spy = spyResolver()
        const context = contextOf({
            headers: { [CLAIM_HEADER]: token },
            resolver: spy.shape,
        })

        await expect(
            call(inspectAuth(), {}, { context })
        ).resolves.toMatchObject({ actorId: 'u-claim', role: 'viewer' })
        expect(spy.resolve).not.toHaveBeenCalled()
    })

    it.each([
        ['wrong audience', () => claimToken({}, 'fleet')],
        [
            'expired token',
            () => claimToken({}, 'project', new Date(Date.now() - 120_000)),
        ],
        [
            'tampered token',
            () => {
                const token = claimToken()
                const [header = '', payload = '', signature = ''] =
                    token.split('.')
                const last = payload.slice(-1) === 'A' ? 'B' : 'A'
                return `${header}.${payload.slice(0, -1)}${last}.${signature}`
            },
        ],
        [
            'non-actor claim',
            () => signServiceToken({ subject: 'svc-project' }, 'project', key),
        ],
    ])(
        'fails closed for %s even with valid cookie and existing auth',
        async (_name, makeToken) => {
            configureVerification()
            const spy = spyResolver(sessionOf('u-resolver'))
            const context = contextOf({
                headers: {
                    [CLAIM_HEADER]: makeToken(),
                    cookie: 'better-auth.session_token=valid',
                },
                resolver: spy.shape,
                existingAuth: assertAuthenticated(
                    new AuthUtils(sessionOf('u-existing'))
                ),
            })

            await expect(
                call(inspectAuth(), {}, { context })
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
            expect(spy.resolve).not.toHaveBeenCalled()
        }
    )

    it('fails closed on replay of an accepted claim', async () => {
        configureVerification()
        const token = claimToken()
        const spy = spyResolver()
        const context = contextOf({
            headers: { [CLAIM_HEADER]: token },
            resolver: spy.shape,
        })

        await expect(
            call(inspectAuth(), {}, { context })
        ).resolves.toMatchObject({ actorId: 'u-claim' })
        await expect(
            call(inspectAuth(), {}, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(spy.resolve).not.toHaveBeenCalled()
    })

    it('ignores x-actor-claim when verification is not configured', async () => {
        vi.stubEnv('ACTOR_CLAIM_SECRET', '   ')
        const spy = spyResolver(sessionOf('u-cookie'))
        const context = contextOf({
            headers: { [CLAIM_HEADER]: 'ignored-token' },
            resolver: spy.shape,
        })

        await expect(
            call(inspectAuth(), {}, { context })
        ).resolves.toMatchObject({ actorId: 'u-cookie' })
        expect(spy.resolve).toHaveBeenCalledOnce()
    })

    it('accepts a claim org with a matching explicit header and rejects a conflicting one', async () => {
        configureVerification()
        const matching = contextOf({
            headers: {
                [CLAIM_HEADER]: claimToken({ organizationId: 'org-claim' }),
                'x-organization-id': 'org-claim',
            },
        })
        await expect(
            runWithTenant('org-claim', () =>
                call(inspectAuth(), {}, { context: matching })
            )
        ).resolves.toMatchObject({ tenant: 'org-claim' })

        const conflicting = contextOf({
            headers: {
                [CLAIM_HEADER]: claimToken({ organizationId: 'org-claim' }),
                'x-organization-id': 'org-other',
            },
        })
        await expect(
            call(inspectAuth(), {}, { context: conflicting })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('rejects a conflicting valid header for a session org and ignores a conflicting cookie', async () => {
        const conflictingHeader = contextOf({
            headers: { 'x-organization-id': 'org-other' },
            resolver: spyResolver(sessionWithOrg('u-session', 'org-session'))
                .shape,
        })
        await expect(
            call(inspectAuth(), {}, { context: conflictingHeader })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        const cookieConflict = contextOf({
            headers: {
                cookie: 'deployer.organization=org-cookie',
            },
            resolver: spyResolver(sessionWithOrg('u-session', 'org-session'))
                .shape,
        })
        await expect(
            runWithTenant('org-cookie', () =>
                call(inspectAuth(), {}, { context: cookieConflict })
            )
        ).resolves.toMatchObject({
            sessionOrg: 'org-session',
            tenant: 'org-session',
        })
    })

    it('applies organization adoption to existing context.auth', async () => {
        const context = contextOf({
            headers: { 'x-organization-id': 'org-other' },
            existingAuth: assertAuthenticated(
                new AuthUtils(sessionWithOrg('u-existing', 'org-existing'))
            ),
        })

        await expect(
            call(inspectAuth(), {}, { context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('preserves the requested tenant when the session has no organization', async () => {
        const context = contextOf({
            headers: { 'x-organization-id': 'org-requested' },
            resolver: spyResolver(sessionOf('u-legacy')).shape,
        })

        await expect(
            runWithTenant('org-requested', () =>
                call(inspectAuth(), {}, { context })
            )
        ).resolves.toMatchObject({
            sessionId: 'session-u-legacy',
            tenant: 'org-requested',
        })
    })

    it('leaves anonymous requests on the requested tenant and publicAccess unchanged', async () => {
        const context = contextOf({
            headers: { 'x-organization-id': 'org-raw' },
            resolver: spyResolver(null).shape,
        })

        await expect(
            runWithTenant('org-raw', () => call(openInspect(), {}, { context }))
        ).resolves.toEqual({ loggedIn: false, tenant: 'org-raw' })
        await expect(
            call(inspectAuth(), {}, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })
})

describe('dependencies are checked, not assumed', () => {
    it("carries the services each middleware needs into the procedure's requirements", () => {
        const authed = procedure(contract)
            .use(requireAuth())
            .effect(function* () {
                yield* Effect.void
                return 1
            })
        const system = procedure(contract)
            .use(requireSystemActor('x'))
            .effect(function* () {
                yield* Effect.void
                return 1
            })
        const requirements = <P>(_p: P) => expectTypeOf<RequiredBy<P>>()
        requirements(authed).toEqualTypeOf<SessionResolver>()
        requirements(system).toEqualTypeOf<PurposeSecrets>()
    })
})
