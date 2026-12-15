import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    DockerodeNodeSummary,
    DockerodeServiceSummary,
    DockerodeTaskSummary,
} from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    NodeEventPort,
    NodeInventoryPort,
    SwarmClusterPort,
} from '../../cluster.ports'
import {
    FleetHistoryRepository,
    type NewServiceOperation,
} from '../../repositories/fleet-history.repository'

import {
    NodeEvacuationService,
    type NodeEvacuationOptions,
    type NodeEvacuationSweepInput,
} from './node-evacuation.service'

const BAD = 'bad-node'
const OTHER_BAD = 'other-bad-node'
const GOOD = 'good-node'

function node(
    id: string,
    state: 'ready' | 'down' = 'ready',
    labels: Record<string, string> = {}
): DockerodeNodeSummary {
    return {
        ID: id,
        Version: { Index: 1 },
        CreatedAt: '',
        UpdatedAt: '',
        Spec: {
            Name: id,
            Labels: labels,
            Role: 'worker',
            Availability: 'active',
        },
        Description: { Hostname: id },
        Status: { State: state },
        ManagerStatus: null,
    }
}

type ServiceSpec = {
    name?: string
    labels?: Record<string, string>
    mounts?: readonly Record<string, unknown>[]
    constraints?: readonly string[]
    replicas?: number
    updateConfig?: Record<string, unknown>
}

function service(id: string, spec: ServiceSpec = {}): DockerodeServiceSummary {
    return {
        ID: id,
        Version: { Index: 7 },
        Spec: {
            Name: spec.name ?? id,
            Labels: spec.labels ?? {
                'deployer.managed': 'true',
                'deployer.managed_reason': 'deployment_execution',
                'deployer.deployment_id': 'deployment-1',
                'deployer.service_id': id,
            },
            Mode: { Replicated: { Replicas: spec.replicas ?? 1 } },
            TaskTemplate: {
                ForceUpdate: 4,
                ContainerSpec: {
                    Image: 'app:1',
                    ...(spec.mounts === undefined
                        ? {}
                        : { Mounts: spec.mounts }),
                },
                Placement:
                    spec.constraints === undefined
                        ? {}
                        : { Constraints: [...spec.constraints] },
            },
            UpdateConfig: spec.updateConfig ?? {
                Parallelism: 1,
                Order: 'start-first',
            },
        },
    } as unknown as DockerodeServiceSummary
}

function task(
    serviceId: string,
    nodeId: string,
    id = `task-${serviceId}-${nodeId}`
): DockerodeTaskSummary {
    return {
        ID: id,
        Version: { Index: 1 },
        ServiceID: serviceId,
        NodeID: nodeId,
        Slot: 1,
        DesiredState: 'running',
        Status: { State: 'running' },
    }
}

type SwarmOptions = {
    nodes?: DockerodeNodeSummary[]
    services?: DockerodeServiceSummary[]
    tasks?: DockerodeTaskSummary[]
    failUpdate?: string
    /** When false, a force update leaves the old tasks on the bad node (a down node's stale tasks). */
    replaceTasks?: boolean
    /** When true, old bad-node tasks are left active beside the replacements. */
    keepBadTasks?: boolean
    controlAvailable?: boolean
}

function fakeSwarm(options: SwarmOptions = {}) {
    const nodes = options.nodes ?? [node(BAD, 'down'), node(GOOD, 'ready')]
    const services = new Map(
        (options.services ?? [service('svc-a')]).map((entry) => [
            entry.ID ?? '',
            entry,
        ])
    )
    const tasks = [...(options.tasks ?? [task('svc-a', BAD)])]
    const updates: {
        id: string
        version: number
        spec: Record<string, unknown>
    }[] = []
    const attempts: { id: string; version: number }[] = []
    let replacements = 0

    const engine = {
        swarmServices: {
            list: () => Effect.succeed([...services.values()]),
            inspect: (id: string) => {
                const found = services.get(id)
                return found === undefined
                    ? Effect.fail(new Error(`service ${id} missing`))
                    : Effect.succeed(found)
            },
            listAllTasks: (filter?: { serviceId?: string; nodeId?: string }) =>
                Effect.succeed(
                    tasks.filter(
                        (entry) =>
                            (filter?.serviceId === undefined ||
                                entry.ServiceID === filter.serviceId) &&
                            (filter?.nodeId === undefined ||
                                entry.NodeID === filter.nodeId)
                    )
                ),
            update: (
                id: string,
                version: number,
                spec: Parameters<
                    DockerEngineShape['swarmServices']['update']
                >[2]
            ) => {
                attempts.push({ id, version })
                if (options.failUpdate !== undefined) {
                    return Effect.fail(new Error(options.failUpdate))
                }
                const current = services.get(id)
                if (current === undefined) {
                    return Effect.fail(new Error(`service ${id} missing`))
                }
                const captured = spec as unknown as Record<string, unknown>
                updates.push({ id, version, spec: captured })
                services.set(id, {
                    ...current,
                    Version: { Index: version + 1 },
                    Spec: captured as never,
                })
                if (options.replaceTasks !== false) {
                    const onBad = tasks.filter(
                        (entry) =>
                            entry.ServiceID === id &&
                            entry.NodeID === BAD &&
                            entry.DesiredState !== 'shutdown'
                    )
                    for (const entry of onBad) {
                        if (options.keepBadTasks !== true) {
                            entry.DesiredState = 'shutdown'
                            entry.Status.State = 'shutdown'
                        }
                        replacements += 1
                        tasks.push(
                            task(
                                id,
                                GOOD,
                                `replacement-${String(replacements)}`
                            )
                        )
                    }
                }
                return Effect.void
            },
        },
    } as unknown as DockerEngineShape

    const cluster = {
        getLocalClusterSnapshot: () =>
            Effect.succeed({
                controlAvailable: options.controlAvailable ?? true,
                localNodeState: 'active',
                localNode: { nodeId: GOOD },
            }),
        listSwarmNodes: () => Effect.succeed(nodes),
    }

    const inventory = { list: () => Effect.succeed([]) }
    const enqueue = vi.fn((_input: unknown) => Effect.void)
    const events = { enqueue }

    return {
        engine,
        cluster,
        inventory,
        events,
        enqueue,
        attempts,
        updates,
        tasks,
    }
}

type Harness = ReturnType<typeof fakeSwarm>
type Reconciler = InstanceType<typeof NodeEvacuationService.live>

async function sweep(
    serviceInstance: Reconciler,
    harness: Harness,
    input?: NodeEvacuationSweepInput
) {
    return Effect.runPromise(
        serviceInstance
            .sweepOnce(input)
            .pipe(
                Effect.provideService(
                    SwarmClusterPort,
                    harness.cluster as never
                ),
                Effect.provideService(DockerEngine, harness.engine),
                Effect.provideService(
                    NodeInventoryPort,
                    harness.inventory as never
                ),
                Effect.provideService(NodeEventPort, harness.events as never)
            )
    )
}

function serviceOver(options: NodeEvacuationOptions = {}): Reconciler {
    return new NodeEvacuationService.live({
        gracePeriodMs: 0,
        cooldownMs: 600_000,
        verificationTimeoutMs: 100,
        pollIntervalMs: 1,
        ...options,
    })
}

describe('NodeEvacuationService', () => {
    it('waits out the grace period before touching a down node', async () => {
        let clock = 1_000_000
        const harness = fakeSwarm()
        const reconciler = serviceOver({
            gracePeriodMs: 120_000,
            now: () => clock,
        })

        const first = await sweep(reconciler, harness)

        expect(harness.updates).toHaveLength(0)
        expect(first.nodes[0]).toMatchObject({
            nodeId: BAD,
            health: 'unhealthy',
            eligible: false,
            reason: 'grace-period',
        })

        clock += 120_000
        const second = await sweep(reconciler, harness)

        expect(harness.updates).toHaveLength(1)
        expect(second.actions[0]).toMatchObject({
            status: 'evacuated',
            reason: 'replacement-running',
            serviceId: 'svc-a',
        })
        expect(second.summary.evacuated).toBe(1)
    })

    it('preserves the service spec except for the ForceUpdate counter', async () => {
        const constraints = ['node.labels.zone == b']
        const harness = fakeSwarm({
            nodes: [node(BAD, 'down'), node(GOOD, 'ready', { zone: 'b' })],
            services: [
                service('svc-a', {
                    constraints,
                    updateConfig: {
                        Parallelism: 2,
                        Order: 'stop-first',
                        FailureAction: 'pause',
                    },
                }),
            ],
        })
        const reconciler = serviceOver()

        await sweep(reconciler, harness)

        const spec = harness.updates[0]?.spec
        expect(spec).toMatchObject({
            Name: 'svc-a',
            Labels: {
                'deployer.managed': 'true',
                'deployer.managed_reason': 'deployment_execution',
                'deployer.deployment_id': 'deployment-1',
            },
            UpdateConfig: {
                Parallelism: 2,
                Order: 'stop-first',
                FailureAction: 'pause',
            },
        })
        expect(spec?.TaskTemplate).toMatchObject({
            ForceUpdate: 5,
            ContainerSpec: { Image: 'app:1' },
            Placement: { Constraints: constraints },
        })
    })

    it('plans but never updates in dry-run mode', async () => {
        const harness = fakeSwarm()
        const reconciler = serviceOver({ dryRun: true })

        const report = await sweep(reconciler, harness)

        expect(harness.updates).toHaveLength(0)
        expect(report.actions[0]).toMatchObject({
            status: 'planned',
            reason: 'dry-run',
            action: 'force-update',
        })
        expect(report.summary.planned).toBe(1)
    })

    it('reports a volume-bound service as not-evacuated and leaves it alone', async () => {
        const harness = fakeSwarm({
            services: [
                service('stateful', {
                    mounts: [
                        {
                            Type: 'volume',
                            Source: 'data',
                            Target: '/var/lib/data',
                        },
                    ],
                }),
            ],
            tasks: [task('stateful', BAD)],
        })
        const reconciler = serviceOver()

        const report = await sweep(reconciler, harness)

        expect(harness.updates).toHaveLength(0)
        expect(report.actions[0]).toMatchObject({
            status: 'not-evacuated',
            reason: 'stateful-volume',
        })
    })

    it('forces one update per cooldown, not one per sweep', async () => {
        const harness = fakeSwarm({ replaceTasks: false })
        const reconciler = serviceOver({
            verificationTimeoutMs: 0,
            cooldownMs: 600_000,
        })

        const first = await sweep(reconciler, harness)
        const second = await sweep(reconciler, harness)

        expect(harness.updates).toHaveLength(1)
        expect(first.actions[0]).toMatchObject({
            status: 'pending',
            reason: 'replacement-not-running',
        })
        expect(second.actions[0]).toMatchObject({
            status: 'not-evacuated',
            reason: 'cooldown',
        })
    })

    it('does not churn a service whose replacement is already running', async () => {
        // A down node keeps reporting its stale tasks as active. Once a replacement runs, another
        // force update would create a duplicate for no reason.
        const harness = fakeSwarm({ keepBadTasks: true })
        const reconciler = serviceOver({ cooldownMs: 0 })

        const first = await sweep(reconciler, harness)
        const second = await sweep(reconciler, harness)

        expect(first.actions[0]?.status).toBe('evacuated')
        expect(harness.updates).toHaveLength(1)
        expect(second.actions[0]).toMatchObject({
            status: 'not-evacuated',
            reason: 'already-running-elsewhere',
        })
        expect(harness.updates).toHaveLength(1)
    })

    it('does not count a stale task on another bad node as a replacement', async () => {
        const harness = fakeSwarm({
            nodes: [
                node(BAD, 'down'),
                node(OTHER_BAD, 'down'),
                node(GOOD, 'ready'),
            ],
            tasks: [
                task('svc-a', BAD),
                task('svc-a', OTHER_BAD, 'stale-on-other-bad'),
            ],
        })
        const reconciler = serviceOver()

        const report = await sweep(reconciler, harness)

        expect(harness.updates).toHaveLength(1)
        expect(report.actions[0]).toMatchObject({
            status: 'evacuated',
            reason: 'replacement-running',
        })
    })

    it('reports a failed engine update instead of failing the sweep', async () => {
        const harness = fakeSwarm({ failUpdate: 'engine refused the update' })
        const reconciler = serviceOver()

        const report = await sweep(reconciler, harness)

        expect(report.actions[0]).toMatchObject({
            status: 'failed',
            reason: 'force-update-failed',
        })
        expect(report.actions[0]?.detail).toContain('engine refused the update')
        expect(report.summary.failed).toBe(1)

        // A persistent refusal is cooled down instead of retried on every sweep.
        const second = await sweep(reconciler, harness)
        expect(harness.attempts).toHaveLength(1)
        expect(second.actions[0]).toMatchObject({
            status: 'not-evacuated',
            reason: 'cooldown',
        })
    })

    it('caps how many services one sweep starts', async () => {
        const harness = fakeSwarm({
            services: [service('a-svc'), service('b-svc')],
            tasks: [task('a-svc', BAD), task('b-svc', BAD)],
        })
        const reconciler = serviceOver({ maxServicesPerSweep: 1 })

        const report = await sweep(reconciler, harness)

        expect(harness.updates).toHaveLength(1)
        expect(
            report.actions.find((action) => action.serviceId === 'b-svc')
        ).toMatchObject({
            status: 'not-evacuated',
            reason: 'sweep-cap',
        })
    })

    it('refuses to move anything when there is no other schedulable node', async () => {
        const harness = fakeSwarm({ nodes: [node(BAD, 'down')] })
        const reconciler = serviceOver()

        const report = await sweep(reconciler, harness)

        expect(harness.updates).toHaveLength(0)
        expect(report.nodes[0]).toMatchObject({
            eligible: false,
            reason: 'no-target-node',
        })
    })

    it('does nothing on a worker or a node outside a swarm', async () => {
        const harness = fakeSwarm({ controlAvailable: false })
        const reconciler = serviceOver()

        const report = await sweep(reconciler, harness)

        expect(harness.updates).toHaveLength(0)
        expect(report.skippedReason).toBe('not-a-swarm-manager')
    })

    it('skips automatic sweeps while disabled but still honours a manual trigger', async () => {
        const harness = fakeSwarm()
        const reconciler = serviceOver({ enabled: false })

        const automatic = await sweep(reconciler, harness, {
            trigger: 'automatic',
        })
        expect(automatic.skippedReason).toBe('disabled')
        expect(harness.updates).toHaveLength(0)

        const manual = await sweep(reconciler, harness, {
            trigger: 'manual',
        })
        expect(manual.skippedReason).toBeNull()
        expect(harness.updates).toHaveLength(1)
    })

    it('emits one audit event naming what moved and why', async () => {
        const harness = fakeSwarm()
        const reconciler = serviceOver()

        await sweep(reconciler, harness)

        expect(harness.enqueue).toHaveBeenCalledTimes(1)
        const event = harness.enqueue.mock.calls[0]?.[0] as
            | {
                  topic: string
                  payload: {
                      eventType: string
                      aggregateId: string
                      payload: {
                          actions: {
                              serviceId: string
                              status: string
                              reason: string
                          }[]
                      }
                  }
              }
            | undefined
        expect(event?.topic).toBe('node.workloads.evacuated')
        expect(event?.payload.eventType).toBe('node.workloads.evacuated')
        expect(event?.payload.aggregateId).toBe(BAD)
        expect(event?.payload.payload.actions).toEqual([
            expect.objectContaining({
                serviceId: 'svc-a',
                status: 'evacuated',
                reason: 'replacement-running',
            }),
        ])
    })

    it('records force-update provenance for an evacuated service', async () => {
        const harness = fakeSwarm()
        const reconciler = serviceOver()
        const recorded: NewServiceOperation[] = []
        const repo = {
            recordServiceOperation: (input: NewServiceOperation) =>
                Effect.sync(() => {
                    recorded.push(input)
                }),
        }

        await Effect.runPromise(
            reconciler
                .sweepOnce()
                .pipe(
                    Effect.provideService(
                        SwarmClusterPort,
                        harness.cluster as never
                    ),
                    Effect.provideService(DockerEngine, harness.engine),
                    Effect.provideService(
                        NodeInventoryPort,
                        harness.inventory as never
                    ),
                    Effect.provideService(
                        NodeEventPort,
                        harness.events as never
                    ),
                    Effect.provideService(
                        FleetHistoryRepository,
                        repo as never
                    ),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )

        expect(recorded).toHaveLength(1)
        expect(recorded[0]).toMatchObject({
            serviceId: 'svc-a',
            serviceName: 'svc-a',
            nodeId: BAD,
            action: 'force-update',
            source: 'fleet.node-evacuation',
            actorId: null,
            actorName: 'node-evacuation',
            reason: 'unhealthy-node-evacuation',
            detail: { forceUpdate: 5 },
        })
    })

    it('honours a manual dry-run override and a single-node scope', async () => {
        const harness = fakeSwarm()
        const reconciler = serviceOver({ dryRun: false })

        const report = await sweep(reconciler, harness, {
            trigger: 'manual',
            dryRun: true,
            nodeId: BAD,
        })

        expect(harness.updates).toHaveLength(0)
        expect(report.trigger).toBe('manual')
        expect(report.actions[0]?.status).toBe('planned')
    })

    it('reports the effective config and the last sweep through status', async () => {
        const harness = fakeSwarm()
        const reconciler = serviceOver({ maxServicesPerSweep: 2 })

        const before = await Effect.runPromise(reconciler.status())
        expect(before.lastSweep).toBeNull()
        expect(before.config.maxServicesPerSweep).toBe(2)

        await sweep(reconciler, harness)
        const after = await Effect.runPromise(reconciler.status())

        expect(after.lastSweep?.actions).toHaveLength(1)
    })
})
