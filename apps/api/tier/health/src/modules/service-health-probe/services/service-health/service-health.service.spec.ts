import { Deferred, Effect, Fiber } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ServiceHealthRepository,
    type ServiceHealthCheckInsert,
    type ServiceHealthCheckRow,
    type ServiceHealthConfigRecord,
    type ServiceHealthJobRow,
    type ServiceHealthRepositoryShape,
    type ServiceHealthServiceRow,
} from '../../repositories/service-health.repository'
import {
    nextRun,
    SERVICE_HEALTH_JOB_NAME,
    SERVICE_HEALTH_RETENTION_MS,
    SERVICE_HEALTH_SWEEP_INTERVAL_MS,
} from '../../service-health.model'
import { ServiceHealthEventPort } from '../../service-health.ports'
import { StatusCheckTargets } from '../../status-check-targets/status-check-targets.service'
import {
    ServiceHealthNodeProbe,
    type ServiceHealthContainerProbeResult,
    type ServiceHealthNodeProbeShape,
} from '../service-health-node-probe.service'
import {
    ServiceHealthProbe,
    type ServiceHealthProbeResult,
    type ServiceHealthProbeShape,
} from '../service-health-probe/service-health-probe.service'
import {
    ServiceHealthTargets,
    type ServiceHealthTarget,
    type ServiceHealthTargetsShape,
} from '../service-health-targets.service'

import { ServiceHealthService } from './service-health.service'

const NOW = new Date('2026-12-08T12:00:00.000Z')
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'

function serviceRow(
    over: Partial<ServiceHealthServiceRow> = {}
): ServiceHealthServiceRow {
    return {
        id: SERVICE_ID,
        projectId: PROJECT_ID,
        name: 'web',
        port: null,
        healthCheckPath: '/health',
        healthCheckInterval: 30,
        healthCheckTimeout: 10,
        healthCheckRetries: 3,
        healthCheckMethod: 'GET',
        healthCheckScheme: 'https',
        healthCheckHost: 'app.example.com',
        healthCheckPort: null,
        healthCheckStartPeriod: 0,
        healthCheckExpectedStatus: null,
        healthCheckExpectedText: null,
        healthCheckCommand: null,
        ...over,
    }
}

function configRow(
    over: Partial<ServiceHealthConfigRecord> = {}
): ServiceHealthConfigRecord {
    return {
        serviceId: SERVICE_ID,
        enabled: true,
        alertOnFailure: true,
        alertWebhookUrl: null,
        alertEmail: null,
        checkType: 'http',
        interval: 60,
        timeout: 30,
        retries: 3,
        startPeriod: 60,
        ...over,
    }
}

function jobRow(over: Partial<ServiceHealthJobRow> = {}): ServiceHealthJobRow {
    return {
        name: SERVICE_HEALTH_JOB_NAME,
        cronExpression: '* * * * *',
        enabled: true,
        batchSize: 10,
        timeout: 300,
        lastRun: null,
        nextRun: null,
        runCount: 0,
        ...over,
    }
}

function repository(
    overrides: Partial<ServiceHealthRepositoryShape> = {}
): ServiceHealthRepositoryShape {
    return {
        listActiveServices: () => Effect.succeed([serviceRow()]),
        listConfigs: () => Effect.succeed(new Map()),
        latestChecks: () => Effect.succeed(new Map()),
        latestEnvironments: () => Effect.succeed(new Map()),
        insertCheck: (row: ServiceHealthCheckInsert) =>
            Effect.succeed({
                id: 'check-1',
                createdAt: NOW,
                ...row,
            } satisfies ServiceHealthCheckRow),
        ensureConfig: () => Effect.void,
        job: () => Effect.succeed(jobRow()),
        ensureJob: () => Effect.succeed(jobRow()),
        recordRun: (_name: string, now: Date, intervalMs: number) =>
            Effect.succeed(
                jobRow({
                    lastRun: now,
                    nextRun: nextRun(now, intervalMs),
                    runCount: 1,
                })
            ),
        pruneChecks: () => Effect.succeed(0),
        ...overrides,
    }
}

const TARGET: ServiceHealthTarget = {
    mode: 'http',
    url: 'https://app.example.com/health',
    source: 'declared',
}

const CONTAINER_TARGET: ServiceHealthTarget = {
    mode: 'container',
    probe: 'health',
    command: null,
    url: null,
    source: 'container',
}

function targets(
    map: ReadonlyMap<string, ServiceHealthTarget> = new Map([
        [SERVICE_ID, TARGET],
    ])
): ServiceHealthTargetsShape {
    return { resolve: () => Effect.succeed(map) }
}

const UNHEALTHY: ServiceHealthProbeResult = {
    healthy: false,
    statusCode: 503,
    latencyMs: 80,
    message: 'expected 200, got 503',
}

const HEALTHY: ServiceHealthProbeResult = {
    healthy: true,
    statusCode: 200,
    latencyMs: 40,
    message: 'status 200',
}

function probe(result: ServiceHealthProbeResult = UNHEALTHY) {
    return { probe: vi.fn(() => Effect.succeed(result)) }
}

const CONTAINER_HEALTHY: ServiceHealthContainerProbeResult = {
    found: true,
    nodeId: 'node-agent-a',
    container: 'platform-web.1',
    healthy: true,
    status: 'healthy',
    message: 'docker healthcheck healthy',
    latencyMs: 30,
    httpStatus: null,
    exitCode: 0,
}

function nodeProbe(
    result: ServiceHealthContainerProbeResult = CONTAINER_HEALTHY
): ServiceHealthNodeProbeShape {
    return { probe: vi.fn(() => Effect.succeed(result)) }
}

type EventPortShape = {
    readonly enqueue: (input: {
        readonly topic: string
        readonly payload: Record<string, unknown>
    }) => Effect.Effect<void, unknown>
}

function events() {
    const enqueued: { topic: string; payload: Record<string, unknown> }[] = []
    return {
        enqueue: vi.fn(
            (input: { topic: string; payload: Record<string, unknown> }) =>
                Effect.sync(() => {
                    enqueued.push(input)
                })
        ),
        enqueued,
    }
}

interface Fakes {
    readonly repository: ServiceHealthRepositoryShape
    readonly targets?: ServiceHealthTargetsShape
    readonly probe?: ServiceHealthProbeShape
    readonly nodeProbe?: ServiceHealthNodeProbeShape
    readonly events?: EventPortShape
}

function withFakes<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    fakes: Fakes
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(ServiceHealthRepository, fakes.repository),
        Effect.provideService(ServiceHealthTargets, fakes.targets ?? targets()),
        Effect.provideService(ServiceHealthProbe, fakes.probe ?? probe()),
        Effect.provideService(
            ServiceHealthNodeProbe,
            fakes.nodeProbe ?? nodeProbe()
        ),
        Effect.provideService(
            ServiceHealthEventPort,
            fakes.events ?? { enqueue: () => Effect.void }
        ),
        Effect.provideService(DatabasePort, { db: {} as never }),
        Effect.provideService(StatusCheckTargets, {} as never)
    ) as Effect.Effect<A, E>
}

function run<A, E>(
    service: InstanceType<typeof ServiceHealthService.live>,
    fakes: Fakes
): Promise<A> {
    return Effect.runPromise(
        withFakes(service.runOnce(), fakes) as Effect.Effect<A, E>
    )
}

describe('ServiceHealthService.runOnce rows', () => {
    it('persists one unhealthy row with latency, httpStatus and no body', async () => {
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const ensureConfig = vi.fn(() => Effect.void)
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({ insertCheck, ensureConfig }),
            probe: probe(UNHEALTHY),
        })

        expect(ensureConfig).toHaveBeenCalledTimes(1)
        expect(ensureConfig).toHaveBeenCalledWith(serviceRow(), NOW)
        expect(insertCheck).toHaveBeenCalledTimes(1)
        expect(insertCheck.mock.calls[0]?.[0]).toMatchObject({
            serviceId: SERVICE_ID,
            environmentId: null,
            status: 'unhealthy',
            message: 'expected 200, got 503',
            details: { httpStatus: 503, target: 'declared' },
            responseTime: 80,
            checkType: 'http',
            checkedAt: NOW,
        })
        const stored = insertCheck.mock.calls[0]![0]
        expect(stored.checkConfig).toMatchObject({
            kind: 'http',
            path: '/health',
            method: 'GET',
            host: 'app.example.com',
        })
        expect(stored).not.toHaveProperty('body')
        expect(JSON.stringify(stored)).not.toContain('SECRET')
    })

    it('persists a healthy verdict', async () => {
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({ insertCheck }),
            probe: probe(HEALTHY),
        })
        expect(insertCheck.mock.calls[0]?.[0]).toMatchObject({
            status: 'healthy',
            responseTime: 40,
            details: { httpStatus: 200, target: 'declared' },
        })
    })

    it('attributes a check to the newest successful deployment environment', async () => {
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                insertCheck,
                latestEnvironments: () =>
                    Effect.succeed(
                        new Map([
                            [
                                SERVICE_ID,
                                {
                                    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
                                    name: 'production',
                                },
                            ],
                        ])
                    ),
            }),
            probe: probe(HEALTHY),
        })
        expect(insertCheck.mock.calls[0]?.[0]).toMatchObject({
            environmentId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            status: 'healthy',
        })
    })

    it('runs a private service through the node-agent and stores a docker row', async () => {
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const containerProbe = nodeProbe()
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                insertCheck,
                latestEnvironments: () =>
                    Effect.succeed(
                        new Map([
                            [
                                SERVICE_ID,
                                {
                                    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
                                    name: 'production',
                                },
                            ],
                        ])
                    ),
            }),
            targets: targets(new Map([[SERVICE_ID, CONTAINER_TARGET]])),
            nodeProbe: containerProbe,
        })
        expect(containerProbe.probe).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: SERVICE_ID,
                environment: 'production',
                probe: 'health',
            })
        )
        expect(insertCheck.mock.calls[0]?.[0]).toMatchObject({
            environmentId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            status: 'healthy',
            checkType: 'docker',
            details: {
                target: 'container',
                probe: 'health',
                nodeId: 'node-agent-a',
                container: 'platform-web.1',
            },
        })
    })

    it('writes no row when no node reports the private service container', async () => {
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({ insertCheck }),
            targets: targets(new Map([[SERVICE_ID, CONTAINER_TARGET]])),
            nodeProbe: nodeProbe({
                ...CONTAINER_HEALTHY,
                found: false,
                healthy: false,
                status: 'unknown',
                message: 'no container',
                latencyMs: null,
            }),
        })
        expect(insertCheck).not.toHaveBeenCalled()
    })

    it('prunes checks older than 30 days', async () => {
        const pruneChecks = vi.fn(() => Effect.succeed(3))
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({ pruneChecks }),
        })
        expect(pruneChecks).toHaveBeenCalledTimes(1)
        expect(pruneChecks).toHaveBeenCalledWith(
            new Date(NOW.getTime() - SERVICE_HEALTH_RETENTION_MS)
        )
    })

    it('records the sweep in the durable job ledger', async () => {
        const recordRun = vi.fn(
            (_name: string, now: Date, _intervalMs: number) =>
                Effect.succeed(jobRow({ lastRun: now, runCount: 1 }))
        )
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, { repository: repository({ recordRun }) })
        expect(recordRun).toHaveBeenCalledTimes(1)
        expect(recordRun).toHaveBeenCalledWith(
            SERVICE_HEALTH_JOB_NAME,
            NOW,
            SERVICE_HEALTH_SWEEP_INTERVAL_MS
        )
    })

    it('does nothing at all when the ledger row is disabled', async () => {
        const listActiveServices = vi.fn(() => Effect.succeed([serviceRow()]))
        const recordRun = vi.fn(() => Effect.succeed(jobRow()))
        const probeSpy = probe()
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                job: () => Effect.succeed(jobRow({ enabled: false })),
                listActiveServices,
                recordRun,
            }),
            probe: probeSpy,
        })
        expect(listActiveServices).not.toHaveBeenCalled()
        expect(recordRun).not.toHaveBeenCalled()
        expect(probeSpy.probe).not.toHaveBeenCalled()
    })
})

describe('ServiceHealthService transition alerts', () => {
    it('emits service.down on the first unhealthy observation', async () => {
        const eventPort = events()
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository(),
            events: eventPort,
            probe: probe(UNHEALTHY),
        })

        expect(eventPort.enqueued).toHaveLength(1)
        expect(eventPort.enqueued[0]).toMatchObject({
            topic: 'service.down',
            payload: {
                aggregateType: 'service',
                aggregateId: SERVICE_ID,
                eventType: 'service.down',
                version: '1',
                occurredAt: NOW.toISOString(),
                payload: {
                    serviceId: SERVICE_ID,
                    projectId: PROJECT_ID,
                    service: 'web',
                    status: 'unhealthy',
                    checkedAt: NOW.toISOString(),
                    httpStatus: 503,
                    latencyMs: 80,
                    alertConfig: {
                        alertOnFailure: true,
                        alertWebhookUrl: null,
                        alertEmail: null,
                    },
                },
            },
        })
        // No response body or secret may travel with the event.
        const serialized = JSON.stringify(eventPort.enqueued)
        expect(serialized).not.toContain('SECRET')
    })

    it('carries the config row alert fields on the event', async () => {
        const eventPort = events()
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                listConfigs: () =>
                    Effect.succeed(
                        new Map([
                            [
                                SERVICE_ID,
                                configRow({
                                    alertWebhookUrl:
                                        'https://hooks.example.com/health',
                                    alertEmail: 'ops@example.com',
                                }),
                            ],
                        ])
                    ),
            }),
            events: eventPort,
            probe: probe(UNHEALTHY),
        })

        expect(eventPort.enqueued).toHaveLength(1)
        expect(eventPort.enqueued[0]?.payload.payload).toMatchObject({
            alertConfig: {
                alertOnFailure: true,
                alertWebhookUrl: 'https://hooks.example.com/health',
                alertEmail: 'ops@example.com',
            },
        })
    })

    it('does not repeat service.down while the service stays unhealthy', async () => {
        const eventPort = events()
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                latestChecks: () =>
                    Effect.succeed(
                        new Map([
                            [
                                SERVICE_ID,
                                {
                                    status: 'unhealthy' as const,
                                    checkedAt: NOW,
                                },
                            ],
                        ])
                    ),
            }),
            events: eventPort,
            probe: probe(UNHEALTHY),
        })
        expect(eventPort.enqueued).toHaveLength(0)
    })

    it('emits service.up only after an unhealthy observation', async () => {
        const eventPort = events()
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                latestChecks: () =>
                    Effect.succeed(
                        new Map([
                            [
                                SERVICE_ID,
                                {
                                    status: 'unhealthy' as const,
                                    checkedAt: NOW,
                                },
                            ],
                        ])
                    ),
            }),
            events: eventPort,
            probe: probe(HEALTHY),
        })
        expect(eventPort.enqueued).toHaveLength(1)
        expect(eventPort.enqueued[0]).toMatchObject({
            topic: 'service.up',
            payload: {
                aggregateId: SERVICE_ID,
                eventType: 'service.up',
                payload: { status: 'healthy', httpStatus: 200 },
            },
        })
    })

    it('stays silent when the config disables alerts, while still writing the row', async () => {
        const eventPort = events()
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                insertCheck,
                listConfigs: () =>
                    Effect.succeed(
                        new Map([
                            [SERVICE_ID, configRow({ alertOnFailure: false })],
                        ])
                    ),
            }),
            events: eventPort,
            probe: probe(UNHEALTHY),
        })
        expect(insertCheck).toHaveBeenCalledTimes(1)
        expect(eventPort.enqueued).toHaveLength(0)
    })

    it('skips a service whose config row is disabled', async () => {
        const eventPort = events()
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const probeSpy = probe()
        const recordRun = vi.fn(() => Effect.succeed(jobRow()))
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                insertCheck,
                recordRun,
                listConfigs: () =>
                    Effect.succeed(
                        new Map([[SERVICE_ID, configRow({ enabled: false })]])
                    ),
            }),
            events: eventPort,
            probe: probeSpy,
        })
        expect(probeSpy.probe).not.toHaveBeenCalled()
        expect(insertCheck).not.toHaveBeenCalled()
        expect(eventPort.enqueued).toHaveLength(0)
        expect(recordRun).toHaveBeenCalledTimes(1)
    })
})

describe('ServiceHealthService skipping', () => {
    it('runs a command declaration through the node-agent instead of skipping it', async () => {
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const probeSpy = probe()
        const nodeProbeSpy = nodeProbe()
        const resolve = vi.fn(() =>
            Effect.succeed(
                new Map([
                    [
                        SERVICE_ID,
                        {
                            mode: 'container' as const,
                            probe: 'command' as const,
                            command: 'curl -f http://localhost',
                            url: null,
                            source: 'container' as const,
                        },
                    ],
                ])
            )
        )
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                insertCheck,
                listActiveServices: () =>
                    Effect.succeed([
                        serviceRow({
                            healthCheckCommand: 'curl -f http://localhost',
                        }),
                    ]),
            }),
            targets: { resolve },
            probe: probeSpy,
            nodeProbe: nodeProbeSpy,
        })
        expect(nodeProbeSpy.probe).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: SERVICE_ID,
                probe: 'command',
                command: 'curl -f http://localhost',
            })
        )
        expect(probeSpy.probe).not.toHaveBeenCalled()
        expect(insertCheck).toHaveBeenCalledWith(
            expect.objectContaining({ checkType: 'command' })
        )
    })

    it('writes no row when no public target resolves', async () => {
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const probeSpy = probe()
        const service = new ServiceHealthService.live(() => NOW)
        await run(service, {
            repository: repository({
                insertCheck,
                listActiveServices: () =>
                    Effect.succeed([
                        serviceRow({
                            healthCheckHost: '127.0.0.1',
                            healthCheckScheme: 'http',
                        }),
                    ]),
            }),
            targets: targets(new Map()),
            probe: probeSpy,
        })
        expect(probeSpy.probe).not.toHaveBeenCalled()
        expect(insertCheck).not.toHaveBeenCalled()
    })
})

describe('ServiceHealthService single flight', () => {
    it('skips a second overlapping sweep', async () => {
        const gate = Effect.runSync(Deferred.make<number>())
        const started = Effect.runSync(Deferred.make<number>())
        const insertCheck = vi.fn((row: ServiceHealthCheckInsert) =>
            Effect.succeed({ id: 'check-1', createdAt: NOW, ...row })
        )
        const probeSpy: ServiceHealthProbeShape = {
            probe: () =>
                Effect.gen(function* () {
                    yield* Deferred.succeed(started, 0)
                    yield* Deferred.await(gate)
                    return UNHEALTHY
                }),
        }
        const service = new ServiceHealthService.live(() => NOW)
        const fakes: Fakes = {
            repository: repository({ insertCheck }),
            events: events(),
            probe: probeSpy,
        }

        const first = Effect.runFork(withFakes(service.runOnce(), fakes))
        await Effect.runPromise(Deferred.await(started))

        // The first sweep is parked inside the probe; the second call must return
        // without touching the repository a second time.
        await Effect.runPromise(withFakes(service.runOnce(), fakes))
        expect(insertCheck).not.toHaveBeenCalled()

        await Effect.runPromise(Deferred.succeed(gate, 0))
        await Effect.runPromise(Fiber.join(first))
        expect(insertCheck).toHaveBeenCalledTimes(1)
    })
})
