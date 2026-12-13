import { describe, expect, it } from 'vitest'

import {
    buildNomadJob,
    nomadJobName,
    NOMAD_TASK_GROUP,
    NOMAD_TASK_NAME,
} from './nomad-job'

const baseInput = {
    jobName: 'deployer-web-production',
    namespace: 'deployer',
    datacenters: ['dc1'],
    image: 'ghcr.io/acme/web:1',
    replicas: 3,
    port: 3000,
    labels: {
        'deployer.managed': 'true',
        'deployer.service_id': 'service-1',
    },
}

function taskGroup(job: Record<string, unknown>) {
    const groups = job.TaskGroups as Record<string, unknown>[]
    return groups[0]!
}

function task(job: Record<string, unknown>) {
    return (taskGroup(job).Tasks as Record<string, unknown>[])[0]!
}

describe('buildNomadJob', () => {
    it('builds a service job with env, resources, service stanza and labels', () => {
        const spec = buildNomadJob({
            ...baseInput,
            env: { NODE_ENV: 'production' },
            command: ['/bin/sh', '-c', 'node server.js'],
            resources: {
                cpuShares: 0.5,
                cpuReservationShares: 0.25,
                memoryLimitBytes: 268_435_456,
            },
            stopGraceSeconds: 30,
            updateParallelism: 2,
            progressDeadlineSeconds: 120,
        })
        const group = taskGroup(spec.job)
        const jobTask = task(spec.job)
        const service = (group.Services as Record<string, unknown>[])[0]!

        expect(spec.job).toMatchObject({
            ID: 'deployer-web-production',
            Name: 'deployer-web-production',
            Namespace: 'deployer',
            Datacenters: ['dc1'],
            Type: 'service',
            Meta: baseInput.labels,
        })
        expect(
            (spec.job.Update as Record<string, unknown>).ProgressDeadline
        ).toBe(120_000_000_000)
        expect(group).toMatchObject({
            Name: NOMAD_TASK_GROUP,
            Count: 3,
            Networks: [
                {
                    Mode: 'bridge',
                    DynamicPorts: [{ Label: 'http', To: 3000 }],
                },
            ],
        })
        expect(service).toMatchObject({
            Name: 'deployer-web-production',
            Provider: 'nomad',
            PortLabel: 'http',
            Tags: ['deployer.managed=true', 'deployer.service_id=service-1'],
        })
        expect(service.Checks).toBeUndefined()
        expect(jobTask).toMatchObject({
            Name: NOMAD_TASK_NAME,
            Driver: 'docker',
            Config: {
                image: 'ghcr.io/acme/web:1',
                force_pull: true,
                ports: ['http'],
                command: '/bin/sh',
                args: ['-c', 'node server.js'],
            },
            Env: { NODE_ENV: 'production' },
            Resources: { CPU: 250, MemoryMB: 256 },
            KillTimeout: 30_000_000_000,
        })
        expect((spec.job.Update as Record<string, unknown>).MaxParallel).toBe(2)
    })

    it('adds a native HTTP check when the saved health check is a plain GET', () => {
        const spec = buildNomadJob({
            ...baseInput,
            healthCheck: {
                path: '/health',
                port: 3000,
                scheme: 'http',
                intervalSeconds: 30,
                timeoutSeconds: 10,
                retries: 3,
                startPeriodSeconds: 5,
            },
        })
        const service = (
            taskGroup(spec.job).Services as Record<string, unknown>[]
        )[0]

        expect(service?.Checks).toEqual([
            expect.objectContaining({
                Type: 'http',
                Path: '/health',
                Protocol: 'http',
                PortLabel: 'http',
                Interval: 30_000_000_000,
                Timeout: 10_000_000_000,
                CheckRestart: { Limit: 3, Grace: 5_000_000_000 },
            }),
        ])
        expect((spec.job.Update as Record<string, unknown>).HealthCheck).toBe(
            'checks'
        )
    })

    it('uses a script check when the health check needs a shell expression', () => {
        const spec = buildNomadJob({
            ...baseInput,
            healthCheck: {
                path: '/health',
                port: 3000,
                scheme: 'http',
                intervalSeconds: 30,
                timeoutSeconds: 10,
                retries: 3,
                startPeriodSeconds: 0,
                command: 'curl -fsS http://127.0.0.1:3000/health',
            },
        })
        const service = (
            taskGroup(spec.job).Services as Record<string, unknown>[]
        )[0]
        expect((service?.Checks as Record<string, unknown>[])[0]).toMatchObject(
            {
                Type: 'script',
                Command: '/bin/sh',
                Args: ['-c', 'curl -fsS http://127.0.0.1:3000/health'],
            }
        )
    })

    it.each([
        ['any', 0, 'delay'],
        ['none', 1, 'fail'],
        ['on-failure', 4, 'fail'],
    ] as const)(
        'maps the %s restart policy to attempts=%i mode=%s',
        (policy, attempts, mode) => {
            const spec = buildNomadJob({
                ...baseInput,
                restartPolicy: policy,
                restartMaxAttempts: 4,
                restartDelaySeconds: 2,
            })
            expect(taskGroup(spec.job).RestartPolicy).toMatchObject({
                Attempts: attempts,
                Delay: 2_000_000_000,
                Mode: mode,
            })
        }
    )
    it.each([
        [undefined, true],
        ['rollback' as const, true],
        ['pause' as const, false],
        ['continue' as const, false],
    ])(
        'maps updateFailureAction=%s to AutoRevert=%s',
        (updateFailureAction, autoRevert) => {
            const spec = buildNomadJob({
                ...baseInput,
                updateFailureAction,
            })
            expect(
                (spec.job.Update as Record<string, unknown>).AutoRevert
            ).toBe(autoRevert)
        }
    )
})

describe('nomadJobName', () => {
    it('normalizes to a stable job id', () => {
        expect(nomadJobName('Deployer Web Production')).toBe(
            'deployer-web-production'
        )
        expect(nomadJobName('---')).toBe('app')
        expect(nomadJobName('a'.repeat(200)).length).toBe(128)
    })
})
