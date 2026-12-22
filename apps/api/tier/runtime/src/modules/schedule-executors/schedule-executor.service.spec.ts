import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    ScheduleExecutorMapping,
    ScheduleExecutorMappingStatus,
    ScheduleExecutorOperation,
    ScheduleExecutorOperationAction,
    ScheduleExecutorOperationStatus,
    ScheduleExecutorProvider,
} from '@deployer/runtime-contracts/modules/schedule-executors/schemas'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { RuntimeConflict, RuntimeForbidden } from '../../core/runtime.errors'

import {
    ScheduleExecutorAdapters,
    type ScheduleExecutorAdaptersShape,
    type NomadExecutorConfig,
} from './schedule-executor.adapters'
import {
    dependencyMissing,
    ScheduleExecutorDependencyMissing,
    ScheduleExecutorIdempotencyConflict,
    ScheduleExecutorRefused,
    ScheduleExecutorUpstreamFailed,
    upstreamFailed,
} from './schedule-executor.errors'
import {
    ScheduleExecutorRepository,
    type MappingInsertInput,
    type MappingPatch,
    type OperationInsertInput,
    type OperationPatch,
    type ScheduleExecutorRepositoryShape,
    type ScheduleScopeRecord,
} from './schedule-executor.repository'
import { ScheduleExecutorService } from './schedule-executor.service'
import { ScheduleExecutorSource } from './schedule-executor.source'

import type {
    ExecutorSchedule,
    ResolvedExternalWorkload,
} from './schedule-executor.rules'
import type { KubernetesClusterConfig } from '../runners/kubernetes/kubernetes-cluster-config'

const SCHEDULE_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const OWNER = 'owner-1'
const MEMBER = 'member-1'
const STRANGER = 'stranger-1'

const k8sConfig: KubernetesClusterConfig = {
    apiUrl: 'https://k8s.example.test',
    token: 'k8s-token',
    caCert: null,
    namespace: 'jobs',
    routeBaseUrl: null,
}

const nomadConfig: NomadExecutorConfig = {
    address: 'http://nomad.example.test:4646',
    token: 'nomad-token',
    namespace: 'batch',
    datacenter: 'dc1',
    routeBaseUrl: null,
}

function k8sSchedule(
    overrides: Partial<ExecutorSchedule> = {}
): ExecutorSchedule {
    return {
        id: SCHEDULE_ID,
        serviceId: SERVICE_ID,
        name: 'nightly',
        enabled: true,
        kind: 'cron',
        expression: '0 3 * * *',
        timezone: 'UTC',
        overlap: 'skip',
        command: 'bun run backup',
        steps: null,
        placement: {
            provider: 'kubernetes',
            clusterId: 'cluster-a',
            namespace: 'jobs',
            jobName: 'nightly',
        },
        retries: 1,
        timeoutSeconds: 300,
        ttlSeconds: 600,
        rowVersion: 1,
        ...overrides,
    }
}

function nomadSchedule(): ExecutorSchedule {
    return k8sSchedule({
        placement: {
            provider: 'nomad',
            namespace: 'batch',
            datacenter: 'dc1',
            jobName: 'nightly',
        },
    })
}

class MemoryRepository implements ScheduleExecutorRepositoryShape {
    readonly scopes = new Map<string, ScheduleScopeRecord>()
    readonly mappings = new Map<string, ScheduleExecutorMapping>()
    readonly operations = new Map<string, ScheduleExecutorOperation>()
    private tick = 0

    private now(): string {
        this.tick += 1
        return new Date(
            Date.UTC(2026, 11, 16, 1, 0, 0, this.tick)
        ).toISOString()
    }

    seed(schedule: ExecutorSchedule): void {
        this.scopes.set(schedule.id, {
            schedule,
            organizationId: 'org-1',
            projectId: PROJECT_ID,
        })
    }

    findScheduleScope(scheduleId: string) {
        return Effect.succeed(this.scopes.get(scheduleId) ?? null)
    }

    listMappings(
        organizationId: string,
        scheduleId: string,
        provider?: ScheduleExecutorProvider
    ) {
        return Effect.succeed(
            [...this.mappings.values()].filter(
                (mapping) =>
                    mapping.organizationId === organizationId &&
                    mapping.scheduleId === scheduleId &&
                    (provider === undefined || mapping.provider === provider)
            )
        )
    }

    findMapping(
        organizationId: string,
        scheduleId: string,
        provider: ScheduleExecutorProvider
    ) {
        const found =
            [...this.mappings.values()].find(
                (mapping) =>
                    mapping.organizationId === organizationId &&
                    mapping.scheduleId === scheduleId &&
                    mapping.provider === provider
            ) ?? null
        return Effect.succeed(found)
    }

    findMappingByExternalName(
        provider: ScheduleExecutorProvider,
        clusterId: string,
        namespace: string,
        jobName: string
    ) {
        const found =
            [...this.mappings.values()].find(
                (mapping) =>
                    mapping.provider === provider &&
                    mapping.clusterId === clusterId &&
                    mapping.namespace === namespace &&
                    mapping.jobName === jobName
            ) ?? null
        return Effect.succeed(found)
    }

    insertMapping(input: MappingInsertInput) {
        for (const mapping of this.mappings.values()) {
            if (
                (mapping.scheduleId === input.scheduleId &&
                    mapping.provider === input.provider) ||
                (mapping.provider === input.provider &&
                    mapping.clusterId === input.clusterId &&
                    mapping.namespace === input.namespace &&
                    mapping.jobName === input.jobName)
            ) {
                return Effect.fail(
                    new RuntimeConflict({
                        reason: 'duplicate mapping',
                    }) as never
                )
            }
        }
        const now = this.now()
        const mapping: ScheduleExecutorMapping = {
            id: input.id,
            scheduleId: input.scheduleId,
            organizationId: input.organizationId,
            projectId: input.projectId,
            serviceId: input.serviceId,
            provider: input.provider,
            clusterId: input.clusterId,
            namespace: input.namespace,
            externalUid: input.externalUid,
            externalName: input.externalName,
            jobName: input.jobName,
            datacenter: input.datacenter,
            status: input.status,
            specHash: input.specHash,
            lastSyncedAt: input.lastSyncedAt,
            lastError: input.lastError,
            refusalCode: input.refusalCode,
            dependency: input.dependency,
            idempotencyKey: input.idempotencyKey,
            rowVersion: 1,
            createdAt: now,
            updatedAt: now,
        }
        this.mappings.set(mapping.id, mapping)
        return Effect.succeed(mapping)
    }

    updateMapping(
        organizationId: string,
        scheduleId: string,
        provider: ScheduleExecutorProvider,
        expectedRowVersion: number,
        patch: MappingPatch
    ) {
        const current =
            [...this.mappings.values()].find(
                (mapping) =>
                    mapping.organizationId === organizationId &&
                    mapping.scheduleId === scheduleId &&
                    mapping.provider === provider
            ) ?? null
        if (current === null || current.rowVersion !== expectedRowVersion) {
            return Effect.succeed(null)
        }
        const next: ScheduleExecutorMapping = {
            ...current,
            ...patch,
            rowVersion: current.rowVersion + 1,
            updatedAt: this.now(),
        }
        this.mappings.set(next.id, next)
        return Effect.succeed(next)
    }

    findOperation(
        organizationId: string,
        scheduleId: string,
        operation: ScheduleExecutorOperationAction,
        idempotencyKey: string
    ) {
        const found =
            [...this.operations.values()].find(
                (row) =>
                    row.organizationId === organizationId &&
                    row.scheduleId === scheduleId &&
                    row.operation === operation &&
                    row.idempotencyKey === idempotencyKey
            ) ?? null
        return Effect.succeed(found)
    }

    insertOperation(input: OperationInsertInput) {
        for (const row of this.operations.values()) {
            if (
                row.scheduleId === input.scheduleId &&
                row.operation === input.operation &&
                row.idempotencyKey === input.idempotencyKey
            ) {
                return Effect.fail(
                    new RuntimeConflict({
                        reason: 'duplicate operation key',
                    }) as never
                )
            }
        }
        const now = this.now()
        const row: ScheduleExecutorOperation = {
            id: input.id,
            scheduleId: input.scheduleId,
            organizationId: input.organizationId,
            projectId: input.projectId,
            serviceId: input.serviceId,
            provider: input.provider,
            operation: input.operation,
            idempotencyKey: input.idempotencyKey,
            requestHash: input.requestHash,
            status: input.status,
            externalUid: input.externalUid,
            externalName: input.externalName,
            error: input.error,
            refusalCode: input.refusalCode,
            dependency: input.dependency,
            manualPath: input.manualPath,
            detail: input.detail,
            actorId: input.actorId,
            startedAt: now,
            finishedAt: null,
            createdAt: now,
            updatedAt: now,
        }
        this.operations.set(row.id, row)
        return Effect.succeed(row)
    }

    updateOperation(organizationId: string, id: string, patch: OperationPatch) {
        const current = this.operations.get(id)
        if (
            current === undefined ||
            current.organizationId !== organizationId
        ) {
            return Effect.succeed(null)
        }
        const next: ScheduleExecutorOperation = {
            ...current,
            ...patch,
            updatedAt: this.now(),
        }
        this.operations.set(next.id, next)
        return Effect.succeed(next)
    }

    listOperations(
        organizationId: string,
        scheduleId: string,
        input: {
            readonly provider?: ScheduleExecutorProvider
            readonly limit: number
        }
    ) {
        return Effect.succeed(
            [...this.operations.values()]
                .filter(
                    (row) =>
                        row.organizationId === organizationId &&
                        row.scheduleId === scheduleId &&
                        (input.provider === undefined ||
                            row.provider === input.provider)
                )
                .sort((left, right) =>
                    right.startedAt.localeCompare(left.startedAt)
                )
                .slice(0, input.limit)
        )
    }
}

type AdapterState = {
    applyK8s: Effect.Effect<
        {
            uid: string | null
            name: string
            resourceVersion: string | null
            body: Record<string, unknown> | null
        },
        ScheduleExecutorUpstreamFailed
    >
    getK8s: Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
    readonly suspendK8s: Effect.Effect<
        Record<string, unknown>,
        ScheduleExecutorUpstreamFailed
    >
    readonly listK8sJobs: Effect.Effect<
        Record<string, unknown>[],
        ScheduleExecutorUpstreamFailed
    >
    readonly createK8sJob: Effect.Effect<
        { created: boolean; body: Record<string, unknown> },
        ScheduleExecutorUpstreamFailed
    >
    resolveK8s: Effect.Effect<
        KubernetesClusterConfig,
        ScheduleExecutorDependencyMissing
    >
    readonly resolveNomad: Effect.Effect<
        NomadExecutorConfig,
        ScheduleExecutorDependencyMissing
    >
    readonly submitNomad: Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
    readonly getNomad: (
        jobId: string
    ) => Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
}

function fakeAdapters(state: AdapterState) {
    const calls = {
        applyK8s: [] as Record<string, unknown>[],
        getK8s: [] as string[],
        suspendK8s: [] as boolean[],
        deleteK8s: [] as string[],
        createK8sJob: [] as Record<string, unknown>[],
        listK8sJobs: [] as string[],
        submitNomad: [] as Record<string, unknown>[],
        getNomad: [] as string[],
        stopNomad: [] as { jobId: string; purge: boolean }[],
        listNomadAllocations: [] as string[],
        getNomadDeployment: [] as string[],
    }
    const shape: ScheduleExecutorAdaptersShape = {
        resolveKubernetes: () => state.resolveK8s,
        resolveNomad: () => state.resolveNomad,
        applyKubernetesCronJob: (_config, _ns, _name, manifest) =>
            Effect.sync(() => {
                calls.applyK8s.push(manifest)
                return manifest
            }).pipe(Effect.flatMap(() => state.applyK8s)),
        getKubernetesCronJob: (_config, _ns, name) =>
            Effect.sync(() => {
                calls.getK8s.push(name)
            }).pipe(Effect.flatMap(() => state.getK8s)),
        setKubernetesSuspend: (_config, _ns, _name, suspend) =>
            Effect.sync(() => {
                calls.suspendK8s.push(suspend)
            }).pipe(Effect.flatMap(() => state.suspendK8s)),
        deleteKubernetesCronJob: (_config, _ns, name) =>
            Effect.sync(() => {
                calls.deleteK8s.push(name)
            }).pipe(Effect.asVoid),
        createKubernetesJob: (_config, _ns, manifest) =>
            Effect.sync(() => {
                calls.createK8sJob.push(manifest)
            }).pipe(Effect.flatMap(() => state.createK8sJob)),
        listKubernetesJobs: (_config, _ns, selector) =>
            Effect.sync(() => {
                calls.listK8sJobs.push(selector)
            }).pipe(Effect.flatMap(() => state.listK8sJobs)),
        submitNomadJob: (_config, job) =>
            Effect.sync(() => {
                calls.submitNomad.push(job)
            }).pipe(Effect.flatMap(() => state.submitNomad)),
        getNomadJob: (_config, jobId) =>
            Effect.sync(() => {
                calls.getNomad.push(jobId)
            }).pipe(Effect.flatMap(() => state.getNomad(jobId))),
        stopNomadJob: (_config, jobId, purge = false) =>
            Effect.sync(() => {
                calls.stopNomad.push({ jobId, purge })
            }).pipe(Effect.asVoid),
        listNomadAllocations: (_config, jobId) =>
            Effect.sync(() => {
                calls.listNomadAllocations.push(jobId)
            }).pipe(Effect.as([] as Record<string, unknown>[])),
        getNomadDeployment: (_config, jobId) =>
            Effect.sync(() => {
                calls.getNomadDeployment.push(jobId)
            }).pipe(Effect.as(null)),
    }
    return { shape, calls }
}

function defaultState(): AdapterState {
    return {
        applyK8s: Effect.succeed({
            uid: 'uid-1',
            name: 'nightly',
            resourceVersion: '1',
            body: { metadata: { uid: 'uid-1', name: 'nightly' } },
        }),
        getK8s: Effect.succeed({
            metadata: { name: 'nightly', uid: 'uid-1', namespace: 'jobs' },
            spec: {
                suspend: false,
                jobTemplate: {
                    metadata: { labels: { 'deployer.managed': 'true' } },
                    spec: {
                        backoffLimit: 1,
                        template: {
                            spec: {
                                restartPolicy: 'Never',
                                containers: [{ name: 'job', image: 'img:1' }],
                            },
                        },
                    },
                },
            },
            status: { active: 0 },
        }),
        suspendK8s: Effect.succeed({ metadata: { name: 'nightly' } }),
        listK8sJobs: Effect.succeed([]),
        createK8sJob: Effect.succeed({
            created: true,
            body: { metadata: { name: 'trigger-job', uid: 'job-uid' } },
        }),
        resolveK8s: Effect.succeed(k8sConfig),
        resolveNomad: Effect.succeed(nomadConfig),
        submitNomad: Effect.succeed({ EvalID: 'eval-1' }),
        getNomad: (jobId) =>
            Effect.succeed(
                jobId === 'nightly'
                    ? {
                          ID: 'nightly',
                          Name: 'nightly',
                          Namespace: 'batch',
                          Type: 'batch',
                          Meta: {},
                          TaskGroups: [{ Name: 'schedule' }],
                          Periodic: { Specs: ['0 3 * * *'] },
                      }
                    : null
            ),
    }
}

function makeHarness(input: {
    readonly schedule?: ExecutorSchedule
    readonly schedules?: ExecutorSchedule[]
    readonly state?: Partial<AdapterState>
}) {
    const repository = new MemoryRepository()
    for (const schedule of input.schedules ?? [
        input.schedule ?? k8sSchedule(),
    ]) {
        repository.seed(schedule)
    }
    const state: AdapterState = { ...defaultState(), ...(input.state ?? {}) }
    const adapters = fakeAdapters(state)
    const workload: ResolvedExternalWorkload = {
        image: 'ghcr.io/acme/api:v1',
        command: 'bun run backup',
        env: { API_TOKEN: 'secret-value' },
    }
    const source = {
        resolve: () => Effect.succeed(workload),
    }
    const roles: Record<string, readonly string[]> = {
        [OWNER]: ['owner', 'maintainer', 'deployer', 'member'],
        [MEMBER]: ['member'],
    }
    const access = {
        assertProjectAccess: (
            projectId: string,
            requesterId: string,
            allowed: readonly string[]
        ) => {
            if (projectId !== PROJECT_ID) {
                return Effect.fail({
                    _tag: 'ProjectNotFound',
                    projectId,
                })
            }
            const granted = roles[requesterId] ?? []
            if (!granted.some((role) => allowed.includes(role))) {
                return Effect.fail({
                    _tag: 'ProjectAccessDenied',
                    message: 'You do not have permission',
                    projectId,
                })
            }
            return Effect.void
        },
    }
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    ScheduleExecutorRepository,
                    repository as never
                ),
                Effect.provideService(
                    ScheduleExecutorAdapters,
                    adapters.shape as never
                ),
                Effect.provideService(ScheduleExecutorSource, source as never),
                Effect.provideService(ProjectAccessService, access as never)
            ) as Effect.Effect<A, E>
        )
    return {
        repository,
        adapters: adapters.calls,
        state,
        run,
        service: new ScheduleExecutorService.live(),
    }
}

const k8sConfigureBody = {
    provider: 'kubernetes' as const,
    clusterId: 'cluster-a',
    namespace: 'jobs',
    jobName: 'nightly',
    idempotencyKey: 'create-1',
}

describe('ScheduleExecutorService configure + idempotency', () => {
    it('provisions a Kubernetes CronJob, persists mapping/ledger and replays same key without duplicate API call', async () => {
        const h = makeHarness({})
        const first = await h.run(
            h.service.configure({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: k8sConfigureBody,
            })
        )
        expect(first.mapping).toMatchObject({
            provider: 'kubernetes',
            clusterId: 'cluster-a',
            namespace: 'jobs',
            jobName: 'nightly',
            status: 'provisioned',
            externalUid: 'uid-1',
            externalName: 'nightly',
            rowVersion: 2,
            lastError: null,
            refusalCode: null,
            dependency: null,
        })
        expect(first.mapping?.specHash).toMatch(/^[0-9a-f]{64}$/)
        expect(first.operation).toMatchObject({
            operation: 'create',
            status: 'succeeded',
            idempotencyKey: 'create-1',
            actorId: OWNER,
            externalUid: 'uid-1',
            externalName: 'nightly',
            refusalCode: null,
        })
        expect(first.operation.requestHash).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(first.operation.detail)).not.toContain(
            'secret-value'
        )
        expect(JSON.stringify(first.operation.detail)).not.toContain(
            'k8s-token'
        )

        expect(h.adapters.applyK8s).toHaveLength(1)
        const manifest = h.adapters.applyK8s[0] as {
            metadata: { labels: Record<string, string>; namespace: string }
            spec: Record<string, unknown>
        }
        expect(manifest.metadata.namespace).toBe('jobs')
        expect(manifest.metadata.labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_by': 'schedule_executor',
            'deployer.organization_id': 'org-1',
            'deployer.project_id': PROJECT_ID,
            'deployer.service_id': SERVICE_ID,
            'deployer.schedule_id': SCHEDULE_ID,
        })
        expect(manifest.spec).toMatchObject({
            schedule: '0 3 * * *',
            suspend: false,
            concurrencyPolicy: 'Forbid',
        })

        const replay = await h.run(
            h.service.configure({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: k8sConfigureBody,
            })
        )
        expect(replay.operation.id).toBe(first.operation.id)
        expect(replay.mapping?.status).toBe('provisioned')
        expect(h.adapters.applyK8s).toHaveLength(1)

        await expect(
            h.run(
                h.service.configure({
                    scheduleId: SCHEDULE_ID,
                    requesterId: OWNER,
                    body: {
                        ...k8sConfigureBody,
                        jobName: 'nightly-other',
                    },
                })
            )
        ).rejects.toBeInstanceOf(ScheduleExecutorIdempotencyConflict)
        expect(h.adapters.applyK8s).toHaveLength(1)

        const state = await h.run(
            h.service.status({
                scheduleId: SCHEDULE_ID,
                requesterId: MEMBER,
                limit: 20,
            })
        )
        expect(state.mappings).toHaveLength(1)
        expect(state.operations).toHaveLength(1)
    })

    it('provisions a Nomad periodic job with ownership meta and supports suspend/resume/trigger/delete', async () => {
        const h = makeHarness({ schedule: nomadSchedule() })
        const created = await h.run(
            h.service.configure({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    provider: 'nomad',
                    namespace: 'batch',
                    datacenter: 'dc1',
                    jobName: 'nightly',
                    idempotencyKey: 'create-nomad',
                },
            })
        )
        expect(created.mapping).toMatchObject({
            provider: 'nomad',
            clusterId: '',
            namespace: 'batch',
            datacenter: 'dc1',
            status: 'provisioned',
            externalName: 'nightly',
            rowVersion: 2,
        })
        expect(h.adapters.submitNomad).toHaveLength(1)
        expect(h.adapters.submitNomad[0]).toMatchObject({
            ID: 'nightly',
            Namespace: 'batch',
            Type: 'batch',
            Stop: false,
            Periodic: { Specs: ['0 3 * * *'] },
            Meta: expect.objectContaining({
                'deployer.managed': 'true',
                'deployer.schedule_id': SCHEDULE_ID,
            }),
        })
        const expected = { provider: 'nomad' as const, expectedRowVersion: 2 }

        const suspended = await h.run(
            h.service.suspend({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: { ...expected, idempotencyKey: 'suspend-1' },
            })
        )
        expect(suspended.mapping?.status).toBe('suspended')
        expect(suspended.mapping?.rowVersion).toBe(3)
        expect(h.adapters.stopNomad).toEqual([
            { jobId: 'nightly', purge: false },
        ])

        const resumed = await h.run(
            h.service.resume({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    provider: 'nomad',
                    expectedRowVersion: 3,
                    idempotencyKey: 'resume-1',
                },
            })
        )
        expect(resumed.mapping?.status).toBe('provisioned')
        expect(resumed.mapping?.rowVersion).toBe(4)
        expect(h.adapters.submitNomad).toHaveLength(2)
        expect(h.adapters.submitNomad[1]).toMatchObject({ Stop: false })

        const triggered = await h.run(
            h.service.trigger({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    provider: 'nomad',
                    expectedRowVersion: 4,
                    idempotencyKey: 'trigger-1',
                },
            })
        )
        expect(triggered.operation.status).toBe('succeeded')
        expect(triggered.operation.detail).toMatchObject({
            provider: 'nomad',
            operation: 'trigger',
            owner: 'nightly',
            created: true,
        })
        expect(h.adapters.getNomad).toEqual([
            'nightly',
            expect.stringMatching(/^nightly-t-/),
        ])
        const submittedTrigger = h.adapters.submitNomad[2]
        expect(submittedTrigger).toMatchObject({
            Type: 'batch',
            Stop: false,
            Meta: expect.objectContaining({
                'deployer.schedule_id': SCHEDULE_ID,
            }),
        })
        expect(submittedTrigger?.Periodic).toBeUndefined()
        const triggerReplay = await h.run(
            h.service.trigger({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    provider: 'nomad',
                    expectedRowVersion: 4,
                    idempotencyKey: 'trigger-1',
                },
            })
        )
        expect(triggerReplay.operation.id).toBe(triggered.operation.id)
        expect(h.adapters.submitNomad).toHaveLength(3)

        const deleted = await h.run(
            h.service.delete({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                query: {
                    provider: 'nomad',
                    expectedRowVersion: 4,
                    idempotencyKey: 'delete-1',
                },
            })
        )
        expect(deleted.mapping?.status).toBe('deleted')
        expect(deleted.mapping?.rowVersion).toBe(5)
        expect(h.adapters.stopNomad.at(-1)).toEqual({
            jobId: 'nightly',
            purge: true,
        })
    })
})

describe('ScheduleExecutorService lifecycle + concurrency + sync honesty', () => {
    it('runs update/suspend/resume/trigger/sync/delete with conditional rowVersion and audit ledger', async () => {
        const h = makeHarness({})
        await h.run(
            h.service.configure({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: k8sConfigureBody,
            })
        )
        const update = await h.run(
            h.service.update({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    ...k8sConfigureBody,
                    expectedRowVersion: 2,
                    idempotencyKey: 'update-1',
                },
            })
        )
        expect(update.mapping?.rowVersion).toBe(3)
        expect(h.adapters.applyK8s).toHaveLength(2)

        const stale = await h
            .run(
                h.service.suspend({
                    scheduleId: SCHEDULE_ID,
                    requesterId: OWNER,
                    body: {
                        provider: 'kubernetes',
                        expectedRowVersion: 1,
                        idempotencyKey: 'stale-suspend',
                    },
                })
            )
            .catch((error: unknown) => error)
        expect(stale).toBeInstanceOf(RuntimeConflict)
        expect(h.adapters.suspendK8s).toHaveLength(0)

        const suspended = await h.run(
            h.service.suspend({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    provider: 'kubernetes',
                    expectedRowVersion: 3,
                    idempotencyKey: 'suspend-1',
                },
            })
        )
        expect(suspended.mapping?.status).toBe('suspended')
        expect(suspended.mapping?.rowVersion).toBe(4)
        expect(h.adapters.suspendK8s).toEqual([true])

        const resumed = await h.run(
            h.service.resume({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    provider: 'kubernetes',
                    expectedRowVersion: 4,
                    idempotencyKey: 'resume-1',
                },
            })
        )
        expect(resumed.mapping?.status).toBe('provisioned')
        expect(resumed.mapping?.rowVersion).toBe(5)
        expect(h.adapters.suspendK8s).toEqual([true, false])

        const triggered = await h.run(
            h.service.trigger({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    provider: 'kubernetes',
                    expectedRowVersion: 5,
                    idempotencyKey: 'trigger-1',
                },
            })
        )
        expect(triggered.operation.detail).toMatchObject({
            provider: 'kubernetes',
            operation: 'trigger',
            created: true,
            owner: 'nightly',
        })
        expect(h.adapters.createK8sJob).toHaveLength(1)
        const triggerManifest = h.adapters.createK8sJob[0] as {
            metadata: {
                labels: Record<string, string>
                ownerReferences: { uid: string }[]
            }
            spec: Record<string, unknown>
        }
        expect(triggerManifest.metadata.labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.schedule_id': SCHEDULE_ID,
        })
        expect(triggerManifest.metadata.ownerReferences[0]?.uid).toBe('uid-1')

        h.state.getK8s = Effect.succeed({
            metadata: { name: 'nightly', uid: 'uid-1', namespace: 'jobs' },
            spec: { suspend: false },
            status: { active: 2, lastSuccessfulTime: '2026-12-16T00:00:00Z' },
        })
        const synced = await h.run(
            h.service.sync({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    provider: 'kubernetes',
                    expectedRowVersion: 5,
                    idempotencyKey: 'sync-1',
                },
            })
        )
        expect(synced.mapping?.status).toBe('active')
        expect(synced.mapping?.rowVersion).toBe(6)
        expect(synced.operation.detail).toMatchObject({
            status: 'active',
            active: 2,
            lastSuccessfulTime: '2026-12-16T00:00:00Z',
        })

        const deleted = await h.run(
            h.service.delete({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                query: {
                    provider: 'kubernetes',
                    expectedRowVersion: 6,
                    idempotencyKey: 'delete-1',
                },
            })
        )
        expect(deleted.mapping?.status).toBe('deleted')
        expect(deleted.mapping?.rowVersion).toBe(7)
        expect(h.adapters.deleteK8s).toEqual(['nightly'])

        const ledger = await h.run(
            h.service.operations({
                scheduleId: SCHEDULE_ID,
                requesterId: MEMBER,
                limit: 50,
            })
        )
        expect(ledger.data.map((row) => row.operation).sort()).toEqual(
            [
                'create',
                'delete',
                'resume',
                'suspend',
                'sync',
                'trigger',
                'update',
            ].sort()
        )
        expect(
            ledger.data.every(
                (row) =>
                    row.actorId === OWNER &&
                    row.organizationId === 'org-1' &&
                    row.projectId === PROJECT_ID &&
                    row.serviceId === SERVICE_ID
            )
        ).toBe(true)
    })

    it('persists sync upstream failure as unknown (never active) with refusal fields, then honest provisioned after recovery', async () => {
        const h = makeHarness({})
        await h.run(
            h.service.configure({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: k8sConfigureBody,
            })
        )
        h.state.getK8s = Effect.fail(
            upstreamFailed({
                provider: 'kubernetes',
                operation: 'GET',
                status: 503,
                reason: 'Kubernetes API GET failed with HTTP 503',
            })
        )
        await expect(
            h.run(
                h.service.sync({
                    scheduleId: SCHEDULE_ID,
                    requesterId: OWNER,
                    body: {
                        provider: 'kubernetes',
                        expectedRowVersion: 2,
                        idempotencyKey: 'sync-fail',
                    },
                })
            )
        ).rejects.toBeInstanceOf(ScheduleExecutorUpstreamFailed)

        const failedState = await h.run(
            h.service.status({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                limit: 20,
            })
        )
        expect(failedState.mappings[0]).toMatchObject({
            status: 'unknown',
            refusalCode: 'upstream_failed',
            dependency: 'kubernetes-api',
            rowVersion: 3,
        })
        expect(failedState.mappings[0]?.lastError).toContain('HTTP 503')
        expect(failedState.mappings[0]?.status).not.toBe('active')
        expect(
            failedState.operations.find(
                (row) => row.idempotencyKey === 'sync-fail'
            )
        ).toMatchObject({
            status: 'failed',
            refusalCode: 'upstream_failed',
            dependency: null,
        })

        h.state.getK8s = Effect.succeed({
            metadata: { name: 'nightly', uid: 'uid-1', namespace: 'jobs' },
            spec: { suspend: false },
            status: { active: 0 },
        })
        const recovered = await h.run(
            h.service.sync({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: {
                    provider: 'kubernetes',
                    expectedRowVersion: 3,
                    idempotencyKey: 'sync-ok',
                },
            })
        )
        expect(recovered.mapping?.status).toBe('provisioned')
        expect(recovered.mapping?.lastError).toBeNull()
        expect(recovered.mapping?.rowVersion).toBe(4)
    })

    it('persists partial external failure as failed mapping/operation and rethrows typed error', async () => {
        const h = makeHarness({})
        h.state.applyK8s = Effect.fail(
            upstreamFailed({
                provider: 'kubernetes',
                operation: 'PATCH',
                status: 500,
                reason: 'Kubernetes API PATCH failed with HTTP 500',
            })
        )
        await expect(
            h.run(
                h.service.configure({
                    scheduleId: SCHEDULE_ID,
                    requesterId: OWNER,
                    body: k8sConfigureBody,
                })
            )
        ).rejects.toBeInstanceOf(ScheduleExecutorUpstreamFailed)

        const state = await h.run(
            h.service.status({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                limit: 20,
            })
        )
        expect(state.mappings).toHaveLength(1)
        expect(state.mappings[0]).toMatchObject({
            status: 'failed',
            refusalCode: 'upstream_failed',
            rowVersion: 2,
        })
        expect(state.mappings[0]?.lastError).toContain('HTTP 500')
        expect(state.operations).toHaveLength(1)
        expect(state.operations[0]).toMatchObject({
            status: 'failed',
            refusalCode: 'upstream_failed',
            error: expect.stringContaining('HTTP 500'),
        })
    })

    it('persists typed dependency refusal operation for missing Kubernetes credentials', async () => {
        const h = makeHarness({})
        h.state.resolveK8s = Effect.fail(
            dependencyMissing({
                dependency: 'kubernetes-cluster-credentials',
                manualPath:
                    'Configure the cluster credentials or apply manually.',
                reason: 'No Kubernetes credentials are present',
            })
        )
        const error = await h
            .run(
                h.service.configure({
                    scheduleId: SCHEDULE_ID,
                    requesterId: OWNER,
                    body: k8sConfigureBody,
                })
            )
            .catch((failure: unknown) => failure)
        expect(error).toBeInstanceOf(ScheduleExecutorDependencyMissing)
        expect((error as ScheduleExecutorDependencyMissing).dependency).toBe(
            'kubernetes-cluster-credentials'
        )
        const state = await h.run(
            h.service.status({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                limit: 20,
            })
        )
        expect(state.mappings).toHaveLength(0)
        expect(state.operations).toHaveLength(1)
        expect(state.operations[0]).toMatchObject({
            status: 'refused',
            refusalCode: 'dependency_missing',
            dependency: 'kubernetes-cluster-credentials',
            manualPath: 'Configure the cluster credentials or apply manually.',
        })
        expect(h.adapters.applyK8s).toHaveLength(0)
    })

    it('refuses interval schedules typed and persists the refused operation', async () => {
        const h = makeHarness({
            schedule: k8sSchedule({ kind: 'interval', expression: '15m' }),
        })
        const error = await h
            .run(
                h.service.configure({
                    scheduleId: SCHEDULE_ID,
                    requesterId: OWNER,
                    body: k8sConfigureBody,
                })
            )
            .catch((failure: unknown) => failure)
        expect(error).toBeInstanceOf(ScheduleExecutorRefused)
        expect((error as ScheduleExecutorRefused).code).toBe(
            'interval_unsupported'
        )
        expect(h.adapters.applyK8s).toHaveLength(0)
        const operations = await h.run(
            h.service.operations({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                limit: 20,
            })
        )
        expect(operations.data[0]).toMatchObject({
            status: 'refused',
            refusalCode: 'interval_unsupported',
        })
    })

    it('rejects cross-tenant callers and tampered mapping scopes without external calls', async () => {
        const h = makeHarness({})
        const denied = await h
            .run(
                h.service.configure({
                    scheduleId: SCHEDULE_ID,
                    requesterId: STRANGER,
                    body: k8sConfigureBody,
                })
            )
            .catch((failure: unknown) => failure)
        expect(denied).toBeInstanceOf(RuntimeForbidden)
        expect(h.adapters.applyK8s).toHaveLength(0)
        expect(h.repository.operations.size).toBe(0)

        const created = await h.run(
            h.service.configure({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: k8sConfigureBody,
            })
        )
        const stored = h.repository.mappings.get(created.mapping!.id)!
        h.repository.mappings.set(stored.id, {
            ...stored,
            projectId: '99999999-9999-4999-8999-999999999999',
        })
        const tampered = await h
            .run(
                h.service.status({
                    scheduleId: SCHEDULE_ID,
                    requesterId: OWNER,
                    limit: 20,
                })
            )
            .catch((failure: unknown) => failure)
        expect(tampered).toBeInstanceOf(ScheduleExecutorRefused)
        expect((tampered as ScheduleExecutorRefused).code).toBe(
            'mapping_scope_mismatch'
        )
        const suspended = await h
            .run(
                h.service.suspend({
                    scheduleId: SCHEDULE_ID,
                    requesterId: OWNER,
                    body: {
                        provider: 'kubernetes',
                        expectedRowVersion: 2,
                        idempotencyKey: 'suspend-tampered',
                    },
                })
            )
            .catch((failure: unknown) => failure)
        expect(suspended).toBeInstanceOf(ScheduleExecutorRefused)
        expect((suspended as ScheduleExecutorRefused).code).toBe(
            'mapping_scope_mismatch'
        )
        expect(h.adapters.suspendK8s).toHaveLength(0)
    })

    it('rejects external resource ownership conflict across schedules without a second API call', async () => {
        const otherScheduleId = '99999999-9999-4999-8999-999999999999'
        const h = makeHarness({
            schedules: [
                k8sSchedule(),
                k8sSchedule({
                    id: otherScheduleId,
                    serviceId: '88888888-8888-4888-8888-888888888888',
                }),
            ],
        })
        await h.run(
            h.service.configure({
                scheduleId: SCHEDULE_ID,
                requesterId: OWNER,
                body: k8sConfigureBody,
            })
        )
        const conflict = await h
            .run(
                h.service.configure({
                    scheduleId: otherScheduleId,
                    requesterId: OWNER,
                    body: {
                        ...k8sConfigureBody,
                        idempotencyKey: 'create-other',
                    },
                })
            )
            .catch((failure: unknown) => failure)
        expect(conflict).toBeInstanceOf(ScheduleExecutorRefused)
        expect((conflict as ScheduleExecutorRefused).code).toBe(
            'ownership_conflict'
        )
        expect(h.adapters.applyK8s).toHaveLength(1)
        const operations = await h.run(
            h.service.operations({
                scheduleId: otherScheduleId,
                requesterId: OWNER,
                limit: 20,
            })
        )
        expect(operations.data[0]).toMatchObject({
            status: 'refused',
            refusalCode: 'ownership_conflict',
        })
    })

    it('requires write role for mutations and allows read member', async () => {
        const h = makeHarness({})
        const denied = await h
            .run(
                h.service.configure({
                    scheduleId: SCHEDULE_ID,
                    requesterId: MEMBER,
                    body: k8sConfigureBody,
                })
            )
            .catch((failure: unknown) => failure)
        expect(denied).toBeInstanceOf(RuntimeForbidden)
        const state = await h.run(
            h.service.status({
                scheduleId: SCHEDULE_ID,
                requesterId: MEMBER,
                limit: 20,
            })
        )
        expect(state.mappings).toEqual([])
    })
})
