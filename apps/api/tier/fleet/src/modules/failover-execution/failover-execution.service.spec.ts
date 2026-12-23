import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { DockerEngine } from '@deployer/docker'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { FleetDb } from '../../core/database/fleet-db'

import {
    FailoverExecutionConflictError,
    FailoverPreflightRefusedError,
} from './failover-execution.errors'
import {
    FailoverFactsPort,
    FailoverSwitchPort,
    FailoverTrafficTransport,
    type FailoverSwitchPortShape,
} from './failover-execution.ports'
import { FailoverExecutionRepository } from './failover-execution.repository'
import { FailoverExecutionService } from './failover-execution.service'
import {
    FakeFactsPort,
    FakeSwitchPort,
    FakeTrafficTransport,
    InMemoryFailoverRepository,
    availableFact,
    capabilityFailure,
    fakeDnsRoute,
    fakeEdgeRoute,
    goodFacts,
    switchUnavailable,
    unavailableFact,
} from './failover-execution.test-fakes'

const service = new FailoverExecutionService.live()

type Env<S extends FailoverSwitchPortShape = FailoverSwitchPortShape> = {
    readonly repo: InMemoryFailoverRepository
    readonly facts: FakeFactsPort
    readonly switchPort: S
    readonly trafficTransport: FakeTrafficTransport | undefined
    readonly org: string
    readonly actorId: string
}

function makeEnv<S extends FailoverSwitchPortShape = FakeSwitchPort>(
    over: Partial<{
        repo: InMemoryFailoverRepository
        facts: FakeFactsPort
        switchPort: S
        trafficTransport: FakeTrafficTransport
        org: string
        actorId: string
    }> = {}
): Env<S | FakeSwitchPort> {
    return {
        repo: over.repo ?? new InMemoryFailoverRepository(),
        facts: over.facts ?? new FakeFactsPort(),
        switchPort: over.switchPort ?? new FakeSwitchPort(),
        trafficTransport: over.trafficTransport,
        org: over.org ?? 'org-a',
        actorId: over.actorId ?? 'actor-a',
    }
}

function run<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    env: Env,
    org: string = env.org,
    actorId: string = env.actorId
): Promise<A> {
    let wrapped = effect.pipe(
        Effect.provideService(FailoverExecutionRepository, env.repo as never),
        Effect.provideService(FailoverFactsPort, env.facts as never),
        Effect.provideService(FailoverSwitchPort, env.switchPort as never),
        Effect.provideService(
            CurrentActor,
            Actor.user(actorId, 'operator', 'session-1')
        ),
        Effect.provideService(FleetDb, {} as never),
        Effect.provideService(DatabasePort, {} as never)
    )
    if (env.trafficTransport !== undefined) {
        wrapped = wrapped.pipe(
            Effect.provideService(
                FailoverTrafficTransport,
                env.trafficTransport as never
            )
        ) as never
    }
    return runWithTenant(org, () => Effect.runPromise(wrapped as never))
}

const CREATE_INPUT = {
    environmentId: '11111111-1111-4111-8111-111111111111',
    projectId: '22222222-2222-4222-8222-222222222222',
    fromRegion: 'eu-1',
    toRegion: 'us-1',
    idempotencyKey: 'create-1',
} as const

describe('failover execution preflight refusals', () => {
    it('refuses live failover with dns_switch_unavailable, dependency and manual runbook path and persists the blocked state', async () => {
        const env = makeEnv({
            switchPort: new FakeSwitchPort({
                availability: () => Effect.succeed(switchUnavailable()),
            }),
        })
        let caught: unknown = null
        try {
            await run(service.create(CREATE_INPUT), env)
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(FailoverPreflightRefusedError)
        expect(caught).toMatchObject({
            code: 'dns_switch_unavailable',
            dependency: 'global-dns-switch',
            manualPath: expect.stringContaining(
                'docs/feature-wave/B05-dr-runbook.md'
            ),
            reason: expect.stringContaining('DNS'),
        })
        const executionId = (caught as FailoverPreflightRefusedError)
            .executionId
        expect(executionId).not.toBeNull()
        const row = env.repo.executions.get(executionId ?? '')
        expect(row).toMatchObject({
            organizationId: 'org-a',
            status: 'refused',
            preflightStatus: 'refused',
            refusalCode: 'dns_switch_unavailable',
            refusalDependency: 'global-dns-switch',
            refusalManualPath: expect.stringContaining(
                'docs/feature-wave/B05-dr-runbook.md'
            ),
            mode: 'live',
            simulation: false,
        })
        const steps = await run(service.get(executionId ?? ''), env)
        expect(steps.preflight?.status).toBe('refused')
        expect(steps.steps).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    stepKey: 'preflight:dns-switch',
                    status: 'blocked',
                    refusal: expect.objectContaining({
                        code: 'dns_switch_unavailable',
                        dependency: 'global-dns-switch',
                    }),
                }),
            ])
        )
        expect(
            env.repo.audits.some(
                (audit) =>
                    audit.action === 'failover.execution.refused' &&
                    audit.organizationId === 'org-a' &&
                    audit.actorId === 'actor-a'
            )
        ).toBe(true)
        // Starting a refused execution surfaces the same typed refusal.
        await expect(
            run(
                service.start({
                    executionId: executionId ?? '',
                    idempotencyKey: 'start-refused',
                }),
                env
            )
        ).rejects.toMatchObject({
            code: 'dns_switch_unavailable',
            dependency: 'global-dns-switch',
        })
        expect(env.switchPort.switchCalls).toHaveLength(0)
    })

    it('names an unavailable fact source instead of inventing healthy values', async () => {
        const env = makeEnv({
            facts: new FakeFactsPort(
                goodFacts({
                    replication: unavailableFact(
                        'replication-lag',
                        'No replication lag source is wired.'
                    ),
                })
            ),
        })
        await expect(
            run(service.create(CREATE_INPUT), env)
        ).rejects.toMatchObject({
            code: 'replication_facts_unavailable',
            dependency: 'replication-lag',
            manualPath: expect.stringContaining('B05-dr-runbook.md'),
        })
        const row = [...env.repo.executions.values()][0]
        expect(row).toMatchObject({
            status: 'refused',
            refusalCode: 'replication_facts_unavailable',
        })
        const preflight = row?.preflight as {
            steps: { key: string; status: string }[]
        }
        expect(
            preflight.steps.find((step) => step.key === 'replication-lag')
        ).toMatchObject({ status: 'blocked' })
    })

    it('refuses a target region that is present but not ready and a lag over the limit', async () => {
        const notReady = makeEnv({
            facts: new FakeFactsPort(
                goodFacts({
                    targetRegion: availableFact({
                        region: 'us-1',
                        available: true,
                        ready: false,
                        detail: 'All nodes in us-1 are drained.',
                    }),
                })
            ),
        })
        await expect(
            run(service.create(CREATE_INPUT), notReady)
        ).rejects.toMatchObject({ code: 'target_region_not_ready' })

        const lagged = makeEnv({
            facts: new FakeFactsPort(
                goodFacts({
                    replication: availableFact({
                        lagSeconds: 900,
                        dependentResourcesReady: true,
                    }),
                })
            ),
        })
        await expect(
            run(
                service.create({
                    ...CREATE_INPUT,
                    idempotencyKey: 'create-lag',
                    maxReplicationLagSeconds: 300,
                }),
                lagged
            )
        ).rejects.toMatchObject({ code: 'replication_lag_exceeded' })
    })

    it('default live switch port refuses with dns_switch_unavailable and dependency', async () => {
        const liveSwitch = new FailoverSwitchPort.live()
        const availability = await Effect.runPromise(
            liveSwitch.availability() as never
        )
        expect(availability).toMatchObject({
            available: false,
            code: 'dns_switch_unavailable',
            dependency: 'global-dns-switch',
            manualPath: expect.stringContaining(
                'docs/feature-wave/B05-dr-runbook.md'
            ),
        })
        await expect(
            Effect.runPromise(
                liveSwitch.switchTraffic({
                    organizationId: 'org-a',
                    executionId: 'exec-1',
                    fromRegion: 'eu-1',
                    toRegion: 'us-1',
                    mode: 'live',
                }) as never
            )
        ).rejects.toMatchObject({
            code: 'dns_switch_unavailable',
            dependency: 'global-dns-switch',
        })
        const env = makeEnv({
            switchPort: liveSwitch as never,
        })
        await expect(
            run(service.create(CREATE_INPUT), env)
        ).rejects.toMatchObject({
            code: 'dns_switch_unavailable',
            dependency: 'global-dns-switch',
            manualPath: expect.stringContaining(
                'docs/feature-wave/B05-dr-runbook.md'
            ),
        })
    })

    it('live facts adapter names missing sources instead of fabricating healthy values', async () => {
        const facts = await Effect.runPromise(
            new FailoverFactsPort.live()
                .readFacts({
                    organizationId: 'org-a',
                    environmentId: null,
                    projectId: null,
                    fromRegion: 'eu-1',
                    toRegion: 'us-1',
                })
                .pipe(Effect.provideService(DockerEngine, {} as never))
        )
        expect(facts.targetRegion.available).toBe(false)
        expect(facts.sourcePrimary.available).toBe(false)
        expect(facts.quorum.available).toBe(false)
        expect(facts.replication.available).toBe(false)
    })

    it('persists a typed blocked preflight when runtime facts are malformed instead of throwing', async () => {
        const env = makeEnv({
            facts: new FakeFactsPort({
                ...goodFacts(),
                targetRegion: {
                    available: true,
                    source: 'broken-inventory',
                    value: { available: 'yes', ready: true },
                },
            } as never),
        })
        await expect(
            run(
                service.create({
                    ...CREATE_INPUT,
                    idempotencyKey: 'create-malformed-facts',
                }),
                env
            )
        ).rejects.toMatchObject({
            code: 'target_region_facts_unavailable',
            dependency: 'target-region-facts',
            manualPath: expect.stringContaining(
                'docs/feature-wave/B05-dr-runbook.md'
            ),
        })
        const row = [...env.repo.executions.values()][0]
        expect(row).toMatchObject({
            status: 'refused',
            preflightStatus: 'refused',
            refusalCode: 'target_region_facts_unavailable',
            refusalDependency: 'target-region-facts',
        })
        const preflight = row?.preflight as {
            steps: { key: string; status: string; refusal?: { code: string } }[]
        }
        expect(
            preflight.steps.find((step) => step.key === 'target-region')
        ).toMatchObject({
            status: 'blocked',
            refusal: expect.objectContaining({
                code: 'target_region_facts_unavailable',
                dependency: 'target-region-facts',
            }),
        })
    })
})

describe('failover execution steps, checkpoints and idempotency', () => {
    it('creates, starts, persists step checkpoints and returns the stored execution on idempotent retries', async () => {
        const env = makeEnv()
        const created = await run(service.create(CREATE_INPUT), env)
        expect(created).toMatchObject({
            organizationId: 'org-a',
            status: 'pending',
            preflightStatus: 'passed',
            createdBy: 'actor-a',
            simulation: false,
        })
        expect(created.steps.map((step) => step.stepKey)).toEqual([
            'preflight:dns-switch',
            'preflight:target-region',
            'preflight:source-primary',
            'preflight:quorum-health',
            'preflight:replication-lag',
            'verify-target-region',
            'switch-traffic',
            'verify-traffic',
        ])
        expect(env.repo.audits.map((audit) => audit.action)).toContain(
            'failover.execution.created'
        )

        // Repeated create with same key + same payload returns the stored execution.
        const repeated = await run(service.create(CREATE_INPUT), env)
        expect(repeated.id).toBe(created.id)
        expect(env.repo.executions.size).toBe(1)

        // Same key, different payload conflicts.
        await expect(
            run(
                service.create({
                    ...CREATE_INPUT,
                    toRegion: 'ap-1',
                }),
                env
            )
        ).rejects.toMatchObject({ code: 'idempotency_conflict' })

        const started = await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-1',
            }),
            env
        )
        expect(started).toMatchObject({
            status: 'succeeded',
            rowVersion: expect.any(Number),
            checkpoint: expect.objectContaining({ completed: true }),
        })
        expect(
            started.steps
                .filter((step) => step.kind === 'execution')
                .map((step) => ({
                    stepKey: step.stepKey,
                    status: step.status,
                    attempts: step.attempts,
                }))
        ).toEqual([
            {
                stepKey: 'verify-target-region',
                status: 'succeeded',
                attempts: 1,
            },
            { stepKey: 'switch-traffic', status: 'succeeded', attempts: 1 },
            { stepKey: 'verify-traffic', status: 'succeeded', attempts: 1 },
        ])
        expect(env.switchPort.switchCalls).toHaveLength(1)
        expect(env.switchPort.verifyCalls).toHaveLength(1)

        // Retry the same start key: stored result, no second engine call.
        const retried = await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-1',
            }),
            env
        )
        expect(retried.status).toBe('succeeded')
        expect(env.switchPort.switchCalls).toHaveLength(1)
        expect(env.switchPort.verifyCalls).toHaveLength(1)

        await expect(
            run(
                service.start({
                    executionId: created.id,
                    idempotencyKey: 'start-1',
                }),
                env
            )
        ).resolves.toMatchObject({ status: 'succeeded' })
        // Same start key reused with another execution id conflicts.
        const created2 = await run(
            service.create({
                ...CREATE_INPUT,
                environmentId: null,
                idempotencyKey: 'create-2',
            }),
            env
        )
        await expect(
            run(
                service.start({
                    executionId: created2.id,
                    idempotencyKey: 'start-1',
                }),
                env
            )
        ).rejects.toMatchObject({ code: 'idempotency_conflict' })
    })

    it('resumes from the persisted checkpoint without re-running completed steps', async () => {
        const env = makeEnv()
        const created = await run(service.create(CREATE_INPUT), env)
        // Simulate a crashed run: execution running, first execution step done.
        const row = env.repo.executions.get(created.id)
        if (row === undefined) throw new Error('missing row')
        env.repo.executions.set(created.id, {
            ...row,
            status: 'running',
            rowVersion: 2,
            startedAt: new Date(),
        })
        const steps = env.repo.steps.get(created.id) ?? []
        const first = steps.find(
            (step) => step.stepKey === 'verify-target-region'
        )
        if (first === undefined) throw new Error('missing step')
        first.status = 'succeeded'
        first.attempts = 1
        first.startedAt = new Date()
        first.finishedAt = new Date()
        const factsCallsBeforeResume = env.facts.calls.length

        const resumed = await run(
            service.resume({
                executionId: created.id,
                idempotencyKey: 'resume-1',
            }),
            env
        )
        expect(resumed.status).toBe('succeeded')
        expect(env.facts.calls.length).toBe(factsCallsBeforeResume)
        expect(env.switchPort.switchCalls).toHaveLength(1)
        expect(env.switchPort.verifyCalls).toHaveLength(1)
        expect(
            resumed.steps.find(
                (step) => step.stepKey === 'verify-target-region'
            )
        ).toMatchObject({ status: 'succeeded', attempts: 1 })
        expect(env.repo.audits.map((audit) => audit.action)).toContain(
            'failover.execution.resumed'
        )
    })

    it('prevents concurrent executions for the same tenant/environment', async () => {
        const env = makeEnv()
        const first = await run(service.create(CREATE_INPUT), env)
        await expect(
            run(
                service.create({
                    ...CREATE_INPUT,
                    idempotencyKey: 'create-concurrent',
                }),
                env
            )
        ).rejects.toMatchObject({
            code: 'execution_in_progress',
            existingExecutionId: first.id,
        })
        expect(env.repo.executions.size).toBe(1)
    })
})

describe('failover failure compensation and rollback', () => {
    it('compensates completed steps in reverse order and reports rolled_back when rollback succeeds', async () => {
        const env = makeEnv({
            switchPort: new FakeSwitchPort({
                verifyTraffic: () =>
                    Effect.fail(
                        capabilityFailure({
                            code: 'verify_traffic_failed',
                            reason: 'Resolved traffic did not reach the target.',
                        })
                    ),
            }),
        })
        const created = await run(service.create(CREATE_INPUT), env)
        const result = await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-rollback',
            }),
            env
        )
        expect(result.status).toBe('rolled_back')
        expect(result.steps).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    stepKey: 'verify-traffic',
                    status: 'failed',
                    refusal: expect.objectContaining({
                        code: 'verify_traffic_failed',
                    }),
                }),
                expect.objectContaining({
                    stepKey: 'compensate:switch-traffic',
                    kind: 'compensation',
                    status: 'compensated',
                }),
                expect.objectContaining({
                    stepKey: 'compensate:verify-target-region',
                    kind: 'compensation',
                    status: 'compensated',
                }),
            ])
        )
        expect(
            env.repo.insertedStepKeys.indexOf('compensate:switch-traffic')
        ).toBeLessThan(
            env.repo.insertedStepKeys.indexOf('compensate:verify-target-region')
        )
        expect(env.switchPort.rollbackCalls).toHaveLength(1)
        expect(env.repo.audits.map((audit) => audit.action)).toEqual(
            expect.arrayContaining([
                'failover.execution.compensated',
                'failover.execution.rolled_back',
            ])
        )
    })

    it('leaves partial state with honest details when compensation fails', async () => {
        const env = makeEnv({
            switchPort: new FakeSwitchPort({
                verifyTraffic: () =>
                    Effect.fail(
                        capabilityFailure({
                            code: 'verify_traffic_failed',
                            reason: 'Traffic verification failed.',
                        })
                    ),
                rollbackTraffic: () =>
                    Effect.fail(
                        capabilityFailure({
                            code: 'rollback_failed',
                            reason: 'The global switch refused rollback.',
                        })
                    ),
            }),
        })
        const created = await run(service.create(CREATE_INPUT), env)
        const result = await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-partial',
            }),
            env
        )
        expect(result.status).toBe('partial')
        expect(result.checkpoint.compensation).toBe('failed')
        expect(result.steps).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    stepKey: 'compensate:switch-traffic',
                    status: 'compensation_failed',
                    refusal: expect.objectContaining({
                        code: 'rollback_failed',
                    }),
                }),
            ])
        )
        expect(env.repo.audits.map((audit) => audit.action)).toContain(
            'failover.execution.rollback_failed'
        )
    })

    it('supports explicit rollback of a succeeded execution and survives rollback failure honestly', async () => {
        const env = makeEnv()
        const created = await run(service.create(CREATE_INPUT), env)
        const succeeded = await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-succeeded',
            }),
            env
        )
        expect(succeeded.status).toBe('succeeded')
        const rolledBack = await run(
            service.rollback({
                executionId: created.id,
                idempotencyKey: 'rollback-1',
            }),
            env
        )
        expect(rolledBack.status).toBe('rolled_back')
        expect(env.switchPort.rollbackCalls).toHaveLength(1)
        // Idempotent repeat returns stored result.
        const repeated = await run(
            service.rollback({
                executionId: created.id,
                idempotencyKey: 'rollback-1',
            }),
            env
        )
        expect(repeated.status).toBe('rolled_back')
        expect(env.switchPort.rollbackCalls).toHaveLength(1)

        const failingEnv = makeEnv({
            switchPort: new FakeSwitchPort({
                rollbackTraffic: () =>
                    Effect.fail(
                        capabilityFailure({
                            code: 'rollback_failed',
                            reason: 'Rollback endpoint refused.',
                        })
                    ),
            }),
        })
        const second = await run(service.create(CREATE_INPUT), failingEnv)
        await run(
            service.start({
                executionId: second.id,
                idempotencyKey: 'start-2',
            }),
            failingEnv
        )
        const failedRollback = await run(
            service.rollback({
                executionId: second.id,
                idempotencyKey: 'rollback-2',
            }),
            failingEnv
        )
        expect(failedRollback.status).toBe('rollback_failed')
        expect(failedRollback.steps).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    stepKey: 'compensate:switch-traffic',
                    status: 'compensation_failed',
                }),
            ])
        )
    })
})

describe('live traffic switch adapter (DNS/edge transport)', () => {
    it('switches weighted edge traffic, verifies it, and persists the step outcomes', async () => {
        const transport = new FakeTrafficTransport({
            mode: 'weighted',
            targetWeight: 70,
            dependency: 'edge-traffic-control',
            endpoints: {
                'eu-1': { kind: 'edge', values: ['eu-edge'] },
                'us-1': { kind: 'edge', values: ['us-edge'] },
            },
            routes: [
                fakeEdgeRoute({
                    id: 'route-eu',
                    value: 'eu-edge',
                    weight: null,
                }),
            ],
        })
        const env = makeEnv({
            switchPort: new FailoverSwitchPort.live(),
            trafficTransport: transport,
        })
        const created = await run(service.create(CREATE_INPUT), env)
        expect(created.preflightStatus).toBe('passed')
        expect(created.steps).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    stepKey: 'preflight:dns-switch',
                    status: 'passed',
                    detail: expect.stringContaining('Fake weighted'),
                }),
            ])
        )
        const started = await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-weighted',
            }),
            env
        )
        expect(started.status).toBe('succeeded')
        const switchStep = started.steps.find(
            (step) => step.stepKey === 'switch-traffic'
        )
        expect(switchStep).toMatchObject({
            status: 'succeeded',
            output: expect.objectContaining({
                liveSwitchCalled: true,
                traffic: expect.objectContaining({
                    mode: 'weighted',
                    dependency: 'edge-traffic-control',
                    fromRegion: 'eu-1',
                    toRegion: 'us-1',
                    already: false,
                    changes: 2,
                    previous: [
                        expect.objectContaining({
                            id: 'route-eu',
                            value: 'eu-edge',
                            weight: null,
                        }),
                    ],
                }),
            }),
        })
        const verifyStep = started.steps.find(
            (step) => step.stepKey === 'verify-traffic'
        )
        expect(verifyStep).toMatchObject({
            status: 'succeeded',
            output: expect.objectContaining({
                verified: true,
                trafficVerify: expect.objectContaining({
                    mode: 'weighted',
                    verified: true,
                    targetRoutes: 1,
                    sourceRoutes: 1,
                }),
            }),
        })
        expect(transport.routes).toHaveLength(2)
        expect(
            transport.routes.find((route) => route.value === 'eu-edge')
        ).toMatchObject({ weight: 30 })
        expect(
            transport.routes.find((route) => route.value === 'us-edge')
        ).toMatchObject({ weight: 70 })
        expect(env.repo.audits.map((audit) => audit.action)).toEqual(
            expect.arrayContaining([
                'failover.execution.step_succeeded',
                'failover.execution.succeeded',
            ])
        )
    })

    it('flips DNS records, replays idempotently, and restores original routing on rollback/relinquish', async () => {
        const transport = new FakeTrafficTransport({
            mode: 'flip',
            dependency: 'dns-provider',
            endpoints: {
                'eu-1': { kind: 'dns', values: ['198.51.100.10'] },
                'us-1': { kind: 'dns', values: ['203.0.113.20'] },
            },
            routes: [
                fakeDnsRoute({
                    id: 'dns-eu',
                    value: '198.51.100.10',
                }),
            ],
        })
        const env = makeEnv({
            switchPort: new FailoverSwitchPort.live(),
            trafficTransport: transport,
        })
        const created = await run(service.create(CREATE_INPUT), env)
        const started = await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-flip',
            }),
            env
        )
        expect(started.status).toBe('succeeded')
        expect(transport.routes).toHaveLength(1)
        expect(transport.routes[0]).toMatchObject({
            kind: 'dns',
            name: 'app.example.com',
            type: 'A',
            value: '203.0.113.20',
        })
        expect(
            started.steps.find((step) => step.stepKey === 'switch-traffic')
        ).toMatchObject({
            output: expect.objectContaining({
                traffic: expect.objectContaining({
                    mode: 'flip',
                    previous: [
                        expect.objectContaining({
                            id: 'dns-eu',
                            value: '198.51.100.10',
                        }),
                    ],
                }),
            }),
        })

        // Idempotent start replay returns the stored result without touching traffic.
        const createCalls = transport.calls.createRoute
        const deleteCalls = transport.calls.deleteRoute
        const replayed = await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-flip',
            }),
            env
        )
        expect(replayed.status).toBe('succeeded')
        expect(transport.calls.createRoute).toBe(createCalls)
        expect(transport.calls.deleteRoute).toBe(deleteCalls)

        const rolledBack = await run(
            service.rollback({
                executionId: created.id,
                idempotencyKey: 'rollback-flip',
            }),
            env
        )
        expect(rolledBack.status).toBe('rolled_back')
        expect(transport.routes).toHaveLength(1)
        expect(transport.routes[0]).toMatchObject({
            name: 'app.example.com',
            type: 'A',
            value: '198.51.100.10',
        })
        expect(
            rolledBack.steps.find(
                (step) => step.stepKey === 'compensate:switch-traffic'
            )
        ).toMatchObject({
            status: 'compensated',
            output: expect.objectContaining({
                rolledBackTraffic: true,
                trafficRollback: expect.objectContaining({
                    restored: true,
                    already: false,
                    fromRegion: 'eu-1',
                    toRegion: 'us-1',
                }),
            }),
        })
        expect(env.repo.audits.map((audit) => audit.action)).toEqual(
            expect.arrayContaining([
                'failover.execution.compensated',
                'failover.execution.rolled_back',
            ])
        )

        // Idempotent rollback replay: same key returns stored view; new key on
        // an already rolled-back execution never calls the transport again.
        const rollbackCreateCalls = transport.calls.createRoute
        const rollbackDeleteCalls = transport.calls.deleteRoute
        const repeated = await run(
            service.rollback({
                executionId: created.id,
                idempotencyKey: 'rollback-flip',
            }),
            env
        )
        expect(repeated.status).toBe('rolled_back')
        const repeatedNewKey = await run(
            service.rollback({
                executionId: created.id,
                idempotencyKey: 'rollback-flip-2',
            }),
            env
        )
        expect(repeatedNewKey.status).toBe('rolled_back')
        expect(transport.calls.createRoute).toBe(rollbackCreateCalls)
        expect(transport.calls.deleteRoute).toBe(rollbackDeleteCalls)
    })

    it('restores the persisted original routes when live traffic verification fails and compensation rolls back', async () => {
        let listCalls = 0
        const transport = new FakeTrafficTransport({
            mode: 'flip',
            dependency: 'dns-provider',
            endpoints: {
                'eu-1': { kind: 'dns', values: ['198.51.100.10'] },
                'us-1': { kind: 'dns', values: ['203.0.113.20'] },
            },
            routes: [fakeDnsRoute({ id: 'dns-eu', value: '198.51.100.10' })],
            onListRoutes: () => {
                listCalls += 1
                // Simulate a stale provider readback on the verification call:
                // the switch wrote the target record, but verification sees the
                // old source-only view and refuses.
                if (listCalls === 2) {
                    return Effect.succeed([
                        fakeDnsRoute({
                            id: 'dns-eu',
                            value: '198.51.100.10',
                        }),
                    ])
                }
                return Effect.succeed([...transport.routes])
            },
        })
        const env = makeEnv({
            switchPort: new FailoverSwitchPort.live(),
            trafficTransport: transport,
        })
        const created = await run(service.create(CREATE_INPUT), env)
        const result = await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-verify-fail',
            }),
            env
        )
        expect(result.status).toBe('rolled_back')
        expect(result.steps).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    stepKey: 'verify-traffic',
                    status: 'failed',
                    refusal: expect.objectContaining({
                        code: 'verify_traffic_failed',
                        dependency: 'dns-provider',
                    }),
                }),
                expect.objectContaining({
                    stepKey: 'compensate:switch-traffic',
                    status: 'compensated',
                    output: expect.objectContaining({
                        trafficRollback: expect.objectContaining({
                            restored: true,
                            already: false,
                        }),
                    }),
                }),
            ])
        )
        expect(transport.routes).toHaveLength(1)
        expect(transport.routes[0]).toMatchObject({
            name: 'app.example.com',
            type: 'A',
            value: '198.51.100.10',
        })
        expect(env.repo.audits.map((audit) => audit.action)).toContain(
            'failover.execution.rolled_back'
        )
    })

    it('restores weighted traffic to the original source-only route on rollback', async () => {
        const transport = new FakeTrafficTransport({
            mode: 'weighted',
            targetWeight: 70,
            dependency: 'edge-traffic-control',
            endpoints: {
                'eu-1': { kind: 'edge', values: ['eu-edge'] },
                'us-1': { kind: 'edge', values: ['us-edge'] },
            },
            routes: [
                fakeEdgeRoute({
                    id: 'route-eu',
                    value: 'eu-edge',
                    weight: null,
                }),
            ],
        })
        const env = makeEnv({
            switchPort: new FailoverSwitchPort.live(),
            trafficTransport: transport,
        })
        const created = await run(service.create(CREATE_INPUT), env)
        await run(
            service.start({
                executionId: created.id,
                idempotencyKey: 'start-weighted-rollback',
            }),
            env
        )
        expect(transport.routes).toHaveLength(2)
        const rolledBack = await run(
            service.rollback({
                executionId: created.id,
                idempotencyKey: 'rollback-weighted',
            }),
            env
        )
        expect(rolledBack.status).toBe('rolled_back')
        expect(transport.routes).toHaveLength(1)
        expect(transport.routes[0]).toMatchObject({
            value: 'eu-edge',
            weight: null,
        })
    })

    it('refuses live preflight when the health facts source is missing or unhealthy before calling the transport', async () => {
        const transport = new FakeTrafficTransport({
            mode: 'flip',
            endpoints: {
                'eu-1': { kind: 'dns', values: ['198.51.100.10'] },
                'us-1': { kind: 'dns', values: ['203.0.113.20'] },
            },
            routes: [fakeDnsRoute({ value: '198.51.100.10' })],
        })
        const env = makeEnv({
            switchPort: new FailoverSwitchPort.live(),
            trafficTransport: transport,
            facts: new FakeFactsPort(
                goodFacts({
                    replication: unavailableFact(
                        'replication-lag',
                        'No replication lag source is wired.'
                    ),
                })
            ),
        })
        await expect(
            run(
                service.create({
                    ...CREATE_INPUT,
                    idempotencyKey: 'create-health-refusal',
                }),
                env
            )
        ).rejects.toMatchObject({
            code: 'replication_facts_unavailable',
            dependency: 'replication-lag',
            manualPath: expect.stringContaining(
                'docs/feature-wave/B05-dr-runbook.md'
            ),
        })
        const row = [...env.repo.executions.values()][0]
        expect(row).toMatchObject({
            status: 'refused',
            refusalCode: 'replication_facts_unavailable',
            refusalDependency: 'replication-lag',
        })
        expect(transport.calls.listRoutes).toBe(0)
        expect(transport.calls.createRoute).toBe(0)
        expect(transport.calls.deleteRoute).toBe(0)
    })

    it('refuses with a typed dependency refusal when the injected transport reports a missing dependency', async () => {
        const transport = new FakeTrafficTransport({
            capability: {
                available: false,
                code: 'dns_provider_missing',
                dependency: 'dns-provider',
                reason: 'No active DNS provider account is configured for failover traffic switching.',
                manualPath:
                    'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)',
            },
        })
        const env = makeEnv({
            switchPort: new FailoverSwitchPort.live(),
            trafficTransport: transport,
        })
        let caught: unknown = null
        try {
            await run(
                service.create({
                    ...CREATE_INPUT,
                    idempotencyKey: 'create-missing-provider',
                }),
                env
            )
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(FailoverPreflightRefusedError)
        expect(caught).toMatchObject({
            code: 'dns_provider_missing',
            dependency: 'dns-provider',
            manualPath: expect.stringContaining(
                'docs/feature-wave/B05-dr-runbook.md'
            ),
        })
        const executionId = (caught as FailoverPreflightRefusedError)
            .executionId
        const row = env.repo.executions.get(executionId ?? '')
        expect(row).toMatchObject({
            status: 'refused',
            refusalCode: 'dns_provider_missing',
            refusalDependency: 'dns-provider',
        })
        expect(transport.calls.listRoutes).toBe(0)
        expect(transport.calls.createRoute).toBe(0)
        expect(transport.calls.deleteRoute).toBe(0)
    })
})

describe('game-day drills', () => {
    it('runs a dry-run simulation with persisted drill/execution checkpoints and never calls the switch port', async () => {
        const env = makeEnv()
        const drill = await run(
            service.createDrill({
                environmentId: '11111111-1111-4111-8111-111111111111',
                projectId: null,
                scenario: 'Quarterly region loss game day',
                fromRegion: 'eu-1',
                toRegion: 'us-1',
                checklist: ['Verify target', 'Simulate DNS switch'],
                notes: 'Run from the DR runbook',
                idempotencyKey: 'drill-create-1',
            }),
            env
        )
        expect(drill).toMatchObject({
            organizationId: 'org-a',
            simulation: true,
            status: 'planned',
            checklist: ['Verify target', 'Simulate DNS switch'],
            notes: 'Run from the DR runbook',
            createdBy: 'actor-a',
        })
        const repeatedCreate = await run(
            service.createDrill({
                environmentId: '11111111-1111-4111-8111-111111111111',
                projectId: null,
                scenario: 'Quarterly region loss game day',
                fromRegion: 'eu-1',
                toRegion: 'us-1',
                checklist: ['Verify target', 'Simulate DNS switch'],
                notes: 'Run from the DR runbook',
                idempotencyKey: 'drill-create-1',
            }),
            env
        )
        expect(repeatedCreate.id).toBe(drill.id)

        const ran = await run(
            service.runDrill({
                drillId: drill.id,
                idempotencyKey: 'drill-run-1',
            }),
            env
        )
        expect(ran).toMatchObject({
            id: drill.id,
            simulation: true,
            status: 'completed',
            executionId: expect.any(String),
        })
        expect(ran.results).toMatchObject({
            simulation: true,
            executionStatus: 'succeeded',
        })
        const execution = await run(service.get(ran.executionId ?? ''), env)
        expect(execution).toMatchObject({
            mode: 'drill',
            status: 'succeeded',
            simulation: true,
        })
        expect(
            execution.steps.every(
                (step) =>
                    step.simulation &&
                    ['simulated', 'passed'].includes(step.status)
            )
        ).toBe(true)
        expect(
            execution.steps
                .filter((step) => step.kind === 'execution')
                .map((step) => step.status)
        ).toEqual(['simulated', 'simulated', 'simulated'])
        expect(env.switchPort.availabilityCalls).toBe(0)
        expect(env.switchPort.switchCalls).toHaveLength(0)
        expect(env.switchPort.verifyCalls).toHaveLength(0)
        expect(env.switchPort.rollbackCalls).toHaveLength(0)

        // Idempotent run retry returns stored drill without another execution.
        const repeatedRun = await run(
            service.runDrill({
                drillId: drill.id,
                idempotencyKey: 'drill-run-1',
            }),
            env
        )
        expect(repeatedRun.status).toBe('completed')
        expect(env.repo.executions.size).toBe(1)
        expect(env.repo.audits.map((audit) => audit.action)).toEqual(
            expect.arrayContaining([
                'failover.drill.created',
                'failover.drill.started',
                'failover.drill.completed',
            ])
        )
    })

    it('persists a blocked drill when simulation preflight facts are unavailable', async () => {
        const env = makeEnv({
            facts: new FakeFactsPort(
                goodFacts({
                    targetRegion: unavailableFact(
                        'node-inventory',
                        'Node inventory source is unavailable.'
                    ),
                })
            ),
        })
        const drill = await run(
            service.createDrill({
                scenario: 'Blocked drill',
                fromRegion: 'eu-1',
                toRegion: 'us-1',
                idempotencyKey: 'drill-blocked',
            }),
            env
        )
        const ran = await run(
            service.runDrill({
                drillId: drill.id,
                idempotencyKey: 'drill-blocked-run',
            }),
            env
        )
        expect(ran).toMatchObject({
            status: 'blocked',
            simulation: true,
        })
        expect(ran.results).toMatchObject({
            simulation: true,
            refusal: expect.objectContaining({
                code: 'target_region_facts_unavailable',
                dependency: 'node-inventory',
            }),
        })
        expect(env.switchPort.switchCalls).toHaveLength(0)
    })
})

describe('tenant derivation and cross-tenant rejection', () => {
    it('derives organization and actor from the request context and ignores caller-supplied ids', async () => {
        const env = makeEnv()
        const created = await run(
            service.create({
                ...CREATE_INPUT,
                organizationId: 'org-evil',
                actorId: 'actor-evil',
                createdBy: 'actor-evil',
            } as never),
            env,
            'org-a',
            'actor-a'
        )
        expect(created).toMatchObject({
            organizationId: 'org-a',
            createdBy: 'actor-a',
        })
        const row = env.repo.executions.get(created.id)
        expect(row?.organizationId).toBe('org-a')
        expect(row?.createdBy).toBe('actor-a')
    })

    it('rejects cross-tenant reads, mutations, rollbacks and drills', async () => {
        const env = makeEnv()
        const execution = await run(service.create(CREATE_INPUT), env)
        await expect(run(service.list({}), env, 'org-b')).resolves.toEqual([])
        await expect(
            run(service.get(execution.id), env, 'org-b')
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
        await expect(
            run(
                service.start({
                    executionId: execution.id,
                    idempotencyKey: 'cross-start',
                }),
                env,
                'org-b'
            )
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
        await expect(
            run(
                service.rollback({
                    executionId: execution.id,
                    idempotencyKey: 'cross-rollback',
                }),
                env,
                'org-b'
            )
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })

        await run(
            service.start({
                executionId: execution.id,
                idempotencyKey: 'start-own',
            }),
            env
        )
        await expect(
            run(
                service.rollback({
                    executionId: execution.id,
                    idempotencyKey: 'cross-rollback-2',
                }),
                env,
                'org-b'
            )
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })

        const drill = await run(
            service.createDrill({
                scenario: 'Tenant drill',
                fromRegion: 'eu-1',
                toRegion: 'us-1',
                idempotencyKey: 'drill-tenant',
            }),
            env
        )
        await expect(
            run(service.listDrills({}), env, 'org-b')
        ).resolves.toEqual([])
        await expect(
            run(service.getDrill(drill.id), env, 'org-b')
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
        await expect(
            run(
                service.runDrill({
                    drillId: drill.id,
                    idempotencyKey: 'cross-drill-run',
                }),
                env,
                'org-b'
            )
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
    })

    it('maps live switch unavailability to a FailoverExecutionConflictError only for real conflicts', async () => {
        const env = makeEnv()
        const first = await run(service.create(CREATE_INPUT), env)
        const error = await run(
            service.create({
                ...CREATE_INPUT,
                idempotencyKey: 'conflict-key',
            }),
            env
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(FailoverExecutionConflictError)
        expect(error).toMatchObject({
            code: 'execution_in_progress',
            existingExecutionId: first.id,
        })
    })
})
