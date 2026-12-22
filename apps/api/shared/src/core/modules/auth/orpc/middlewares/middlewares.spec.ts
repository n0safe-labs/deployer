import { oc } from '@orpc/contract'
import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import z from 'zod/v4'

import { CurrentActor } from '@n0safe-labs/effect-core'

import {
    claimKeyPairFromSecret,
    signActorClaim,
    signServiceToken,
    type ActorClaimSubject,
} from '@deployer/auth/server/actor-claim'
import { CLAIM_HEADER } from '@deployer/auth/server/claim-header'
import { procedure, type RequiredBy } from '@deployer/nest-effect'

import { signSystemActorClaim, SYSTEM_ACTOR_HEADER } from '../../system-actor'
import { AuthUtils, AuthUtilsEmpty } from '../auth-utils/auth-utils'
import { PlatformSecret, type PlatformSecretShape } from '../secrets'
import {
    SessionIpRefused,
    SessionResolver,
    SessionServiceAccountRefused,
    type SessionResolverShape,
} from '../session-resolver/session-resolver'
import { assertAuthenticated, type ORPCAuthContext } from '../types/types'

import {
    publicAccess,
    requireAuth,
    requirePlatformRole,
    requireSystemActor,
    serviceAudienceFromEnv,
} from './middlewares'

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
/** The platform secret ring: the current value first, then the earlier generations still accepted. */
const ring = (
    current: string | null,
    ...earlier: string[]
): PlatformSecretShape => ({
    get: () => Effect.succeed(current),
    accepted: () =>
        Effect.succeed(current === null ? [] : [current, ...earlier]),
})

type Services = SessionResolver | PlatformSecret

/** A request as the host builds it: a real `Request`, and `auth` anonymous until a middleware resolves the session. */
const request = (headers: Record<string, string> = {}) => ({
    request: new Request('http://service.test/rpc', { headers }),
    auth: new AuthUtilsEmpty(),
})

const world = (options: {
    session?: UserSession | null
    platform?: string | null
    /** Earlier generations of the platform secret that are still accepted. */
    earlier?: string[]
}): Context.Context<Services> =>
    Context.make(SessionResolver, sessions(options.session ?? null)).pipe(
        Context.add(
            PlatformSecret,
            ring(options.platform ?? null, ...(options.earlier ?? []))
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

    it('treats a failed session lookup as no session, not as a 500', async () => {
        const failing: SessionResolverShape = {
            resolve: () =>
                Effect.fail({
                    _tag: 'SessionLookupFailed',
                    cause: 'db down',
                } as never),
        }
        const context = {
            ...request(),
            'effect/context': Context.make(SessionResolver, failing),
        }
        await expect(call(whoAmI(), {}, { context })).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
        })
    })

    it('answers a typed 403 Forbidden when a service-account token is refused', async () => {
        for (const code of [
            'service_account_forbidden',
            'service_account_revoked',
            'service_account_expired',
            'service_account_not_found',
        ] as const) {
            const refusing: SessionResolverShape = {
                resolve: () =>
                    Effect.fail(
                        new SessionServiceAccountRefused({
                            code,
                            reason: `refused for ${code}`,
                        })
                    ),
            }
            const context = {
                ...request(),
                'effect/context': Context.make(SessionResolver, refusing),
            }
            await expect(call(whoAmI(), {}, { context })).rejects.toMatchObject(
                {
                    code: 'FORBIDDEN',
                    message: expect.stringContaining(`${code}: refused`),
                }
            )
        }
    })

    it('answers a typed 403 Forbidden when the key IP allowlist refuses the request', async () => {
        for (const code of [
            'client_ip_unavailable',
            'ip_not_allowed',
        ] as const) {
            const refusing: SessionResolverShape = {
                resolve: () =>
                    Effect.fail(
                        new SessionIpRefused({
                            code,
                            reason: `refused for ${code}`,
                        })
                    ),
            }
            const context = {
                ...request(),
                'effect/context': Context.make(SessionResolver, refusing),
            }
            await expect(call(whoAmI(), {}, { context })).rejects.toMatchObject(
                {
                    code: 'FORBIDDEN',
                    message: expect.stringContaining(code),
                }
            )
        }
    })
})

describe('requireAuth actor claims', () => {
    const CLAIM_SECRET = 'actor-claim-platform-secret'
    const subject: ActorClaimSubject = {
        id: 'u-claimed',
        role: 'admin',
        sessionId: 's-claimed',
        credential: 'session',
        aal: 2,
        mfa: { totp: true, passkey: false },
    }
    const signFor = (
        audience: string,
        options: {
            readonly secret?: string
            readonly subject?: ActorClaimSubject
            readonly now?: Date
        } = {}
    ) =>
        signActorClaim(
            options.subject ?? subject,
            audience,
            claimKeyPairFromSecret(options.secret ?? CLAIM_SECRET),
            options.now
        )

    const withAudience = async <T>(
        serviceName: string | undefined,
        run: () => Promise<T>
    ): Promise<T> => {
        const previousService = process.env.SERVICE_NAME
        const previousOtel = process.env.OTEL_SERVICE_NAME
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- spec isolates the actor-claim fallback env
        const previousClaim = process.env.ACTOR_CLAIM_SECRET
        try {
            if (serviceName === undefined) delete process.env.SERVICE_NAME
            else process.env.SERVICE_NAME = serviceName
            delete process.env.OTEL_SERVICE_NAME
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- spec isolates the actor-claim fallback env
            delete process.env.ACTOR_CLAIM_SECRET
            return await run()
        } finally {
            if (previousService === undefined) delete process.env.SERVICE_NAME
            else process.env.SERVICE_NAME = previousService
            if (previousOtel === undefined) delete process.env.OTEL_SERVICE_NAME
            else process.env.OTEL_SERVICE_NAME = previousOtel
            if (previousClaim === undefined)
                // eslint-disable-next-line turbo/no-undeclared-env-vars -- spec restores the actor-claim fallback env
                delete process.env.ACTOR_CLAIM_SECRET
            else
                // eslint-disable-next-line turbo/no-undeclared-env-vars -- spec restores the actor-claim fallback env
                process.env.ACTOR_CLAIM_SECRET = previousClaim
        }
    }

    const claimContext = (
        token: string,
        options: {
            readonly ringSecrets?: readonly string[]
            readonly existingAuth?: ORPCAuthContext
            readonly resolver?: SessionResolverShape
        } = {}
    ) => ({
        request: new Request('http://svc-runtime.test/rpc', {
            headers: {
                cookie: 'session=cookie-session',
                [CLAIM_HEADER]: token,
            },
        }),
        auth: options.existingAuth ?? new AuthUtilsEmpty(),
        'effect/context': Context.make(
            SessionResolver,
            options.resolver ?? {
                resolve: vi.fn(() =>
                    Effect.succeed(sessionOf('u-cookie', 'viewer'))
                ),
            }
        ).pipe(
            Context.add(
                PlatformSecret,
                ring(
                    options.ringSecrets?.[0] ?? CLAIM_SECRET,
                    ...(options.ringSecrets?.slice(1) ?? [])
                )
            )
        ),
    })

    const whoAmI = () =>
        procedure(contract)
            .use(requireAuth())
            .effect(function* ({ context }) {
                const actor = yield* CurrentActor
                return {
                    actor,
                    user: context.auth.user,
                    sessionId: context.auth.session.id,
                }
            })

    it('derives the service audience from SERVICE_NAME/OTEL_SERVICE_NAME and strips svc-', () => {
        expect(serviceAudienceFromEnv({ SERVICE_NAME: 'svc-runtime' })).toBe(
            'runtime'
        )
        expect(serviceAudienceFromEnv({ OTEL_SERVICE_NAME: 'svc-fleet' })).toBe(
            'fleet'
        )
        expect(serviceAudienceFromEnv({ SERVICE_NAME: 'identity' })).toBe(
            'identity'
        )
        expect(serviceAudienceFromEnv({ SERVICE_NAME: '   ' })).toBeNull()
        expect(serviceAudienceFromEnv({})).toBeNull()
    })

    it('accepts a valid actor claim without calling SessionResolver and preserves credential ceiling and mfa', async () => {
        const resolve = vi.fn(() =>
            Effect.succeed(sessionOf('u-cookie', 'viewer'))
        )
        const ceilingSubject: ActorClaimSubject = {
            ...subject,
            role: 'viewer',
            credential: 'api_token',
            credentialCeiling: {
                role: 'viewer',
                scope: { type: 'project', projectId: 'project-1' },
                permissions: ['project:read'],
            },
        }
        const token = signFor('runtime', { subject: ceilingSubject })
        const result = await withAudience('svc-runtime', () =>
            call(
                whoAmI(),
                {},
                {
                    context: claimContext(token, {
                        resolver: { resolve },
                    }),
                }
            )
        )
        expect(resolve).not.toHaveBeenCalled()
        expect(result).toMatchObject({
            actor: {
                kind: 'user',
                id: 'u-claimed',
                role: 'viewer',
                sessionId: 's-claimed',
                credential: {
                    role: 'viewer',
                    scope: { type: 'project', projectId: 'project-1' },
                    permissions: ['project:read'],
                },
                mfa: { totp: true, passkey: false },
            },
            user: {
                id: 'u-claimed',
                role: 'viewer',
                credential: {
                    role: 'viewer',
                    scope: { type: 'project', projectId: 'project-1' },
                    permissions: ['project:read'],
                },
                mfa: { totp: true, passkey: false },
            },
            sessionId: 's-claimed',
        })
    })

    it('accepts a claim signed under an earlier platform secret still in the ring', async () => {
        const token = signFor('runtime', { secret: 'older-platform-secret' })
        const result = await withAudience('svc-runtime', () =>
            call(
                whoAmI(),
                {},
                {
                    context: claimContext(token, {
                        ringSecrets: [CLAIM_SECRET, 'older-platform-secret'],
                    }),
                }
            )
        )
        expect(result).toMatchObject({ actor: { id: 'u-claimed' } })
    })

    it('rejects tampered, expired, wrong-audience, replayed and service claims with 401 and never falls back to cookies or existing auth', async () => {
        await withAudience('svc-runtime', async () => {
            const existing = assertAuthenticated(
                new AuthUtils(sessionOf('u-existing', 'admin'))
            )
            const token = signFor('runtime')
            const [header = '', payload = '', signature = ''] = token.split('.')
            const last = signature.slice(-1)
            const tampered = `${header}.${payload}.${signature.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`
            const wrongAudience = signFor('project')
            const expired = signFor('runtime', {
                now: new Date(Date.now() - 120_000),
            })
            const serviceToken = signServiceToken(
                { subject: 'svc-bff' },
                'runtime',
                claimKeyPairFromSecret(CLAIM_SECRET)
            )
            for (const claim of [
                tampered,
                wrongAudience,
                expired,
                serviceToken,
            ]) {
                const resolve = vi.fn(() =>
                    Effect.succeed(sessionOf('u-cookie', 'viewer'))
                )
                await expect(
                    call(
                        whoAmI(),
                        {},
                        {
                            context: claimContext(claim, {
                                existingAuth: existing,
                                resolver: { resolve },
                            }),
                        }
                    )
                ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
                expect(resolve).not.toHaveBeenCalled()
            }

            const replayed = signFor('runtime')
            const replayContext = claimContext(replayed)
            await expect(
                call(whoAmI(), {}, { context: replayContext })
            ).resolves.toMatchObject({ actor: { id: 'u-claimed' } })
            await expect(
                call(whoAmI(), {}, { context: replayContext })
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        })
    })

    it('fails closed when the service audience cannot be resolved', async () => {
        const token = signFor('runtime')
        await withAudience(undefined, async () => {
            const resolve = vi.fn(() =>
                Effect.succeed(sessionOf('u-cookie', 'viewer'))
            )
            await expect(
                call(
                    whoAmI(),
                    {},
                    { context: claimContext(token, { resolver: { resolve } }) }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            expect(resolve).not.toHaveBeenCalled()
        })
    })

    it('keeps cookie/API-key session resolution when the claim header is absent', async () => {
        const context = {
            request: new Request('http://svc-runtime.test/rpc', {
                headers: { cookie: 'session=cookie-session' },
            }),
            auth: new AuthUtilsEmpty(),
            'effect/context': world({
                session: sessionOf('u-cookie', 'viewer'),
            }),
        }
        await expect(call(whoAmI(), {}, { context })).resolves.toMatchObject({
            actor: { kind: 'user', id: 'u-cookie', role: 'viewer' },
            user: { id: 'u-cookie', role: 'viewer' },
        })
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
        earlier: string[] = []
    ) => ({
        ...request(headers),
        'effect/context': world({ platform, earlier }),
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
        requirements(system).toEqualTypeOf<PlatformSecret>()
    })
})
