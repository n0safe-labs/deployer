import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { SetupStreamEvent } from '@deployer/contracts-entities'
import type { EffectHostShape } from '@deployer/nest-effect'
import { runStepEffect } from '@deployer/shared/core/modules/setup/utils/setup-runner.utils'
import type { LocalInitializationServiceShape } from '@deployer/shared/core/modules/setup/services/local-initialization/local-initialization.service'
import type { RemoteInitializationServiceShape } from '@deployer/shared/core/modules/setup/services/remote-initialization/remote-initialization.service'

import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import { SetupInitializationService } from './setup-initialization.service'

const localInput = {
    strategy: 'local' as const,
    name: 'Admin',
    email: 'admin@example.test',
    password: 'a-strong-password',
    serverUrl: 'http://setup.test',
}

const remoteInput = {
    strategy: 'remote' as const,
    token: 'fleet-grant',
    serverUrl: 'https://joiner.example.test',
}

function makeHost(): EffectHostShape {
    return {
        runUnwrapped: async (effect: Effect.Effect<unknown, unknown>) => {
            const exit = await Effect.runPromiseExit(effect)
            if (Exit.isFailure(exit)) throw Cause.squash(exit.cause)
            return exit.value
        },
    } as unknown as EffectHostShape
}

function makeForwarder() {
    const forwarded: SetupStreamEvent[] = []
    let terminalResolve!: (event: SetupStreamEvent) => void
    const terminal = new Promise<SetupStreamEvent>((resolve) => {
        terminalResolve = resolve
    })
    const forward = vi.fn((event: SetupStreamEvent) => {
        forwarded.push(event)
        if (event.type === 'completed' || event.type === 'error') {
            terminalResolve(event)
        }
    })
    const orchestration = {
        forward,
    } as unknown as Pick<OrchestrationStreamService['Service'], 'forward'>
    return { forwarded, terminal, forward, orchestration }
}

function makeRunner(options: {
    localInitialize: ReturnType<typeof vi.fn>
    remoteInitialize?: ReturnType<typeof vi.fn>
    orchestration: Pick<OrchestrationStreamService['Service'], 'forward'>
}) {
    return new SetupInitializationService.live(
        makeHost(),
        options.orchestration,
        {
            initialize: options.localInitialize,
        } as unknown as LocalInitializationServiceShape,
        {
            initialize: options.remoteInitialize ?? vi.fn(),
        } as unknown as RemoteInitializationServiceShape
    )
}

describe('SetupInitializationService', () => {
    it('runs the local initializer, forwards its step events, and emits completed', async () => {
        const localInitialize = vi.fn(
            (
                _input: unknown,
                tracker: Parameters<
                    LocalInitializationServiceShape['initialize']
                >[1],
                emit: Parameters<
                    LocalInitializationServiceShape['initialize']
                >[2]
            ) =>
                Effect.gen(function* () {
                    yield* runStepEffect(
                        tracker,
                        emit,
                        'provision_database',
                        'Set up the database',
                        (log) => log('database ready')
                    )
                    return {
                        nodeId: 'node-1',
                        databaseUrl:
                            'postgresql://deployer:pw@global-db:5432/deployer',
                    }
                })
        )
        const remoteInitialize = vi.fn()
        const forwarder = makeForwarder()
        const runner = makeRunner({
            localInitialize,
            remoteInitialize,
            orchestration: forwarder.orchestration,
        })

        expect(runner.trigger(localInput)).toEqual({
            accepted: true,
            delivered: true,
        })

        const terminal = await forwarder.terminal
        expect(terminal.type).toBe('completed')
        if (terminal.type === 'completed') {
            expect(terminal.result).toMatchObject({
                nodeId: 'node-1',
                strategy: 'local',
                databaseUrl: 'postgresql://deployer:pw@global-db:5432/deployer',
            })
        }
        expect(localInitialize).toHaveBeenCalledOnce()
        expect(remoteInitialize).not.toHaveBeenCalled()
        expect(forwarder.forwarded.map((event) => event.type)).toEqual(
            expect.arrayContaining([
                'step_detail',
                'snapshot',
                'log',
                'completed',
            ])
        )
    })

    it('runs the remote initializer for a remote strategy', async () => {
        const localInitialize = vi.fn()
        const remoteInitialize = vi.fn(() =>
            Effect.succeed({
                nodeId: 'joiner-1',
                databaseUrl: 'postgresql://fleet:secret@fleet-db:5432/db',
            })
        )
        const forwarder = makeForwarder()
        const runner = makeRunner({
            localInitialize,
            remoteInitialize,
            orchestration: forwarder.orchestration,
        })

        expect(runner.trigger(remoteInput).accepted).toBe(true)

        const terminal = await forwarder.terminal
        expect(terminal.type).toBe('completed')
        expect(localInitialize).not.toHaveBeenCalled()
        expect(remoteInitialize).toHaveBeenCalledOnce()
    })

    it('dedups a second trigger while the first run is in flight', async () => {
        let release!: () => void
        const gate = new Promise<void>((resolve) => {
            release = resolve
        })
        const localInitialize = vi.fn(() =>
            Effect.gen(function* () {
                yield* Effect.promise(() => gate)
                return {
                    nodeId: 'node-1',
                    databaseUrl: 'postgresql://deployer:pw@global-db:5432/db',
                }
            })
        )
        const forwarder = makeForwarder()
        const runner = makeRunner({
            localInitialize,
            orchestration: forwarder.orchestration,
        })

        expect(runner.trigger(localInput)).toEqual({
            accepted: true,
            delivered: true,
        })
        expect(runner.trigger(localInput)).toEqual({
            accepted: false,
            delivered: true,
        })
        expect(localInitialize).toHaveBeenCalledOnce()

        release()
        await forwarder.terminal
        expect(
            forwarder.forwarded.filter((event) => event.type === 'completed')
        ).toHaveLength(1)
    })

    it('maps a failed run to a single abort/error event', async () => {
        const localInitialize = vi.fn(
            (
                _input: unknown,
                tracker: Parameters<
                    LocalInitializationServiceShape['initialize']
                >[1],
                emit: Parameters<
                    LocalInitializationServiceShape['initialize']
                >[2]
            ) =>
                runStepEffect(
                    tracker,
                    emit,
                    'run_migrations',
                    'Run migrations',
                    () => Effect.fail(new Error('boom'))
                )
        )
        const forwarder = makeForwarder()
        const runner = makeRunner({
            localInitialize,
            orchestration: forwarder.orchestration,
        })

        expect(runner.trigger(localInput).accepted).toBe(true)

        const terminal = await forwarder.terminal
        expect(terminal.type).toBe('error')
        if (terminal.type === 'error') {
            expect(terminal.message).toBe('Run migrations failed: boom')
        }
        expect(
            forwarder.forwarded.filter(
                (event) => event.type === 'error' || event.type === 'completed'
            )
        ).toHaveLength(1)
    })

    it('ignores a second terminal event for the same run', async () => {
        const localInitialize = vi.fn(
            (
                _input: unknown,
                tracker: Parameters<
                    LocalInitializationServiceShape['initialize']
                >[1],
                emit: Parameters<
                    LocalInitializationServiceShape['initialize']
                >[2]
            ) =>
                Effect.gen(function* () {
                    emit(
                        tracker.finishEvent({
                            nodeId: 'node-1',
                            strategy: 'local',
                            databaseUrl: 'postgresql://example/db',
                        })
                    )
                    yield* Effect.fail(new Error('post-completion failure'))
                })
        )
        const forwarder = makeForwarder()
        const runner = makeRunner({
            localInitialize,
            orchestration: forwarder.orchestration,
        })

        runner.trigger(localInput)
        await forwarder.terminal
        // Let the failure path run so the ignored second terminal is exercised.
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(
            forwarder.forwarded.filter((event) => event.type === 'completed')
        ).toHaveLength(1)
        expect(
            forwarder.forwarded.filter((event) => event.type === 'error')
        ).toHaveLength(0)
    })
})
