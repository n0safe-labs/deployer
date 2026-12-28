import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    AppInstanceService,
    type AppInstanceServiceShape,
} from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { PlatformController } from './platform.controller'

// Authentication and role checks are the shared middlewares' concern; here they let the call
// through so the rest of the chain (Effect context, the `.effect()` boundary, failure handling) runs for real.
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async () => {
        const { os } = await import('@orpc/server')
        const passThrough = () => os.$context().middleware(({ next }) => next())
        return { requireAuth: passThrough }
    }
)

// Fleet's per-IP registration limit is the generic middleware's concern; keep the controller's
// `rateLimit(...)` chain intact but let the call through.
vi.mock('@deployer/rate-limit', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@deployer/rate-limit')>()
    const { os } = await import('@orpc/server')
    return {
        ...actual,
        rateLimit: () => os.$context().middleware(({ next }) => next()),
    }
})

// The claim's signature/expiry belong to the shared helper; pin only that the controller asks
// for one addressed to identity and presents it on the internal client.
vi.mock('@deployer/shared/core/authz/identity-internal-token', async () => {
    const { Effect } = await import('effect')
    return {
        identityInternalToken: vi.fn(() => Effect.succeed('signed-token')),
    }
})

const INPUT = {
    email: 'ops@example.com',
    password: 'correct-horse-battery-staple',
    instanceLabel: 'web-1',
}

const MINTED = { instanceId: 'inst-1', appToken: 'app-token-1' }

type VerifyInput = { email: string; password: string }
type VerifyResult = {
    valid: boolean
    userId: string | null
    role: string | null
}

/**
 * The request context exactly as the app builds it for this endpoint — and deliberately WITHOUT
 * `AuthCoreService`: registration must not need a local Better Auth instance. If the controller
 * regresses to `yield* AuthCoreService`, the call fails here instead of passing silently.
 */
function makeContext() {
    const verifyCredential = vi.fn<
        (input: VerifyInput) => Effect.Effect<VerifyResult, Error>
    >()
    const create = vi.fn(() => Effect.succeed(MINTED))
    const systemActorEffectFor = vi.fn(() => ({ verifyCredential }))

    const context = {
        ...effectContext(
            Context.make(ServiceClients, {
                systemActorEffectFor,
            } as unknown as ServiceClientRegistry).pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed(['platform-secret']),
                }),
                Context.add(AppInstanceService, {
                    create,
                } as unknown as AppInstanceServiceShape)
            )
        ),
        auth: { user: { id: 'u1', role: 'admin' } },
        request: { headers: { 'x-correlation-id': 'c-1' } },
        systemActor: {
            kind: 'system' as const,
            source: 'svc-fleet',
            deliveryId: null,
            subject: null,
            aud: 'identity',
            exp: 2_000_000_000,
        },
    }

    return { verifyCredential, create, systemActorEffectFor, context }
}

type Registration = {
    status: number
    body: {
        instanceId: string
        appToken: string
        heartbeatIntervalMs: number
    }
}

const controller = new PlatformController()

/** Run one registration and hand back the refusal it raised (fail, never throw). */
async function refusalOf(procedure: unknown, context: unknown) {
    try {
        await callProcedure(procedure, INPUT, context)
    } catch (error) {
        return error
    }
    throw new Error('expected the registration to be refused')
}

describe('PlatformController.registerAppInstance', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('verifies the credential on identity with a fresh claim and mints an instance', async () => {
        const fakes = makeContext()
        fakes.verifyCredential.mockReturnValue(
            Effect.succeed({
                valid: true,
                userId: 'u1',
                role: 'admin',
            })
        )

        const result = await callProcedure<Registration>(
            controller.register(),
            INPUT,
            fakes.context
        )

        expect(vi.mocked(identityInternalToken)).toHaveBeenCalledTimes(1)
        expect(vi.mocked(identityInternalToken)).toHaveBeenCalledWith(
            expect.objectContaining({ source: 'svc-fleet' })
        )
        expect(fakes.systemActorEffectFor).toHaveBeenCalledWith(
            'identity',
            identityInternalContract,
            'signed-token'
        )
        expect(fakes.verifyCredential).toHaveBeenCalledWith({
            email: INPUT.email,
            password: INPUT.password,
        })
        expect(fakes.create).toHaveBeenCalledWith({
            label: INPUT.instanceLabel,
            kind: 'external',
        })
        expect(result.status).toBe(201)
        expect(result.body).toEqual({
            instanceId: MINTED.instanceId,
            appToken: MINTED.appToken,
            heartbeatIntervalMs: 600_000,
        })
    })

    it('refuses an invalid credential with the generic UNAUTHORIZED and mints nothing', async () => {
        const fakes = makeContext()
        fakes.verifyCredential.mockReturnValue(
            Effect.succeed({
                valid: false,
                userId: null,
                role: null,
            })
        )

        await expect(
            callProcedure(controller.register(), INPUT, fakes.context)
        ).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
            message: 'Invalid account credentials',
        })
        expect(fakes.create).not.toHaveBeenCalled()
    })

    it('refuses a failed verification with the generic UNAUTHORIZED and mints nothing', async () => {
        const fakes = makeContext()
        fakes.verifyCredential.mockReturnValue(
            Effect.fail(new Error('identity unreachable'))
        )

        await expect(
            callProcedure(controller.register(), INPUT, fakes.context)
        ).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
            message: 'Invalid account credentials',
        })
        expect(fakes.create).not.toHaveBeenCalled()
    })

    it('answers unknown email, wrong password and a failed verification identically', async () => {
        const unknownEmail = makeContext()
        unknownEmail.verifyCredential.mockReturnValue(
            Effect.succeed({
                valid: false,
                userId: null,
                role: null,
            })
        )
        const unknownEmailRefusal = await refusalOf(
            controller.register(),
            unknownEmail.context
        )

        const wrongPassword = makeContext()
        wrongPassword.verifyCredential.mockReturnValue(
            Effect.succeed({
                valid: false,
                userId: null,
                role: null,
            })
        )
        const wrongPasswordRefusal = await refusalOf(
            controller.register(),
            wrongPassword.context
        )

        const failed = makeContext()
        failed.verifyCredential.mockReturnValue(
            Effect.fail(new Error('identity unreachable'))
        )
        const failedRefusal = await refusalOf(
            controller.register(),
            failed.context
        )

        expect(wrongPasswordRefusal).toEqual(unknownEmailRefusal)
        expect(failedRefusal).toEqual(unknownEmailRefusal)
    })
})
