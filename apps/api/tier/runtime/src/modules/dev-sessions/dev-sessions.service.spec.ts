import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { probeDevSessionCapability } from '../runners/dev-session-capability'

import { hashDevSessionToken } from './dev-session-token'
import {
    DevSessionInvalid,
    DevSessionProvisioningFailed,
    DevSessionRefused,
} from './dev-sessions.errors'
import { InMemoryDevSessionRepository } from './dev-sessions.in-memory'
import {
    allowAllDevSessionAccess,
    DevSessionAccessPort,
    DevSessionClockPort,
    DevSessionIdPort,
    DevSessionRepositoryPort,
    DevSessionRunnerProbePort,
    DevSessionServiceResolverPort,
    DevSessionTokenGeneratorPort,
    DevSessionWorkloadProvisionerPort,
    type DevSessionAccessShape,
    type DevSessionWorkloadProvisionerShape,
    type ProvisionDevWorkloadInput,
} from './dev-sessions.ports'
import { DevSessionsService } from './dev-sessions.service'
import {
    DEV_SESSION_HEARTBEAT_TIMEOUT_MS,
    DEV_SESSION_SESSION_TTL_MS,
    DEV_SESSION_TOKEN_TTL_MS,
    type ServiceEnvironmentCapability,
} from './dev-sessions.types'

const T0 = new Date('2026-01-01T00:00:00.000Z')
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR = 'user-1'

function capabilityRow(
    overrides: Partial<ServiceEnvironmentCapability> = {}
): ServiceEnvironmentCapability {
    return {
        serviceId: SERVICE_ID,
        environment: 'development',
        kind: 'development',
        enabled: true,
        allowDeployment: false,
        allowPreview: true,
        allowDevSession: true,
        enabledBy: 'admin-1',
        enabledAt: T0,
        updatedBy: 'admin-1',
        updatedAt: T0,
        ...overrides,
    }
}

type MakeOptions = {
    readonly capability?: ServiceEnvironmentCapability | null
    readonly probeSupported?: boolean
    readonly provisionFails?: boolean
    readonly serviceFound?: boolean
    readonly access?: DevSessionAccessShape
    readonly logTail?: readonly string[]
}

function makeService(options: MakeOptions = {}) {
    const repository = new InMemoryDevSessionRepository()
    if (options.capability !== null) {
        repository.capabilities.set(
            `${SERVICE_ID}::development`,
            options.capability ?? capabilityRow()
        )
    }
    let nowMs = T0.getTime()
    let idCounter = 0
    let tokenCounter = 0

    const provisionInputs: ProvisionDevWorkloadInput[] = []
    const stoppedWorkloads: string[] = []
    const provisioner: DevSessionWorkloadProvisionerShape = {
        provision: (input) => {
            provisionInputs.push(input)
            return options.provisionFails === true
                ? Effect.fail(new Error('docker daemon unreachable'))
                : Effect.succeed({ workloadRef: `wl-${input.sessionId}` })
        },
        stopWorkload: (workloadRef) =>
            Effect.sync(() => {
                stoppedWorkloads.push(workloadRef)
            }),
        getLogTail: () => Effect.succeed(options.logTail ?? ['dev boot ok']),
    }

    const service = new DevSessionsService.live()
    const provide = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            DevSessionsService['Service'] extends never ? never : unknown
        >
    ): Effect.Effect<A, E> =>
        effect.pipe(
            Effect.provideService(
                DevSessionRepositoryPort,
                repository as unknown as DevSessionRepositoryPort['Service']
            ),
            Effect.provideService(
                DevSessionWorkloadProvisionerPort,
                provisioner as unknown as DevSessionWorkloadProvisionerPort['Service']
            ),
            Effect.provideService(DevSessionServiceResolverPort, {
                resolveService: () =>
                    Effect.succeed(
                        options.serviceFound === false
                            ? null
                            : {
                                  projectId: 'project-1',
                                  baseImageTag: 'ghcr.io/acme/api',
                              }
                    ),
            } as unknown as DevSessionServiceResolverPort['Service']),
            Effect.provideService(DevSessionRunnerProbePort, {
                probe: () =>
                    Effect.succeed(
                        probeDevSessionCapability(
                            options.probeSupported === false
                                ? { runnerType: 'docker' }
                                : {
                                      runnerType: 'docker',
                                      execSupported: true,
                                      isolationSupported: true,
                                  }
                        )
                    ),
            } as unknown as DevSessionRunnerProbePort['Service']),
            Effect.provideService(DevSessionClockPort, {
                now: () => Effect.succeed(new Date(nowMs)),
            } as unknown as DevSessionClockPort['Service']),
            Effect.provideService(DevSessionIdPort, {
                newId: () => Effect.succeed(`id-${(idCounter += 1)}`),
            } as unknown as DevSessionIdPort['Service']),
            Effect.provideService(DevSessionTokenGeneratorPort, {
                generate: () => {
                    tokenCounter += 1
                    return Effect.succeed({
                        token: `token-${tokenCounter}`,
                        tokenId: `tok-${tokenCounter}`,
                    })
                },
            } as unknown as DevSessionTokenGeneratorPort['Service']),
            Effect.provideService(
                DevSessionAccessPort,
                (options.access ??
                    allowAllDevSessionAccess) as unknown as DevSessionAccessPort['Service']
            )
        ) as Effect.Effect<A, E>

    const run = <A, E>(effect: Effect.Effect<A, E, unknown>): Promise<A> =>
        Effect.runPromise(provide(effect as never) as Effect.Effect<A, E>)
    const exit = async <A, E>(
        effect: Effect.Effect<A, E, unknown>
    ): Promise<Exit.Exit<A, E>> =>
        Effect.runPromise(
            Effect.exit(provide(effect as never) as Effect.Effect<A, E>)
        )
    const failure = async <A, E>(
        effect: Effect.Effect<A, E, unknown>
    ): Promise<E> => {
        const result = await exit(effect)
        if (Exit.isSuccess(result)) {
            throw new Error('expected failure, got success')
        }
        return Cause.squash(result.cause) as E
    }

    return {
        service,
        repository,
        provisionInputs,
        stoppedWorkloads,
        run,
        failure,
        setNow: (date: Date) => {
            nowMs = date.getTime()
        },
        advance: (ms: number) => {
            nowMs += ms
        },
    }
}

const start = (h: ReturnType<typeof makeService>) =>
    h.service.start({ serviceId: SERVICE_ID, actor: ACTOR })

describe('dev session start', () => {
    it('fresh start provisions an isolated workload, stores only the token hash, and reveals the token once', async () => {
        const h = makeService()
        const answer = await h.run(start(h))

        expect(answer.alreadyRunning).toBe(false)
        expect(answer.token).toBe('token-1')
        expect(answer.tokenExpiresAt).toBe(
            new Date(T0.getTime() + DEV_SESSION_TOKEN_TTL_MS).toISOString()
        )
        expect(answer.session.state).toBe('running')
        expect(answer.session.environment).toBe('development')
        expect(answer.session.environmentSuffix).toMatch(/^dev-/)
        expect(answer.session.imageTag).toBe(
            `ghcr.io/acme/api-dev-${answer.session.environmentSuffix}`
        )
        expect(answer.session.logTail).toEqual(['dev boot ok'])
        expect(JSON.stringify(answer.session)).not.toContain('token-1')
        expect(JSON.stringify(answer.session)).not.toContain('tokenHash')

        expect(h.provisionInputs).toHaveLength(1)
        expect(h.provisionInputs[0]).toMatchObject({
            serviceId: SERVICE_ID,
            projectId: 'project-1',
            environmentSuffix: answer.session.environmentSuffix,
            imageTag: answer.session.imageTag,
            noProductionTraffic: true,
        })

        const stored = h.repository.sessions.get(answer.session.id)
        expect(stored?.tokenHash).toBe(hashDevSessionToken('token-1'))
        expect(stored?.tokenHash).not.toBe('token-1')
        expect(stored?.expiresAt.getTime()).toBe(
            T0.getTime() + DEV_SESSION_SESSION_TTL_MS
        )

        const events = await h.run(h.repository.listEvents(answer.session.id))
        expect(events.map((event) => event.eventType)).toEqual([
            'requested',
            'provisioning_started',
            'token_issued',
            'running',
        ])
    })

    it('second start returns the live session with token=null and does not provision again', async () => {
        const h = makeService()
        const first = await h.run(start(h))
        const second = await h.run(start(h))

        expect(second.alreadyRunning).toBe(true)
        expect(second.token).toBeNull()
        expect(second.session.id).toBe(first.session.id)
        expect(h.provisionInputs).toHaveLength(1)
    })

    it('refuses development_not_enabled when there is no capability row', async () => {
        const h = makeService({ capability: null })
        const error = await h.failure(start(h))
        expect(error).toBeInstanceOf(DevSessionRefused)
        expect((error as DevSessionRefused).code).toBe(
            'development_not_enabled'
        )
        expect(h.provisionInputs).toHaveLength(0)
    })

    it('refuses development_not_enabled when disabled, and when allowDevSession=false', async () => {
        for (const capability of [
            capabilityRow({ enabled: false }),
            capabilityRow({ allowDevSession: false }),
        ]) {
            const h = makeService({ capability })
            const error = await h.failure(start(h))
            expect((error as DevSessionRefused).code).toBe(
                'development_not_enabled'
            )
            expect(h.provisionInputs).toHaveLength(0)
        }
    })

    it('refuses dev_sessions_unsupported with the probe reason when the runner lacks facts', async () => {
        const h = makeService({ probeSupported: false })
        const error = await h.failure(start(h))
        expect(error).toBeInstanceOf(DevSessionRefused)
        expect((error as DevSessionRefused).code).toBe(
            'dev_sessions_unsupported'
        )
        expect((error as DevSessionRefused).reason).toContain('missing fact')
        expect((error as DevSessionRefused).reason).toContain('Manual path')
        expect(h.provisionInputs).toHaveLength(0)
        expect(h.repository.sessions.size).toBe(0)
    })

    it('refuses service_not_found when the service cannot be resolved', async () => {
        const h = makeService({ serviceFound: false })
        const error = await h.failure(start(h))
        expect((error as DevSessionRefused).code).toBe('service_not_found')
        expect(h.provisionInputs).toHaveLength(0)
    })

    it('leaves the session failed with a ledger event and a typed error when provisioning throws', async () => {
        const h = makeService({ provisionFails: true })
        const error = await h.failure(start(h))
        expect(error).toBeInstanceOf(DevSessionProvisioningFailed)
        expect((error as DevSessionProvisioningFailed).reason).toContain(
            'docker daemon unreachable'
        )
        const [stored] = [...h.repository.sessions.values()]
        expect(stored?.state).toBe('failed')
        const events = h.repository.events.filter(
            (event) => event.sessionId === stored?.id
        )
        expect(events.map((event) => event.eventType)).toContain(
            'provisioning_failed'
        )
    })

    it('propagates an access denial instead of starting', async () => {
        const denied = vi.fn(() => Effect.fail(new Error('no project role')))
        const h = makeService({
            access: {
                assertAccess: denied,
            } as unknown as DevSessionAccessShape,
        })
        const error = await h.failure(start(h))
        expect(error).toBeInstanceOf(Error)
        expect((error as Error).message).toBe('no project role')
        expect(h.repository.sessions.size).toBe(0)
    })
})

describe('heartbeat', () => {
    it('slides the token expiry and records lastHeartbeatAt', async () => {
        const h = makeService()
        const started = await h.run(start(h))
        h.advance(10 * 60 * 1000)
        const answer = await h.run(
            h.service.heartbeat({
                sessionId: started.session.id,
                token: 'token-1',
                actor: ACTOR,
            })
        )
        const expected = new Date(
            T0.getTime() + 10 * 60 * 1000 + DEV_SESSION_TOKEN_TTL_MS
        )
        expect(answer.tokenExpiresAt).toBe(expected.toISOString())
        expect(answer.session.lastHeartbeatAt).toBe(
            new Date(T0.getTime() + 10 * 60 * 1000).toISOString()
        )
        expect(answer.session.state).toBe('running')
        const events = h.repository.events.filter(
            (event) => event.sessionId === started.session.id
        )
        expect(events.map((event) => event.eventType)).toContain('heartbeat')
    })

    it('refuses a wrong token and a scope-mismatched actor as revoked', async () => {
        const h = makeService()
        const started = await h.run(start(h))
        const wrong = await h.failure(
            h.service.heartbeat({
                sessionId: started.session.id,
                token: 'not-the-token',
                actor: ACTOR,
            })
        )
        expect((wrong as DevSessionRefused).code).toBe(
            'dev_session_token_revoked'
        )
        const stranger = await h.failure(
            h.service.heartbeat({
                sessionId: started.session.id,
                token: 'token-1',
                actor: 'another-user',
            })
        )
        expect((stranger as DevSessionRefused).code).toBe(
            'dev_session_token_revoked'
        )
    })

    it('refuses an expired token without renewing it', async () => {
        const h = makeService()
        const started = await h.run(start(h))
        h.advance(DEV_SESSION_TOKEN_TTL_MS + 1)
        const error = await h.failure(
            h.service.heartbeat({
                sessionId: started.session.id,
                token: 'token-1',
                actor: ACTOR,
            })
        )
        expect((error as DevSessionRefused).code).toBe(
            'dev_session_token_expired'
        )
        const stored = h.repository.sessions.get(started.session.id)
        expect(stored?.state).toBe('running')
        expect(stored?.tokenExpiresAt.getTime()).toBe(
            T0.getTime() + DEV_SESSION_TOKEN_TTL_MS
        )
    })

    it('refuses a revoked token after stop, and unknown sessions as not found', async () => {
        const h = makeService()
        const started = await h.run(start(h))
        await h.run(h.service.stop({ serviceId: SERVICE_ID, actor: ACTOR }))
        const revoked = await h.failure(
            h.service.heartbeat({
                sessionId: started.session.id,
                token: 'token-1',
                actor: ACTOR,
            })
        )
        expect((revoked as DevSessionRefused).code).toBe(
            'dev_session_token_revoked'
        )
        const missing = await h.failure(
            h.service.heartbeat({
                sessionId: 'no-such-session',
                token: 'token-1',
                actor: ACTOR,
            })
        )
        expect((missing as DevSessionRefused).code).toBe(
            'dev_session_not_found'
        )
    })

    it('reaps the session when both token and session clocks have run out', async () => {
        const h = makeService()
        const started = await h.run(start(h))
        h.advance(DEV_SESSION_SESSION_TTL_MS + 1000)
        const error = await h.failure(
            h.service.heartbeat({
                sessionId: started.session.id,
                token: 'token-1',
                actor: ACTOR,
            })
        )
        expect((error as DevSessionRefused).code).toBe(
            'dev_session_token_expired'
        )
        const stored = h.repository.sessions.get(started.session.id)
        expect(stored?.state).toBe('expired')
        expect(stored?.stopReason).toBe('ttl_expired')
        expect(h.stoppedWorkloads).toEqual([`wl-${started.session.id}`])
    })
})

describe('stop', () => {
    it('tears down, revokes and ledgers stopping → stopped → token_revoked', async () => {
        const h = makeService()
        const started = await h.run(start(h))
        const stopped = await h.run(
            h.service.stop({ serviceId: SERVICE_ID, actor: ACTOR })
        )
        expect(stopped.state).toBe('stopped')
        expect(stopped.stopReason).toBe('explicit')
        expect(stopped.tokenRevokedAt).not.toBeNull()
        expect(h.stoppedWorkloads).toEqual([`wl-${started.session.id}`])
        const tail = h.repository.events
            .filter((event) => event.sessionId === started.session.id)
            .map((event) => event.eventType)
            .slice(-3)
        expect(tail).toEqual(['stopping', 'stopped', 'token_revoked'])
    })

    it('is idempotent: re-stopping a stopped session returns it unchanged with no new events', async () => {
        const h = makeService()
        const started = await h.run(start(h))
        const first = await h.run(
            h.service.stop({ sessionId: started.session.id, actor: ACTOR })
        )
        const eventCount = h.repository.events.length
        const second = await h.run(
            h.service.stop({ sessionId: started.session.id, actor: ACTOR })
        )
        expect(second).toEqual(first)
        expect(h.repository.events.length).toBe(eventCount)
        expect(h.stoppedWorkloads).toHaveLength(1)
    })

    it('refuses dev_session_not_found when no session exists', async () => {
        const h = makeService()
        const error = await h.failure(
            h.service.stop({ serviceId: SERVICE_ID, actor: ACTOR })
        )
        expect((error as DevSessionRefused).code).toBe('dev_session_not_found')
    })
})

describe('reapExpired', () => {
    it('reaps by session TTL: exactly at TTL is not reaped, past TTL is', async () => {
        const h = makeService()
        const started = await h.run(start(h))
        // Fresh heartbeat near the TTL so only the TTL clock can reap. (A real
        // heartbeat there would need the sliding token renewed along the way;
        // the repository is the fake, so set the heartbeat stamp directly.)
        await h.run(
            h.repository.update(started.session.id, {
                lastHeartbeatAt: new Date(
                    T0.getTime() + DEV_SESSION_SESSION_TTL_MS - 30_000
                ),
            })
        )
        const atTtl = await h.run(
            h.service.reapExpired(
                new Date(T0.getTime() + DEV_SESSION_SESSION_TTL_MS)
            )
        )
        expect(atTtl.reaped).toEqual([])
        const past = await h.run(
            h.service.reapExpired(
                new Date(T0.getTime() + DEV_SESSION_SESSION_TTL_MS + 1)
            )
        )
        expect(past.reaped).toEqual([started.session.id])
        const stored = h.repository.sessions.get(started.session.id)
        expect(stored?.state).toBe('expired')
        expect(stored?.stopReason).toBe('ttl_expired')
        expect(stored?.tokenRevokedAt).not.toBeNull()
        const again = await h.run(
            h.service.reapExpired(
                new Date(T0.getTime() + DEV_SESSION_SESSION_TTL_MS + 2)
            )
        )
        expect(again.reaped).toEqual([])
    })

    it('reaps by missed heartbeat: exactly at the timeout is not reaped, past it is', async () => {
        const h = makeService()
        const started = await h.run(start(h))
        // Keep the token/session clocks out of the way: only heartbeat age matters.
        const atTimeout = await h.run(
            h.service.reapExpired(
                new Date(T0.getTime() + DEV_SESSION_HEARTBEAT_TIMEOUT_MS)
            )
        )
        expect(atTimeout.reaped).toEqual([])
        const past = await h.run(
            h.service.reapExpired(
                new Date(T0.getTime() + DEV_SESSION_HEARTBEAT_TIMEOUT_MS + 1)
            )
        )
        expect(past.reaped).toEqual([started.session.id])
        const stored = h.repository.sessions.get(started.session.id)
        expect(stored?.stopReason).toBe('heartbeat_missed')
        expect(h.stoppedWorkloads).toEqual([`wl-${started.session.id}`])
    })
})

describe('getCurrent', () => {
    it('returns the live session, then null after stop and after clock expiry', async () => {
        const h = makeService()
        expect(await h.run(h.service.getCurrent(SERVICE_ID))).toBeNull()
        const started = await h.run(start(h))
        expect((await h.run(h.service.getCurrent(SERVICE_ID)))?.id).toBe(
            started.session.id
        )
        await h.run(h.service.stop({ serviceId: SERVICE_ID, actor: ACTOR }))
        expect(await h.run(h.service.getCurrent(SERVICE_ID))).toBeNull()

        const h2 = makeService()
        await h2.run(start(h2))
        h2.advance(DEV_SESSION_SESSION_TTL_MS + 1)
        expect(await h2.run(h2.service.getCurrent(SERVICE_ID))).toBeNull()
    })
})

describe('capabilities', () => {
    const prodInput = {
        serviceId: SERVICE_ID,
        environment: 'production',
        kind: 'standard',
        enabled: true,
        allowDeployment: true,
        allowPreview: false,
        allowDevSession: false,
    }

    it('records enabledBy/enabledAt on the false→true transition and updatedBy always', async () => {
        const h = makeService({ capability: null })
        const on = await h.run(
            h.service.setServiceEnvironmentCapability({
                capability: { ...prodInput, enabled: true },
                actor: 'admin-1',
            })
        )
        expect(on.enabledBy).toBe('admin-1')
        expect(on.enabledAt).toBe(T0.toISOString())
        expect(on.updatedBy).toBe('admin-1')

        h.advance(60_000)
        const again = await h.run(
            h.service.setServiceEnvironmentCapability({
                capability: { ...prodInput, enabled: true },
                actor: 'admin-2',
            })
        )
        expect(again.enabledBy).toBe('admin-1')
        expect(again.enabledAt).toBe(T0.toISOString())
        expect(again.updatedBy).toBe('admin-2')
        expect(again.updatedAt).toBe(
            new Date(T0.getTime() + 60_000).toISOString()
        )

        const off = await h.run(
            h.service.setServiceEnvironmentCapability({
                capability: { ...prodInput, enabled: false },
                actor: 'admin-2',
            })
        )
        expect(off.enabledBy).toBe('admin-1')

        const backOn = await h.run(
            h.service.setServiceEnvironmentCapability({
                capability: { ...prodInput, enabled: true },
                actor: 'admin-3',
            })
        )
        expect(backOn.enabledBy).toBe('admin-3')
    })

    it('stores allowDevSession with enabled=false, but start still refuses (effective = enabled && allowDevSession)', async () => {
        const h = makeService({ capability: null })
        await h.run(
            h.service.setServiceEnvironmentCapability({
                capability: {
                    serviceId: SERVICE_ID,
                    environment: 'development',
                    kind: 'development',
                    enabled: false,
                    allowDeployment: false,
                    allowPreview: true,
                    allowDevSession: true,
                },
                actor: 'admin-1',
            })
        )
        const stored = await h.run(
            h.service.getServiceEnvironmentCapability(SERVICE_ID, 'development')
        )
        expect(stored?.allowDevSession).toBe(true)
        expect(stored?.enabled).toBe(false)
        const error = await h.failure(start(h))
        expect((error as DevSessionRefused).code).toBe(
            'development_not_enabled'
        )
    })

    it('requires the development kind to be explicit', async () => {
        const h = makeService({ capability: null })
        const error = await h.failure(
            h.service.setServiceEnvironmentCapability({
                capability: {
                    serviceId: SERVICE_ID,
                    environment: 'development',
                    kind: 'standard',
                    enabled: true,
                    allowDeployment: false,
                    allowPreview: true,
                    allowDevSession: true,
                },
                actor: 'admin-1',
            })
        )
        expect(error).toBeInstanceOf(DevSessionInvalid)
    })

    it('assertCanDeploy matrix: not found / disabled / forbidden / allowed / development', async () => {
        const missing = makeService({ capability: null })
        const notFound = await missing.failure(
            missing.service.assertCanDeploy(SERVICE_ID, 'production')
        )
        expect((notFound as DevSessionRefused).code).toBe(
            'environment_not_found'
        )

        const disabled = makeService({ capability: null })
        await disabled.run(
            disabled.service.setServiceEnvironmentCapability({
                capability: { ...prodInput, enabled: false },
                actor: 'admin-1',
            })
        )
        const disabledError = await disabled.failure(
            disabled.service.assertCanDeploy(SERVICE_ID, 'production')
        )
        expect((disabledError as DevSessionRefused).code).toBe(
            'environment_forbids_deployment'
        )

        const forbidden = makeService({ capability: null })
        await forbidden.run(
            forbidden.service.setServiceEnvironmentCapability({
                capability: { ...prodInput, allowDeployment: false },
                actor: 'admin-1',
            })
        )
        const forbiddenError = await forbidden.failure(
            forbidden.service.assertCanDeploy(SERVICE_ID, 'production')
        )
        expect((forbiddenError as DevSessionRefused).code).toBe(
            'environment_forbids_deployment'
        )

        const allowed = makeService({ capability: null })
        await allowed.run(
            allowed.service.setServiceEnvironmentCapability({
                capability: prodInput,
                actor: 'admin-1',
            })
        )
        const ok = await allowed.run(
            allowed.service.assertCanDeploy(SERVICE_ID, 'production')
        )
        expect(ok.environment).toBe('production')

        const noDev = makeService({ capability: null })
        const devError = await noDev.failure(
            noDev.service.assertCanDeploy(SERVICE_ID, 'development')
        )
        expect((devError as DevSessionRefused).code).toBe(
            'development_not_enabled'
        )
    })
})
