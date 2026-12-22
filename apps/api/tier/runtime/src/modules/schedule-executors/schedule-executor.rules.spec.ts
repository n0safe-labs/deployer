import { describe, expect, it } from 'vitest'

import {
    boundKubernetesNamespace,
    boundNomadNamespace,
    buildKubernetesCronJobManifest,
    buildKubernetesTriggerJob,
    buildNomadPeriodicJobManifest,
    buildNomadTriggerJob,
    kubernetesTriggerJobName,
    nomadTriggerJobName,
    ownershipLabels,
    parseKubernetesCronJobStatus,
    parseNomadJobStatus,
    redactDetail,
    requestHashOf,
    specHashOf,
    validatePlacementConfig,
    type ExecutorSchedule,
} from './schedule-executor.rules'
import {
    ScheduleExecutorDependencyMissing,
    ScheduleExecutorRefused,
} from './schedule-executor.errors'

const schedule = (
    overrides: Partial<ExecutorSchedule> = {}
): ExecutorSchedule => ({
    id: '11111111-1111-4111-8111-111111111111',
    serviceId: '22222222-2222-4222-8222-222222222222',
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
})

const scope = {
    scheduleId: schedule().id,
    serviceId: schedule().serviceId,
    organizationId: 'org-1',
    projectId: '33333333-3333-4333-8333-333333333333',
}

const workload = {
    image: 'ghcr.io/acme/api:v1',
    command: 'bun run backup',
    env: { B_TOKEN: 'two', A_TOKEN: 'one' },
}

const refusalOf = (fn: () => unknown): unknown => {
    try {
        fn()
    } catch (error) {
        return error
    }
    throw new Error('expected refusal')
}

describe('schedule executor placement validation', () => {
    it('accepts a five-field cron Kubernetes placement and derives a valid job name', () => {
        const result = validatePlacementConfig({
            schedule: schedule({ placement: { provider: 'kubernetes' } }),
            config: {
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'jobs',
            },
        })
        expect(result).toMatchObject({
            provider: 'kubernetes',
            clusterId: 'cluster-a',
            namespace: 'jobs',
            jobName: expect.stringMatching(/^deployer-sched-/),
        })
    })

    it('refuses interval schedules for both external providers with typed refusal', () => {
        for (const provider of ['kubernetes', 'nomad'] as const) {
            const error = refusalOf(() =>
                validatePlacementConfig({
                    schedule: schedule({
                        kind: 'interval',
                        expression: '15m',
                        placement:
                            provider === 'kubernetes'
                                ? { provider }
                                : { provider, datacenter: 'dc1' },
                    }),
                    config: {
                        provider,
                        clusterId:
                            provider === 'kubernetes' ? 'cluster-a' : undefined,
                        namespace: provider === 'kubernetes' ? 'jobs' : 'batch',
                        datacenter: provider === 'nomad' ? 'dc1' : undefined,
                    },
                })
            )
            expect(error).toBeInstanceOf(ScheduleExecutorRefused)
            expect((error as ScheduleExecutorRefused).code).toBe(
                'interval_unsupported'
            )
            expect((error as ScheduleExecutorRefused).reason).toContain('cron')
        }
    })

    it('refuses invalid cron, macros, invalid names and namespace escape', () => {
        const badCron = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule({ expression: '0 90 * * *' }),
                config: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'jobs',
                },
            })
        )
        expect(badCron).toBeInstanceOf(ScheduleExecutorRefused)
        expect((badCron as ScheduleExecutorRefused).code).toBe('cron_invalid')

        const macro = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule({ expression: '@daily' }),
                config: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'jobs',
                },
            })
        )
        expect((macro as ScheduleExecutorRefused).code).toBe('cron_invalid')

        const badName = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule(),
                config: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'Jobs',
                    jobName: 'Nightly_Backup',
                },
            })
        )
        expect(badName).toBeInstanceOf(ScheduleExecutorRefused)
        expect((badName as ScheduleExecutorRefused).code).toBe(
            'namespace_invalid'
        )

        const badJob = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule(),
                config: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'jobs',
                    jobName: 'Bad_Name',
                },
            })
        )
        expect((badJob as ScheduleExecutorRefused).code).toBe('name_invalid')

        const escape = refusalOf(() =>
            boundKubernetesNamespace('jobs', 'kube-system')
        )
        expect(escape).toBeInstanceOf(ScheduleExecutorRefused)
        expect((escape as ScheduleExecutorRefused).code).toBe(
            'namespace_not_allowed'
        )
        expect(boundNomadNamespace('batch', 'batch')).toBe('batch')
        expect(boundNomadNamespace(null, '')).toBe('default')
        const nomadEscape = refusalOf(() =>
            boundNomadNamespace('batch', 'other')
        )
        expect((nomadEscape as ScheduleExecutorRefused).code).toBe(
            'namespace_not_allowed'
        )
    })

    it('refuses missing clusterId/namespace and Nomad clusterId with dependency+manual path', () => {
        const missingCluster = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule(),
                config: { provider: 'kubernetes', namespace: 'jobs' },
            })
        )
        expect(missingCluster).toBeInstanceOf(ScheduleExecutorDependencyMissing)
        expect(
            (missingCluster as ScheduleExecutorDependencyMissing).dependency
        ).toBe('kubernetes-cluster-id')
        expect(
            (missingCluster as ScheduleExecutorDependencyMissing).manualPath
        ).toContain('kubectl')

        const missingNs = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule(),
                config: { provider: 'kubernetes', clusterId: 'cluster-a' },
            })
        )
        expect(
            (missingNs as ScheduleExecutorDependencyMissing).dependency
        ).toBe('kubernetes-namespace')

        const nomadCluster = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule({
                    placement: { provider: 'nomad', datacenter: 'dc1' },
                }),
                config: {
                    provider: 'nomad',
                    clusterId: 'nomad-a',
                    namespace: 'batch',
                    datacenter: 'dc1',
                },
            })
        )
        expect(nomadCluster).toBeInstanceOf(ScheduleExecutorDependencyMissing)
        expect(
            (nomadCluster as ScheduleExecutorDependencyMissing).dependency
        ).toBe('nomad-cluster-registry')

        const mismatch = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule({
                    placement: { provider: 'nomad', datacenter: 'dc1' },
                }),
                config: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'jobs',
                },
            })
        )
        expect((mismatch as ScheduleExecutorRefused).code).toBe(
            'placement_mismatch'
        )
    })

    it('refuses multi-step and invalid Nomad names', () => {
        const multi = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule({
                    steps: [
                        { name: 'a', command: 'echo a' },
                        { name: 'b', command: 'echo b' },
                    ],
                    command: null,
                }),
                config: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'jobs',
                },
            })
        )
        expect((multi as ScheduleExecutorRefused).code).toBe(
            'multi_step_unsupported'
        )
        const badNomad = refusalOf(() =>
            validatePlacementConfig({
                schedule: schedule({
                    placement: { provider: 'nomad' },
                }),
                config: {
                    provider: 'nomad',
                    namespace: 'batch',
                    datacenter: 'dc 1',
                },
            })
        )
        expect((badNomad as ScheduleExecutorRefused).code).toBe('name_invalid')
    })
})

describe('schedule executor manifests and labels', () => {
    it('builds a real batch/v1 CronJob with server-derived ownership labels', () => {
        const placement = {
            provider: 'kubernetes' as const,
            clusterId: 'cluster-a',
            namespace: 'jobs',
            datacenter: '',
            jobName: 'nightly',
        }
        const manifest = buildKubernetesCronJobManifest({
            scope,
            schedule: schedule(),
            placement,
            workload,
        })
        expect(manifest).toMatchObject({
            apiVersion: 'batch/v1',
            kind: 'CronJob',
            metadata: {
                name: 'nightly',
                namespace: 'jobs',
                labels: {
                    'deployer.managed': 'true',
                    'deployer.managed_by': 'schedule_executor',
                    'deployer.organization_id': 'org-1',
                    'deployer.project_id': scope.projectId,
                    'deployer.service_id': scope.serviceId,
                    'deployer.schedule_id': scope.scheduleId,
                },
            },
            spec: {
                schedule: '0 3 * * *',
                suspend: false,
                concurrencyPolicy: 'Forbid',
                jobTemplate: {
                    spec: {
                        backoffLimit: 1,
                        activeDeadlineSeconds: 300,
                        template: {
                            spec: {
                                restartPolicy: 'Never',
                                containers: [
                                    {
                                        name: 'job',
                                        image: 'ghcr.io/acme/api:v1',
                                        command: [
                                            '/bin/sh',
                                            '-lc',
                                            'bun run backup',
                                        ],
                                        env: [
                                            { name: 'A_TOKEN', value: 'one' },
                                            { name: 'B_TOKEN', value: 'two' },
                                        ],
                                    },
                                ],
                            },
                        },
                    },
                },
            },
        })
        expect(specHashOf(manifest)).toMatch(/^[0-9a-f]{64}$/)
        expect(specHashOf(manifest)).toBe(specHashOf(manifest))
    })

    it('builds a real Nomad periodic batch job with ownership meta', () => {
        const manifest = buildNomadPeriodicJobManifest({
            scope,
            schedule: schedule({
                placement: {
                    provider: 'nomad',
                    namespace: 'batch',
                    datacenter: 'dc1',
                    jobName: 'nightly',
                },
                overlap: 'allow',
            }),
            placement: {
                provider: 'nomad',
                clusterId: '',
                namespace: 'batch',
                datacenter: 'dc1',
                jobName: 'nightly',
            },
            workload,
        })
        expect(manifest).toMatchObject({
            ID: 'nightly',
            Name: 'nightly',
            Namespace: 'batch',
            Datacenters: ['dc1'],
            Type: 'batch',
            Stop: false,
            Periodic: {
                Enabled: true,
                Specs: ['0 3 * * *'],
                ProhibitOverlap: false,
            },
            Meta: expect.objectContaining({
                'deployer.managed': 'true',
                'deployer.schedule_id': scope.scheduleId,
            }),
            TaskGroups: [
                expect.objectContaining({
                    Tasks: [
                        expect.objectContaining({
                            Driver: 'docker',
                            Config: expect.objectContaining({
                                image: 'ghcr.io/acme/api:v1',
                                command: '/bin/sh',
                                args: ['-lc', 'bun run backup'],
                            }),
                            Env: { A_TOKEN: 'one', B_TOKEN: 'two' },
                        }),
                    ],
                }),
            ],
        })
    })

    it('builds deterministic trigger names and manifests with owner reference + labels', () => {
        const first = kubernetesTriggerJobName({
            cronJobName: 'nightly',
            scheduleId: scope.scheduleId,
            idempotencyKey: 'key-1',
        })
        const second = kubernetesTriggerJobName({
            cronJobName: 'nightly',
            scheduleId: scope.scheduleId,
            idempotencyKey: 'key-1',
        })
        const other = kubernetesTriggerJobName({
            cronJobName: 'nightly',
            scheduleId: scope.scheduleId,
            idempotencyKey: 'key-2',
        })
        expect(first).toBe(second)
        expect(first).not.toBe(other)
        expect(first.length).toBeLessThanOrEqual(63)

        const labels = ownershipLabels(scope)
        const cronJob = {
            metadata: {
                name: 'nightly',
                namespace: 'jobs',
                uid: 'uid-1',
                labels,
            },
            spec: {
                jobTemplate: {
                    metadata: { labels },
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
        }
        const trigger = buildKubernetesTriggerJob({
            cronJob,
            name: first,
            namespace: 'jobs',
            labels,
        })
        expect(trigger).toMatchObject({
            apiVersion: 'batch/v1',
            kind: 'Job',
            metadata: {
                name: first,
                namespace: 'jobs',
                labels: expect.objectContaining({
                    'deployer.managed': 'true',
                    'deployer.schedule_id': scope.scheduleId,
                }),
                annotations: { 'cronjob.kubernetes.io/instantiate': 'manual' },
                ownerReferences: [
                    {
                        apiVersion: 'batch/v1',
                        kind: 'CronJob',
                        name: 'nightly',
                        uid: 'uid-1',
                        controller: true,
                    },
                ],
            },
            spec: expect.objectContaining({
                backoffLimit: 1,
                template: expect.any(Object),
            }),
        })

        const nomadName = nomadTriggerJobName({
            jobName: 'nightly',
            scheduleId: scope.scheduleId,
            idempotencyKey: 'key-1',
        })
        expect(nomadName).toMatch(/^nightly-t-[0-9a-f]{8}$/)
        const triggerNomad = buildNomadTriggerJob({
            periodicJob: {
                ID: 'nightly',
                Name: 'nightly',
                Namespace: 'batch',
                Periodic: { Specs: ['0 3 * * *'] },
                Meta: { existing: 'yes' },
                TaskGroups: [{ Name: 'schedule' }],
            },
            name: nomadName,
            labels,
        })
        expect(triggerNomad).toMatchObject({
            ID: nomadName,
            Name: nomadName,
            Type: 'batch',
            Stop: false,
            Meta: expect.objectContaining({
                existing: 'yes',
                'deployer.schedule_id': scope.scheduleId,
            }),
        })
        expect(triggerNomad.Periodic).toBeUndefined()
    })

    it('hashes requests deterministically and redacts secrets from operation detail', () => {
        const a = requestHashOf({
            operation: 'create',
            scheduleId: scope.scheduleId,
            provider: 'kubernetes',
            payload: { b: 2, a: 1 },
        })
        const b = requestHashOf({
            operation: 'create',
            scheduleId: scope.scheduleId,
            provider: 'kubernetes',
            payload: { a: 1, b: 2 },
        })
        expect(a).toBe(b)
        expect(a).toMatch(/^[0-9a-f]{64}$/)

        const detail = redactDetail({
            provider: 'kubernetes',
            token: 'secret-token',
            nested: { password: 'p', namespace: 'jobs' },
            authorization: 'Bearer x',
        })
        expect(detail).toEqual({
            provider: 'kubernetes',
            nested: { namespace: 'jobs' },
        })
    })
})

describe('schedule executor status parsers', () => {
    it('maps Kubernetes active/last timestamps/Job conditions without inventing active', () => {
        const deleted = parseKubernetesCronJobStatus(null, [])
        expect(deleted.status).toBe('deleted')

        const provisioned = parseKubernetesCronJobStatus(
            {
                metadata: { name: 'nightly', uid: 'uid-1' },
                spec: { suspend: false },
                status: { active: 0, lastScheduleTime: '2026-12-16T00:00:00Z' },
            },
            []
        )
        expect(provisioned.status).toBe('provisioned')
        expect(provisioned.detail).toMatchObject({
            active: 0,
            lastScheduleTime: '2026-12-16T00:00:00Z',
        })

        const active = parseKubernetesCronJobStatus(
            {
                metadata: { name: 'nightly', uid: 'uid-1' },
                spec: { suspend: false },
                status: {
                    active: 2,
                    lastScheduleTime: '2026-12-16T00:00:00Z',
                    lastSuccessfulTime: '2026-12-15T23:00:00Z',
                },
            },
            []
        )
        expect(active.status).toBe('active')

        const failed = parseKubernetesCronJobStatus(
            {
                metadata: { name: 'nightly', uid: 'uid-1' },
                spec: { suspend: false },
                status: { active: 0 },
            },
            [
                {
                    metadata: {
                        name: 'nightly-1',
                        creationTimestamp: '2026-12-16T00:00:00Z',
                    },
                    status: {
                        conditions: [
                            {
                                type: 'Failed',
                                status: 'True',
                                reason: 'BackoffLimitExceeded',
                                message: 'job failed',
                            },
                        ],
                    },
                },
            ]
        )
        expect(failed.status).toBe('failed')
        expect(failed.lastError).toBe('job failed')

        const suspended = parseKubernetesCronJobStatus(
            {
                metadata: { name: 'nightly' },
                spec: { suspend: true },
                status: {},
            },
            []
        )
        expect(suspended.status).toBe('suspended')
    })

    it('maps Nomad job status/allocation/deployment without inventing success', () => {
        expect(
            parseNomadJobStatus({
                job: null,
                allocations: [],
                deployment: null,
            }).status
        ).toBe('deleted')

        const provisioned = parseNomadJobStatus({
            job: { ID: 'nightly', Status: 'running', Stop: false },
            allocations: [],
            deployment: null,
        })
        expect(provisioned.status).toBe('provisioned')

        const active = parseNomadJobStatus({
            job: { ID: 'nightly', Status: 'running' },
            allocations: [{ ID: 'a1', ClientStatus: 'running', ModifyTime: 2 }],
            deployment: { Status: 'successful' },
        })
        expect(active.status).toBe('active')
        expect(active.detail).toMatchObject({
            allocations: { running: 1, total: 1 },
        })

        const failed = parseNomadJobStatus({
            job: { ID: 'nightly', Status: 'running' },
            allocations: [{ ID: 'a1', ClientStatus: 'failed', ModifyTime: 2 }],
            deployment: {
                Status: 'failed',
                StatusDescription: 'deadline',
            },
        })
        expect(failed.status).toBe('failed')
        expect(failed.lastError).toBe('deadline')

        const suspended = parseNomadJobStatus({
            job: { ID: 'nightly', Stop: true },
            allocations: [],
            deployment: null,
        })
        expect(suspended.status).toBe('suspended')
    })
})
