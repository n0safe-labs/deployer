import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { setupAppContract } from '@deployer/bff-contracts'
import { orchestratorPlatformInternalContract } from '@deployer/orchestrator-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import type { EnvService } from '@/config/env/env.module'
import { AuthUtilsEmpty } from '@/core/modules/auth/orpc/auth-utils/auth-utils'
import { SessionResolver } from '@/core/modules/auth/orpc/session-resolver/session-resolver'

import { PostSetupDestinationService } from '../services/post-setup-destination.service'
import { PostSetupVerificationService } from '../services/post-setup-verification.service'
import {
    SetupEnvPort,
    SetupHostnamePort,
    SetupPlatformConfigPort,
    SetupStatePort,
    SetupTransportPort,
} from '../setup.ports'

import { SetupController } from './setup.controller'

const SECRET = 'test-platform-secret-value'

type SetupState = {
    assertSetupMutable: ReturnType<typeof vi.fn>
    assertDatabaseProbeAllowed: ReturnType<typeof vi.fn>
}

function makeWorld(
    client: Record<string, unknown>,
    options: {
        readonly setupState?: SetupState
        readonly platformClient?: Record<string, unknown>
        readonly destination?: { resolve: ReturnType<typeof vi.fn> }
        readonly verification?: { verify: ReturnType<typeof vi.fn> }
    } = {}
) {
    const bindEffect = vi.fn(() => client)
    const systemActorEffectFor = vi.fn(() => options.platformClient ?? {})
    const effectContext = Context.make(SessionResolver, {
        resolve: () => Effect.succeed(null),
    }).pipe(
        Context.add(ServiceClients, {
            bindEffect,
            systemActorEffectFor,
        } as unknown as ServiceClients['Service']),
        Context.add(PlatformSecret, {
            get: () => Effect.succeed(SECRET),
            accepted: () => Effect.succeed([SECRET]),
        } as unknown as PlatformSecret['Service'])
    )
    let context = effectContext
    if (options.setupState !== undefined) {
        context = context.pipe(
            Context.add(
                SetupStatePort,
                options.setupState as unknown as SetupStatePort['Service']
            )
        )
    }
    if (options.destination !== undefined) {
        context = context.pipe(
            Context.add(
                PostSetupDestinationService,
                options.destination as unknown as PostSetupDestinationService['Service']
            )
        )
    }
    if (options.verification !== undefined) {
        context = context.pipe(
            Context.add(
                PostSetupVerificationService,
                options.verification as unknown as PostSetupVerificationService['Service']
            )
        )
    }
    return {
        context: {
            request: new Request('http://bff.test/rpc'),
            auth: new AuthUtilsEmpty(),
            'effect/context': context,
        },
        bindEffect,
        systemActorEffectFor,
    }
}

function withVerificationPorts(
    world: ReturnType<typeof makeWorld>,
    verification: { verify: ReturnType<typeof vi.fn> }
) {
    const base = world.context['effect/context']
    const context = base.pipe(
        Context.add(PostSetupVerificationService, {
            verify: verification.verify,
        } as unknown as PostSetupVerificationService['Service']),
        Context.add(SetupEnvPort, {
            get: () => undefined,
        } as unknown as EnvService),
        Context.add(SetupHostnamePort, {
            apiHostname: () => 'api.deployer.localhost',
            webHostname: () => 'web.deployer.localhost',
            apiOrigin: () => 'http://api.deployer.localhost',
            webOrigin: () => 'http://web.deployer.localhost',
        } as unknown as SetupHostnamePort['Service']),
        Context.add(SetupPlatformConfigPort, {
            isManagedWebAppEnabled: () => Effect.succeed(false),
            getManagedWebOrigin: () => Effect.succeed(null),
        } as unknown as SetupPlatformConfigPort['Service']),
        Context.add(SetupTransportPort, () =>
            Promise.resolve({ status: 200, contentType: 'text/plain' })
        )
    )
    return {
        ...world,
        context: { ...world.context, 'effect/context': context },
    }
}

const triggerInput = {
    strategy: 'local' as const,
    name: 'Admin',
    email: 'admin@example.test',
    password: 'a-strong-password',
    serverUrl: 'http://bff.test',
}

const verification = {
    checkedAt: '2026-12-22T00:00:00.000Z',
    targets: [],
}

const destination = {
    kind: 'api-console' as const,
    url: 'http://bff.test/setup/done',
    managedWebEnabled: false,
}

describe('SetupController', () => {
    it('getState delegates to the orchestrator setup app', async () => {
        const state = {
            state: 'not_started' as const,
            needsSetup: true,
            hasUsers: false,
            bootstrapStrategy: null,
            availableStrategies: [],
            currentStep: null,
            progressPercent: 0,
            steps: [],
            completedAt: null,
        }
        const getState = vi.fn(() => Effect.succeed(state))
        const { context, bindEffect } = makeWorld({ getState })
        const controller = new SetupController()

        await expect(
            call(controller.getState(), {}, { context })
        ).resolves.toEqual(state)

        expect(bindEffect).toHaveBeenCalledWith(
            'orchestrator',
            setupAppContract
        )
        expect(getState).toHaveBeenCalledWith({})
    })

    it('getNodeStatus delegates to the orchestrator setup app', async () => {
        const status = {
            isConfigured: false,
            nodeId: null,
            strategy: null,
            meshUrlsSnapshot: [],
            configuredAt: null,
        }
        const getNodeStatus = vi.fn(() => Effect.succeed(status))
        const { context, bindEffect } = makeWorld({ getNodeStatus })
        const controller = new SetupController()

        await expect(
            call(controller.getNodeStatus(), {}, { context })
        ).resolves.toEqual(status)

        expect(bindEffect).toHaveBeenCalledWith(
            'orchestrator',
            setupAppContract
        )
        expect(getNodeStatus).toHaveBeenCalledWith({})
    })

    it('probeDatabase validates through projection state and probes the orchestrator platform host', async () => {
        const setupState: SetupState = {
            assertSetupMutable: vi.fn(() => Effect.void),
            assertDatabaseProbeAllowed: vi.fn(() => Effect.void),
        }
        const probeDatabase = vi.fn(() =>
            Effect.succeed({ reachable: true, latencyMs: 4 })
        )
        const { context, bindEffect, systemActorEffectFor } = makeWorld(
            {
                probeDatabase: vi.fn(() =>
                    Effect.die(new Error('must not bounce to setupAppContract'))
                ),
            },
            { setupState, platformClient: { probeDatabase } }
        )
        const controller = new SetupController()

        await expect(
            call(
                controller.probeDatabase(),
                {
                    databaseUrl:
                        '  postgres://user:pass@db.example.com:5432/app  ',
                },
                { context }
            )
        ).resolves.toEqual({
            status: 201,
            body: { reachable: true, latencyMs: 4 },
        })

        expect(setupState.assertSetupMutable).toHaveBeenCalledOnce()
        expect(setupState.assertDatabaseProbeAllowed).toHaveBeenCalledWith(
            'postgres://user:pass@db.example.com:5432/app'
        )
        expect(probeDatabase).toHaveBeenCalledWith({
            url: 'postgres://user:pass@db.example.com:5432/app',
        })
        expect(systemActorEffectFor).toHaveBeenCalledWith(
            'orchestrator',
            orchestratorPlatformInternalContract,
            expect.any(String)
        )
        expect(bindEffect).not.toHaveBeenCalled()
    })

    it('triggerInitialize accepts locally after projection mutability check', async () => {
        const setupState: SetupState = {
            assertSetupMutable: vi.fn(() => Effect.void),
            assertDatabaseProbeAllowed: vi.fn(() => Effect.void),
        }
        const { context, bindEffect } = makeWorld(
            {
                triggerInitialize: vi.fn(() =>
                    Effect.die(new Error('must not bounce to setupAppContract'))
                ),
            },
            { setupState }
        )
        const controller = new SetupController()

        await expect(
            call(controller.triggerInitialize(), triggerInput, { context })
        ).resolves.toEqual({
            status: 201,
            body: { accepted: true, delivered: false },
        })

        expect(setupState.assertSetupMutable).toHaveBeenCalledOnce()
        expect(bindEffect).not.toHaveBeenCalled()
    })

    it('listPostSetupHints answers locally without bouncing', async () => {
        const { context, bindEffect } = makeWorld({
            listPostSetupHints: vi.fn(() =>
                Effect.die(new Error('must not bounce to setupAppContract'))
            ),
        })
        const controller = new SetupController()

        await expect(
            call(controller.listPostSetupHints(), {}, { context })
        ).resolves.toEqual({
            hintIds: ['scanning', 'notifications'],
        })
        expect(bindEffect).not.toHaveBeenCalled()
    })

    it('setupDismissPostSetupHint delegates the dismissal to the orchestrator setup writer', async () => {
        const dismissPostSetupHint = vi.fn(() =>
            Effect.succeed({
                status: 201 as const,
                headers: {},
                body: { ok: true },
            })
        )
        const { context, bindEffect } = makeWorld({ dismissPostSetupHint })
        const controller = new SetupController()

        await expect(
            call(
                controller.setupDismissPostSetupHint(),
                { hintId: 'scanning' },
                { context }
            )
        ).resolves.toMatchObject({ status: 201, body: { ok: true } })

        expect(bindEffect).toHaveBeenCalledWith(
            'orchestrator',
            setupAppContract
        )
        expect(dismissPostSetupHint).toHaveBeenCalledWith({
            hintId: 'scanning',
        })
    })

    it('getPostSetupDestination resolves locally without bouncing', async () => {
        const resolve = vi.fn(() => Effect.succeed(destination))
        const { context, bindEffect } = makeWorld(
            {
                getPostSetupDestination: vi.fn(() =>
                    Effect.die(new Error('must not bounce'))
                ),
            },
            { destination: { resolve } }
        )
        const controller = new SetupController()

        await expect(
            call(controller.getPostSetupDestination(), {}, { context })
        ).resolves.toEqual(destination)
        expect(resolve).toHaveBeenCalledOnce()
        expect(bindEffect).not.toHaveBeenCalled()
    })

    it('getPostSetupVerification verifies locally without bouncing', async () => {
        const verify = vi.fn(() => Effect.succeed(verification))
        const { context, bindEffect } = makeWorld(
            {
                getPostSetupVerification: vi.fn(() =>
                    Effect.die(new Error('must not bounce'))
                ),
            },
            { verification: { verify } }
        )
        const controller = new SetupController()

        await expect(
            call(controller.getPostSetupVerification(), {}, { context })
        ).resolves.toEqual(verification)
        expect(verify).toHaveBeenCalledOnce()
        expect(bindEffect).not.toHaveBeenCalled()
    })

    it('getInitializeStream returns a local heartbeat without bouncing', async () => {
        const { context, bindEffect } = makeWorld({
            getInitializeStream: vi.fn(() =>
                Effect.die(new Error('must not bounce'))
            ),
        })
        const controller = new SetupController()

        const iterable = await call(
            controller.getInitializeStream(),
            {},
            {
                context,
            }
        )
        const iterator = (
            iterable as unknown as AsyncIterable<{
                type: string
                seq: number
                ts: string
            }>
        )[Symbol.asyncIterator]()
        const first = await iterator.next()
        await iterator.return?.()

        expect(first.done).toBe(false)
        expect(first.value?.type).toBe('heartbeat')
        expect(bindEffect).not.toHaveBeenCalled()
    })

    it('getPostSetupVerificationStream emits local verification snapshots without bouncing', async () => {
        const verify = vi.fn(() => Effect.succeed(verification))
        const world = makeWorld(
            {
                getPostSetupVerification: vi.fn(() =>
                    Effect.die(new Error('must not bounce'))
                ),
            },
            { verification: { verify } }
        )
        const { context, bindEffect } = withVerificationPorts(world, {
            verify,
        })
        const controller = new SetupController()

        const iterable = await call(
            controller.getPostSetupVerificationStream(),
            {},
            { context }
        )
        const iterator = (
            iterable as unknown as AsyncIterable<typeof verification>
        )[Symbol.asyncIterator]()
        const first = await iterator.next()
        await iterator.return?.()

        expect(first).toEqual({ value: verification, done: false })
        expect(verify).toHaveBeenCalled()
        expect(bindEffect).not.toHaveBeenCalled()
    })

    it('split-service setup path: forwarded procedures never call setupAppContract', async () => {
        const setupState: SetupState = {
            assertSetupMutable: vi.fn(() => Effect.void),
            assertDatabaseProbeAllowed: vi.fn(() => Effect.void),
        }
        const probeDatabase = vi.fn(() =>
            Effect.succeed({ reachable: false, latencyMs: 1, error: 'down' })
        )
        const verify = vi.fn(() => Effect.succeed(verification))
        const resolve = vi.fn(() => Effect.succeed(destination))
        const forwarded = vi.fn(() =>
            Effect.die(new Error('orchestrator-forwarded procedure bounced'))
        )
        const world = makeWorld(
            {
                probeDatabase: forwarded,
                triggerInitialize: forwarded,
                listPostSetupHints: forwarded,
                getPostSetupDestination: forwarded,
                getPostSetupVerification: forwarded,
                getInitializeStream: forwarded,
            },
            {
                setupState,
                platformClient: { probeDatabase },
                destination: { resolve },
                verification: { verify },
            }
        )
        const { context, bindEffect } = withVerificationPorts(world, {
            verify,
        })
        const controller = new SetupController()

        await expect(
            call(
                controller.probeDatabase(),
                { databaseUrl: 'postgres://user:pass@db.example.com:5432/app' },
                { context }
            )
        ).resolves.toMatchObject({ status: 201, body: { reachable: false } })
        await expect(
            call(controller.triggerInitialize(), triggerInput, { context })
        ).resolves.toMatchObject({
            status: 201,
            body: { accepted: true, delivered: false },
        })
        await expect(
            call(controller.listPostSetupHints(), {}, { context })
        ).resolves.toEqual({
            hintIds: ['scanning', 'notifications'],
        })
        await expect(
            call(controller.getPostSetupDestination(), {}, { context })
        ).resolves.toEqual(destination)
        await expect(
            call(controller.getPostSetupVerification(), {}, { context })
        ).resolves.toEqual(verification)

        const stream = await call(
            controller.getInitializeStream(),
            {},
            {
                context,
            }
        )
        const streamIterator = (
            stream as unknown as AsyncIterable<{ type: string }>
        )[Symbol.asyncIterator]()
        expect((await streamIterator.next()).value?.type).toBe('heartbeat')
        await streamIterator.return?.()

        const verificationStream = await call(
            controller.getPostSetupVerificationStream(),
            {},
            { context }
        )
        const verificationIterator = (
            verificationStream as unknown as AsyncIterable<typeof verification>
        )[Symbol.asyncIterator]()
        expect((await verificationIterator.next()).value).toEqual(verification)
        await verificationIterator.return?.()

        expect(forwarded).not.toHaveBeenCalled()
        expect(bindEffect).not.toHaveBeenCalled()
    })
})
