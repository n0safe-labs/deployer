import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    probeDevSessionCapability,
    probeDockerDevSessionCapability,
} from '../runners/dev-session-capability'

import { DevSessionRefused } from './dev-sessions.errors'
import { InMemoryDevSessionRepository } from './dev-sessions.in-memory'
import {
    DevSessionAccessPort,
    DevSessionClockPort,
    DevSessionIdPort,
    DevSessionRepositoryPort,
    DevSessionServiceResolverPort,
    DevSessionTokenGeneratorPort,
    DevSessionWorkloadProvisionerPort,
    type DevSessionAccessShape,
    type DevSessionRepositoryShape,
} from './dev-sessions.ports'
import { createRunnerDevSessionProvisioner } from './dev-sessions.provisioner'
import { DevSessionsService } from './dev-sessions.service'

import type { DevSessionRecord, DevSessionState } from './dev-sessions.types'

const T0 = new Date('2026-01-01T00:00:00.000Z')
const SERVICE_ID = 'svc-1'
const ACTOR = 'user-1'

function sessionRecord(
    overrides: Partial<DevSessionRecord> = {}
): DevSessionRecord {
    return {
        id: 's1',
        serviceId: SERVICE_ID,
        projectId: 'project-1',
        environment: 'development',
        environmentSuffix: 'dev-abcd1234',
        imageTag: 'ghcr.io/acme/api-dev-dev-abcd1234',
        workloadRef: null,
        state: 'running',
        subjectUserId: ACTOR,
        tokenId: 'tok-1',
        tokenHash: 'hash',
        tokenExpiresAt: new Date(T0.getTime() + 900_000),
        tokenRevokedAt: null,
        startedAt: T0,
        lastHeartbeatAt: T0,
        expiresAt: new Date(T0.getTime() + 3_600_000),
        stoppedAt: null,
        stopReason: null,
        createdAt: T0,
        updatedAt: T0,
        ...overrides,
    }
}

function makeService(access?: DevSessionAccessShape) {
    const repository = new InMemoryDevSessionRepository()
    repository.sessions.set('s1', sessionRecord())
    let id = 0
    const accessPort: DevSessionAccessShape = access ?? {
        assertAccess: vi.fn(() => Effect.void),
    }
    const service = new DevSessionsService.live()
    const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        effect.pipe(
            Effect.provideService(
                DevSessionRepositoryPort,
                repository as unknown as DevSessionRepositoryPort['Service']
            ),
            Effect.provideService(DevSessionWorkloadProvisionerPort, {
                provision: () => Effect.succeed({ workloadRef: 'wl-s1' }),
                stopWorkload: () => Effect.void,
                getLogTail: () => Effect.succeed([]),
            }),
            Effect.provideService(DevSessionServiceResolverPort, {
                resolveService: () => Effect.succeed(null),
            } as unknown as DevSessionServiceResolverPort['Service']),
            Effect.provideService(DevSessionClockPort, {
                now: () => Effect.succeed(T0),
            } as unknown as DevSessionClockPort['Service']),
            Effect.provideService(DevSessionIdPort, {
                newId: () => Effect.succeed(`id-${String((id += 1))}`),
            } as unknown as DevSessionIdPort['Service']),
            Effect.provideService(DevSessionTokenGeneratorPort, {
                generate: () =>
                    Effect.succeed({ token: 't', tokenId: 'tok-x' }),
            } as unknown as DevSessionTokenGeneratorPort['Service']),
            Effect.provideService(DevSessionAccessPort, accessPort)
        ) as Effect.Effect<A, E>
    return {
        service,
        repository,
        accessPort,
        run: <A, E>(effect: Effect.Effect<A, E, unknown>): Promise<A> =>
            Effect.runPromise(provide(effect as never)),
        failure: async <A, E>(
            effect: Effect.Effect<A, E, unknown>
        ): Promise<unknown> => {
            const exit = await Effect.runPromise(
                Effect.exit(provide(effect as never))
            )
            if (exit._tag === 'Success') {
                throw new Error('expected failure, got success')
            }
            const { Cause } = await import('effect')
            return Cause.squash(exit.cause)
        },
    }
}

describe('dev-session history and command ledger', () => {
    it('persists redacted command/exit history and returns a bounded timeline', async () => {
        const h = makeService()
        await h.run(
            h.service.recordCommand({
                sessionId: 's1',
                actor: ACTOR,
                command: 'curl --token=super-secret https://api',
                exitCode: 0,
            })
        )
        for (let index = 0; index < 4; index += 1) {
            await h.run(
                h.service.recordCommand({
                    sessionId: 's1',
                    actor: ACTOR,
                    command: `echo ${String(index)}`,
                    exitCode: index,
                })
            )
        }
        // Add a legacy event with an unredacted reason to prove read-side redaction.
        await h.run(
            h.repository.appendEvent({
                id: 'legacy',
                sessionId: 's1',
                eventType: 'failed',
                actor: ACTOR,
                reason: 'password=hunter2 leaked',
                at: T0,
            })
        )

        const history = await h.run(
            h.service.getHistory({
                serviceId: SERVICE_ID,
                sessionId: 's1',
                actor: ACTOR,
                limit: 200,
            })
        )
        expect(history.session.id).toBe('s1')
        expect(history.events.length).toBe(11)
        expect(history.commands).toHaveLength(5)
        expect(history.commands[0]).toMatchObject({
            command: expect.stringContaining('[REDACTED]') as string,
            exitCode: 0,
        })
        expect(JSON.stringify(history)).not.toContain('super-secret')
        expect(JSON.stringify(history)).not.toContain('hunter2')
        expect(
            history.events.find((event) => event.id === 'legacy')?.reason
        ).toContain('[REDACTED]')

        const bounded = await h.run(
            h.service.getHistory({
                serviceId: SERVICE_ID,
                sessionId: 's1',
                actor: ACTOR,
                limit: 2,
            })
        )
        expect(bounded.events.length).toBeLessThanOrEqual(2)
        expect(bounded.commands.length).toBeLessThanOrEqual(2)
        expect(
            (h.accessPort.assertAccess as ReturnType<typeof vi.fn>).mock.calls
        ).toContainEqual([SERVICE_ID, ACTOR, 'read'])
    })

    it('refuses cross-service history and propagates access denials', async () => {
        const h = makeService()
        const wrong = await h.failure(
            h.service.getHistory({
                serviceId: 'other-service',
                sessionId: 's1',
                actor: ACTOR,
            })
        )
        expect(wrong).toBeInstanceOf(DevSessionRefused)
        expect((wrong as DevSessionRefused).code).toBe('dev_session_not_found')

        const denied = new Error('not a project member')
        const deniedService = makeService({
            assertAccess: () => Effect.fail(denied),
        })
        const error = await deniedService.failure(
            deniedService.service.getHistory({
                serviceId: SERVICE_ID,
                sessionId: 's1',
                actor: 'outsider',
            })
        )
        expect(error).toBe(denied)
    })
})

describe('real Docker dev-session capability probe', () => {
    const engine = (overrides: Partial<Record<string, unknown>> = {}) => ({
        ping: () => Effect.succeed(true),
        info: () => Effect.succeed({ ServerVersion: '27.0.0' }),
        containers: {
            list: () => Effect.succeed([{ Id: 'running-1', State: 'running' }]),
        },
        exec: {
            capture: () => Effect.succeed({ exitCode: 0, output: '' }),
        },
        ...overrides,
    })

    it('supports Docker only when ping, info, real exec and provisioner isolation all succeed', async () => {
        const supported = await Effect.runPromise(
            probeDockerDevSessionCapability(engine(), () =>
                Effect.succeed({ isolationSupported: true })
            )
        )
        expect(supported).toEqual({
            supported: true,
            reason: null,
            execSupported: true,
            isolationSupported: true,
        })

        const noEngine = await Effect.runPromise(
            probeDockerDevSessionCapability(
                engine({ ping: () => Effect.succeed(false) }),
                () => Effect.succeed({ isolationSupported: true })
            )
        )
        expect(noEngine.supported).toBe(false)
        expect(noEngine.reason).toContain('engine unreachable')
        expect(noEngine.reason).toContain('Manual path')

        const execFailed = await Effect.runPromise(
            probeDockerDevSessionCapability(
                engine({
                    exec: {
                        capture: () =>
                            Effect.succeed({ exitCode: 1, output: 'nope' }),
                    },
                }),
                () => Effect.succeed({ isolationSupported: true })
            )
        )
        expect(execFailed.supported).toBe(false)
        expect(execFailed.reason).toContain('exec probe failed')

        const noContainer = await Effect.runPromise(
            probeDockerDevSessionCapability(
                engine({ containers: { list: () => Effect.succeed([]) } }),
                () => Effect.succeed({ isolationSupported: true })
            )
        )
        expect(noContainer.supported).toBe(false)
        expect(noContainer.reason).toContain('no running container')

        const noIsolation = await Effect.runPromise(
            probeDockerDevSessionCapability(engine(), () =>
                Effect.succeed({
                    isolationSupported: false,
                    reason: 'provisioner not bound',
                })
            )
        )
        expect(noIsolation.supported).toBe(false)
        expect(noIsolation.reason).toContain('provisioner not bound')
    })

    it('recognizes genuinely unsupported runners and reports provisioner capability', async () => {
        expect(
            probeDevSessionCapability({
                runnerType: 'kubernetes',
                execSupported: true,
                isolationSupported: true,
            }).supported
        ).toBe(false)

        const dockerProvisioner = createRunnerDevSessionProvisioner({
            runner: {
                runnerType: 'docker',
                executeRuntime: () => Effect.fail(new Error('unused')),
            },
        })
        await expect(
            Effect.runPromise(dockerProvisioner.probeCapability!())
        ).resolves.toEqual({ isolationSupported: true })

        const nomadProvisioner = createRunnerDevSessionProvisioner({
            runner: {
                runnerType: 'nomad',
                executeRuntime: () => Effect.fail(new Error('unused')),
            },
        })
        const nomad = await Effect.runPromise(
            nomadProvisioner.probeCapability!()
        )
        expect(nomad.isolationSupported).toBe(false)
        expect(nomad.reason).toContain('nomad')
    })
})
