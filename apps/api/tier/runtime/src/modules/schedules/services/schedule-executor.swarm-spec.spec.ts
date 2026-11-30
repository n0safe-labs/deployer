import { describe, expect, it } from 'vitest'

import {
    buildScheduleSwarmServiceSpec,
    scheduleSwarmServiceName,
} from './schedule-executor.swarm-spec'

import type {
    ScheduleContainerPlan,
    ScheduleStepPlan,
} from './schedule-executor.plan'
import type { ScheduleSwarmServiceSpec } from './schedule-executor.swarm-spec'

/**
 * dockerode types `TaskTemplate` as a union (container or network-attachment
 * task); every spec built here is the container arm, so read it structurally.
 */
type ContainerSpecView = {
    readonly Image?: string
    readonly Args?: readonly string[]
    readonly Command?: readonly string[]
    readonly Env?: readonly string[]
    readonly Labels?: Record<string, string>
    readonly Mounts?: readonly Record<string, unknown>[]
}

const containerSpecOf = (
    spec: ScheduleSwarmServiceSpec
): ContainerSpecView | undefined =>
    (spec.TaskTemplate as { ContainerSpec?: ContainerSpecView } | undefined)
        ?.ContainerSpec

const step = (overrides: Partial<ScheduleStepPlan> = {}): ScheduleStepPlan => ({
    name: 'run',
    image: 'ghcr.io/acme/api:abc123',
    command: 'bun run backup',
    env: ['DATABASE_URL=postgres://db'],
    timeoutMs: 60_000,
    ...overrides,
})

const plan = (
    overrides: Partial<ScheduleContainerPlan> = {}
): ScheduleContainerPlan => ({
    containerName: 'deployer-schedule-22222222-444444444444',
    steps: [step()],
    labels: {
        'deployer.managed': 'true',
        'deployer.managed_by': 'service_schedule',
        'deployer.service_id': 'service-1',
        'deployer.schedule_id': 'schedule-1',
        'deployer.schedule_run_id': 'run-1',
        'deployer.environment': 'production',
    },
    networkMode: 'deployer-platform-overlay',
    ports: [],
    mounts: [],
    ttlMs: 600_000,
    attempts: 1,
    swarm: true,
    ...overrides,
})

describe('buildScheduleSwarmServiceSpec', () => {
    it('builds a single-replica one-shot service with no restart and no ports', () => {
        const spec = buildScheduleSwarmServiceSpec(plan(), step(), 0, 1)

        expect(spec.Name).toBe(
            'deployer-schedule-22222222-444444444444-s1-1'
        )
        expect(containerSpecOf(spec)).toMatchObject({
            Image: 'ghcr.io/acme/api:abc123',
            Args: ['/bin/sh', '-lc', 'bun run backup'],
            Env: ['DATABASE_URL=postgres://db'],
        })
        expect(spec.TaskTemplate?.RestartPolicy).toEqual({
            Condition: 'none',
            MaxAttempts: 0,
        })
        expect(spec.Mode).toEqual({ Replicated: { Replicas: 1 } })
        expect(spec.EndpointSpec?.Ports).toBeUndefined()
        expect(spec.EndpointSpec?.Mode).toBe('dnsrr')
    })

    it('runs the image entrypoint when the step has no command', () => {
        const spec = buildScheduleSwarmServiceSpec(
            plan(),
            step({ command: null }),
            0,
            1
        )

        expect(containerSpecOf(spec)?.Args).toBeUndefined()
        expect(containerSpecOf(spec)?.Command).toBeUndefined()
    })

    it('carries every planned mount into the container spec', () => {
        const spec = buildScheduleSwarmServiceSpec(
            plan({
                mounts: [
                    {
                        type: 'volume',
                        source: 'api-uploads',
                        target: '/data',
                        readOnly: true,
                    },
                ],
            }),
            step(),
            0,
            1
        )

        expect(containerSpecOf(spec)?.Mounts).toEqual([
            {
                Type: 'volume',
                Source: 'api-uploads',
                Target: '/data',
                ReadOnly: true,
            },
        ])
    })

    it('labels the service with the schedule and run, and the container with the service too', () => {
        const spec = buildScheduleSwarmServiceSpec(plan(), step(), 0, 1)

        expect(spec.Labels).toMatchObject({
            'deployer.service_id': 'service-1',
            'deployer.schedule_id': 'schedule-1',
            'deployer.schedule_run_id': 'run-1',
        })
        // The deployment reaper keys on (service, environment): a schedule
        // service must not look like a superseded deployment.
        expect(spec.Labels).not.toHaveProperty('deployer.environment')
        expect(
            containerSpecOf(spec)?.Labels
        ).toMatchObject({
            'deployer.service_id': 'service-1',
            'deployer.environment': 'production',
            'deployer.schedule_step': 'run',
            'deployer.image_ref': 'ghcr.io/acme/api:abc123',
        })
    })

    it('joins the plan network but never the node-local bridge', () => {
        const overlay = buildScheduleSwarmServiceSpec(plan(), step(), 0, 1)
        expect(overlay.TaskTemplate?.Networks).toEqual([
            { Target: 'deployer-platform-overlay' },
        ])

        for (const networkMode of ['bridge', 'host', 'none']) {
            const spec = buildScheduleSwarmServiceSpec(
                plan({ networkMode }),
                step(),
                0,
                1
            )
            expect(spec.TaskTemplate?.Networks).toBeUndefined()
        }
    })

    it('names the service per step and attempt', () => {
        expect(scheduleSwarmServiceName(plan(), 0, 1)).toBe(
            'deployer-schedule-22222222-444444444444-s1-1'
        )
        expect(scheduleSwarmServiceName(plan(), 2, 3)).toBe(
            'deployer-schedule-22222222-444444444444-s3-3'
        )
    })
})
