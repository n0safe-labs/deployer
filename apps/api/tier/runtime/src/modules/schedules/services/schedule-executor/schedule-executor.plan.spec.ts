import { describe, expect, it } from 'vitest'

import { DEFAULT_SECURITY_SCAN_POLICY } from '../../../deployment/services/deployment-security-scan/deployment-security-scan.policy'

import {
    buildScheduleContainerPlan,
    type ScheduleContainerPlan,
    type ScheduleExecutionPlan,
    type SchedulePlanResult,
} from './schedule-executor.plan'

import type { ResolvedDeploymentSettings } from '../../../deployment/services/deployment-request-resolution/deployment-request-resolution'

const settings = (
    overrides: Partial<ResolvedDeploymentSettings> = {}
): ResolvedDeploymentSettings => ({
    source: {
        sourceType: 'custom',
        customData: { containerImage: 'ghcr.io/acme/api:v1' },
    },
    builder: 'external',
    runner: 'docker',
    runtimeRunnerOptions: { runner: 'docker' },
    lifecycleCommands: null,
    buildResources: null,
    securityScan: DEFAULT_SECURITY_SCAN_POLICY,
    patches: [],
    effectiveConfig: {},
    ...overrides,
})

const job = (
    overrides: Partial<
        Parameters<typeof buildScheduleContainerPlan>[0]['schedule']
    > = {}
) => ({
    scheduleId: '11111111-1111-1111-1111-111111111111',
    serviceId: '22222222-2222-2222-2222-222222222222',
    name: 'nightly-backup',
    command: 'bun run backup',
    steps: [],
    timeoutSeconds: 120,
    ttlSeconds: 600,
    retries: 2,
    ...overrides,
})

const build = (
    overrides: Partial<Parameters<typeof buildScheduleContainerPlan>[0]> = {}
) =>
    buildScheduleContainerPlan({
        schedule: job(),
        settings: settings(),
        workload: {
            deploymentId: 'deployment-1',
            containerName: 'deployer-api-live',
            containerImage: 'ghcr.io/acme/api:abc123',
            environment: 'production',
        },
        environment: { DATABASE_URL: 'postgres://db', 'bad-key': 'x' },
        projectId: '33333333-3333-3333-3333-333333333333',
        runId: '44444444-4444-4444-4444-444444444444',
        platformPrefix: null,
        swarmActive: false,
        ...overrides,
    })

function isContainerPlan(
    plan: ScheduleExecutionPlan
): plan is ScheduleContainerPlan {
    return plan.provider !== 'kubernetes' && plan.provider !== 'nomad'
}

function containerPlanOf(
    result: SchedulePlanResult
): ScheduleContainerPlan | null {
    if (!result.ok) return null
    if (!isContainerPlan(result.plan)) {
        throw new Error(
            `expected a container plan, got ${result.plan.provider}`
        )
    }
    return result.plan
}

describe('buildScheduleContainerPlan', () => {
    it('treats a single command as one implicit step', () => {
        const result = build()
        expect(result.ok).toBe(true)
        if (!result.ok) return
        if (!isContainerPlan(result.plan))
            throw new Error('expected container plan')

        expect(result.plan.steps).toHaveLength(1)
        expect(result.plan.steps[0]).toMatchObject({
            name: 'run',
            image: 'ghcr.io/acme/api:abc123',
            command: 'bun run backup',
            env: ['DATABASE_URL=postgres://db'],
            timeoutMs: 120_000,
        })
        expect(result.plan.networkMode).toBe('deployer-platform-overlay')
        expect(result.plan.attempts).toBe(3)
        expect(result.plan.ttlMs).toBe(600_000)
    })

    it('builds ordered steps with their own image, env and timeout', () => {
        const result = build({
            schedule: job({
                command: null,
                steps: [
                    {
                        name: 'fetch',
                        image: 'ghcr.io/acme/fetch:v2',
                        command: 'bun run fetch',
                        env: { FETCH_ONLY: '1' },
                        timeoutSeconds: 30,
                    },
                    {
                        name: 'transform',
                        image: null,
                        command: 'bun run transform',
                        env: {},
                        timeoutSeconds: null,
                    },
                ],
            }),
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        if (!isContainerPlan(result.plan))
            throw new Error('expected container plan')

        expect(result.plan.steps).toEqual([
            {
                name: 'fetch',
                image: 'ghcr.io/acme/fetch:v2',
                command: 'bun run fetch',
                env: ['DATABASE_URL=postgres://db', 'FETCH_ONLY=1'],
                timeoutMs: 30_000,
            },
            {
                name: 'transform',
                image: 'ghcr.io/acme/api:abc123',
                command: 'bun run transform',
                env: ['DATABASE_URL=postgres://db'],
                timeoutMs: 120_000,
            },
        ])
    })

    it('publishes no host ports unless the service declares them', () => {
        const noPorts = build()
        expect(containerPlanOf(noPorts)?.ports).toEqual([])

        const withPorts = build({
            settings: settings({
                runtimeRunnerOptions: {
                    runner: 'docker',
                    portMappings: [
                        {
                            containerPort: 8080,
                            hostPort: 18080,
                            protocol: 'tcp',
                        },
                        { containerPort: 9090, protocol: 'tcp' },
                    ],
                },
            }),
        })
        expect(containerPlanOf(withPorts)?.ports).toEqual([
            { containerPort: 8080, hostPort: 18080, protocol: 'tcp' },
            { containerPort: 9090, protocol: 'tcp' },
        ])
    })

    it('labels the container as a schedule run of the service', () => {
        const result = build()
        expect(result.ok).toBe(true)
        if (!result.ok) return
        if (!isContainerPlan(result.plan))
            throw new Error('expected container plan')

        expect(result.plan.labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_by': 'service_schedule',
            'deployer.service_id': '22222222-2222-2222-2222-222222222222',
            'deployer.schedule_id': '11111111-1111-1111-1111-111111111111',
            'deployer.schedule_run_id': '44444444-4444-4444-4444-444444444444',
            'deployer.environment': 'production',
        })
        expect(result.plan.containerName).toContain('444444444444')
    })

    it('carries the workload mounts into the job', () => {
        const result = build({
            settings: settings({
                runtimeRunnerOptions: {
                    runner: 'docker',
                    mounts: [
                        {
                            type: 'volume',
                            source: 'api-uploads',
                            target: '/data',
                            readOnly: true,
                        },
                    ],
                },
            }),
        })
        expect(containerPlanOf(result)?.mounts).toEqual([
            {
                type: 'volume',
                source: 'api-uploads',
                target: '/data',
                readOnly: true,
            },
        ])
    })

    it('refuses a schedule with no command', () => {
        const result = build({ schedule: job({ command: '   ' }) })
        expect(result).toEqual({
            ok: false,
            reason: "Schedule 'nightly-backup' has no command to run",
        })
    })

    it('runs a step without a command through the image entrypoint', () => {
        const result = build({
            schedule: job({
                command: null,
                steps: [
                    {
                        name: 'fetch',
                        image: null,
                        command: '   ',
                        env: {},
                        timeoutSeconds: null,
                    },
                ],
            }),
        })
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(containerPlanOf(result)?.steps[0]?.command).toBeNull()
        }
    })

    it('refuses when neither the workload nor the provider names an image', () => {
        const result = build({
            workload: null,
        })
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.reason).toContain('No container image was produced')
    })

    it('marks the plan for the Swarm executor on an active swarm instead of refusing', () => {
        const local = build()
        expect(containerPlanOf(local)?.swarm).toBe(false)

        const swarm = build({ swarmActive: true })
        expect(swarm.ok).toBe(true)
        expect(containerPlanOf(swarm)?.swarm).toBe(true)
    })
})

describe('schedule placement plans', () => {
    it('keeps the Docker container plan as the default placement', () => {
        const result = build()
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.plan.provider).toBe('docker')
        if (result.plan.provider !== 'docker') return
        expect(result.plan.containerName).toContain('444444444444')
    })

    it('refuses Kubernetes placement when clusterId is missing', () => {
        const result = build({
            schedule: job({
                placement: {
                    provider: 'kubernetes',
                    namespace: 'jobs',
                },
            }),
        })
        expect(result).toEqual({
            ok: false,
            reason: expect.stringContaining('clusterId'),
        })
    })

    it('refuses Kubernetes placement when namespace is missing', () => {
        const result = build({
            schedule: job({
                placement: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                },
            }),
        })
        expect(result).toEqual({
            ok: false,
            reason: expect.stringContaining('namespace'),
        })
    })

    it('builds a real batch/v1 Job per step for Kubernetes placement', () => {
        const result = build({
            schedule: job({
                placement: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'jobs',
                    jobName: 'Nightly_Backup',
                },
                command: null,
                steps: [
                    {
                        name: 'fetch',
                        image: 'postgres:17',
                        command: 'pg_dump app',
                        env: { FETCH_ONLY: '1' },
                        timeoutSeconds: 30,
                    },
                    {
                        name: 'upload',
                        image: null,
                        command: 'rclone copy /backup remote',
                        env: {},
                        timeoutSeconds: null,
                    },
                ],
            }),
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.plan.provider).toBe('kubernetes')
        if (result.plan.provider !== 'kubernetes') return
        expect(result.plan.clusterId).toBe('cluster-a')
        expect(result.plan.namespace).toBe('jobs')
        expect(result.plan.jobs).toHaveLength(2)
        const first = result.plan.jobs[0]
        expect(first).toMatchObject({
            name: 'nightly-backup-s1',
            namespace: 'jobs',
            spec: {
                apiVersion: 'batch/v1',
                kind: 'Job',
                metadata: { name: 'nightly-backup-s1', namespace: 'jobs' },
                spec: {
                    backoffLimit: 3,
                    activeDeadlineSeconds: 30,
                    template: {
                        spec: {
                            restartPolicy: 'Never',
                            containers: [
                                {
                                    name: 'step',
                                    image: 'postgres:17',
                                    command: ['/bin/sh', '-lc', 'pg_dump app'],
                                    env: [
                                        {
                                            name: 'DATABASE_URL',
                                            value: 'postgres://db',
                                        },
                                        { name: 'FETCH_ONLY', value: '1' },
                                    ],
                                },
                            ],
                        },
                    },
                },
            },
        })
        expect(result.plan.jobs[1]).toMatchObject({
            name: 'nightly-backup-s2',
            spec: {
                spec: {
                    template: {
                        spec: {
                            containers: [{ image: 'ghcr.io/acme/api:abc123' }],
                        },
                    },
                },
            },
        })
    })

    it('refuses Nomad placement when datacenter is missing', () => {
        const result = build({
            schedule: job({
                placement: {
                    provider: 'nomad',
                    namespace: 'batch',
                },
            }),
        })
        expect(result).toEqual({
            ok: false,
            reason: expect.stringContaining('datacenter'),
        })
    })

    it('builds a real batch job spec for Nomad placement', () => {
        const result = build({
            schedule: job({
                placement: {
                    provider: 'nomad',
                    clusterId: 'nomad-a',
                    namespace: 'batch',
                    datacenter: 'dc2',
                    jobName: 'nightly-backup',
                },
            }),
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.plan.provider).toBe('nomad')
        if (result.plan.provider !== 'nomad') return
        expect(result.plan.clusterId).toBe('nomad-a')
        expect(result.plan.namespace).toBe('batch')
        expect(result.plan.datacenter).toBe('dc2')
        expect(result.plan.jobs).toHaveLength(1)
        expect(result.plan.jobs[0]).toMatchObject({
            name: 'nightly-backup',
            namespace: 'batch',
            datacenter: 'dc2',
            spec: {
                ID: 'nightly-backup',
                Type: 'batch',
                Datacenters: ['dc2'],
                TaskGroups: [
                    {
                        Name: 'schedule',
                        Count: 1,
                        Tasks: [
                            {
                                Name: 'step',
                                Driver: 'docker',
                                Config: {
                                    image: 'ghcr.io/acme/api:abc123',
                                    command: '/bin/sh',
                                    args: ['-lc', 'bun run backup'],
                                },
                                Env: { DATABASE_URL: 'postgres://db' },
                            },
                        ],
                    },
                ],
            },
        })
    })
})
