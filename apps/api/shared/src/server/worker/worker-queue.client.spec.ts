import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { jobsInternalContract } from '@deployer/jobs-contracts'
import { PlatformSecret } from '../../core/modules/auth/orpc/secrets'
import { verifySystemActorClaim } from '../../core/modules/auth/system-actor/system-actor'
import { ServiceClients } from '../service-client/service-client'

import {
    WorkerQueueClient,
    WorkerQueueUnavailable,
    type WorkerQueueClientRequirements,
    type WorkerQueueClientShape,
} from './worker-queue.client'

import type { ServiceClientRegistry } from '../service-client/service-client'
import type {
    JobQueueJob,
    JobQueueSchedule,
    JobQueueScheduleInput,
} from '@deployer/jobs-contracts'

const NOW = '2026-12-21T00:00:00.000Z'

function baseJob(overrides: Partial<JobQueueJob> = {}): JobQueueJob {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        queue: 'execution',
        kind: 'deploy',
        status: 'queued',
        idempotencyKey: 'idem-1',
        payload: {},
        priority: 0,
        attempts: 0,
        maxAttempts: 3,
        availableAt: NOW,
        workerId: null,
        lockToken: null,
        leaseExpiresAt: null,
        lastHeartbeatAt: null,
        startedAt: null,
        completedAt: null,
        lastError: null,
        result: null,
        scheduleId: null,
        scheduledFor: null,
        metadata: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function scheduleOf(input: JobQueueScheduleInput): JobQueueSchedule {
    return {
        id: 'schedule-1',
        queue: input.queue,
        name: input.name,
        kind: input.kind,
        payload: input.payload ?? {},
        scheduleKind: input.schedule.kind,
        expression: input.schedule.expression,
        timezone: input.schedule.timezone ?? 'UTC',
        enabled: input.enabled ?? true,
        nextRunAt: NOW,
        lastRunAt: null,
        createdAt: NOW,
        updatedAt: NOW,
    }
}

function setup(
    options: {
        secret?: () => Effect.Effect<string | null>
        client?: Record<string, unknown>
    } = {}
) {
    const seen: { name: string; contract: unknown; token: string }[] = []
    const calls: { operation: string; input: unknown }[] = []
    const defaultClient = {
        enqueue: (input: unknown) => {
            calls.push({ operation: 'enqueue', input })
            return Effect.succeed({
                job: baseJob(),
                deduplicated: false,
            })
        },
        claim: () => Effect.succeed({ jobs: [] }),
        heartbeat: () => Effect.succeed({ job: baseJob() }),
        complete: () => Effect.succeed({ job: baseJob() }),
        fail: () => Effect.succeed({ outcome: null }),
        cancel: () => Effect.succeed({ job: null }),
        get: () => Effect.succeed({ job: null }),
        list: () => Effect.succeed({ items: [], total: 0 }),
        reap: () => Effect.succeed({ released: 0 }),
        schedules: {
            upsert: (input: JobQueueScheduleInput) => {
                calls.push({ operation: 'schedules.upsert', input })
                return Effect.succeed({ schedule: scheduleOf(input) })
            },
            list: (input: unknown) => {
                calls.push({ operation: 'schedules.list', input })
                return Effect.succeed({ items: [] })
            },
            delete: (input: unknown) => {
                calls.push({ operation: 'schedules.delete', input })
                return Effect.succeed({ deleted: true })
            },
        },
    }
    const serviceClients = {
        systemActorEffectFor: (
            name: string,
            contract: unknown,
            token: string
        ) => {
            seen.push({ name, contract, token })
            return options.client ?? defaultClient
        },
    } as unknown as ServiceClientRegistry
    const secrets = {
        get: options.secret ?? (() => Effect.succeed('secret-one')),
        accepted: () => Effect.succeed(['secret-one']),
    }

    const provide = <A, E>(
        effect: Effect.Effect<A, E, WorkerQueueClientRequirements>
    ): Effect.Effect<A, E> =>
        effect.pipe(
            Effect.provideService(ServiceClients, serviceClients),
            Effect.provideService(PlatformSecret, secrets)
        )

    return { seen, calls, provide }
}

const failureOf = async <A>(
    effect: Effect.Effect<A, WorkerQueueUnavailable>
): Promise<WorkerQueueUnavailable> => {
    const exit = await Effect.runPromise(Effect.exit(effect))
    expect(Exit.isFailure(exit)).toBe(true)
    const cause = Exit.isFailure(exit) ? exit.cause : Cause.empty
    const error = Cause.squash(cause)
    expect(error).toBeInstanceOf(WorkerQueueUnavailable)
    return error as WorkerQueueUnavailable
}

describe('WorkerQueueClient', () => {
    it('fails with WorkerQueueUnavailable when the platform secret is missing or blank', async () => {
        for (const secret of [null, '', '   ']) {
            const env = setup({ secret: () => Effect.succeed(secret) })
            const client = new WorkerQueueClient.live('execution')

            const failure = await failureOf(
                env.provide(
                    client.enqueue({ queue: 'execution', kind: 'deploy' })
                )
            )

            expect(failure.operation).toBe('enqueue')
            expect(failure.reason).toContain('platform secret')
            expect(env.seen).toHaveLength(0)
        }
    })

    it('mints a fresh jobs-audience claim per call and maps the schedule procedures', async () => {
        let secretsRead = 0
        const env = setup({
            secret: () => Effect.succeed(`secret-${(secretsRead += 1)}`),
        })
        const client = new WorkerQueueClient.live(
            'execution',
            'svc-execution-worker'
        )

        await Effect.runPromise(
            env.provide(
                client.enqueue({
                    queue: 'execution',
                    kind: 'deploy',
                    payload: { serviceId: 's-1' },
                })
            )
        )
        await Effect.runPromise(
            env.provide(
                client.upsertSchedule({
                    queue: 'execution',
                    name: 'cleanup',
                    kind: 'cleanup',
                    schedule: { kind: 'interval', expression: '60000' },
                })
            )
        )
        await Effect.runPromise(env.provide(client.listSchedules()))
        await Effect.runPromise(
            env.provide(
                client.deleteSchedule({ queue: 'execution', name: 'cleanup' })
            )
        )

        expect(secretsRead).toBe(4)
        expect(env.seen).toHaveLength(4)
        expect(env.seen.every((entry) => entry.name === 'jobs')).toBe(true)
        expect(
            env.seen.every((entry) => entry.contract === jobsInternalContract)
        ).toBe(true)
        expect(new Set(env.seen.map((entry) => entry.token)).size).toBe(4)
        env.seen.forEach((entry, index) => {
            const claim = verifySystemActorClaim(
                entry.token,
                `secret-${index + 1}`,
                'jobs'
            )
            expect(claim?.source).toBe('svc-execution-worker')
            expect(claim?.aud).toBe('jobs')
        })
        expect(env.calls.map((call) => call.operation)).toEqual([
            'enqueue',
            'schedules.upsert',
            'schedules.list',
            'schedules.delete',
        ])
    })

    it('resolves the source from explicit argument, env, then the scope default', () => {
        const previous = process.env.DEPLOYER_WORKER_SOURCE
        try {
            delete process.env.DEPLOYER_WORKER_SOURCE
            expect(new WorkerQueueClient.live('delivery').source).toBe(
                'svc-delivery-worker'
            )

            process.env.DEPLOYER_WORKER_SOURCE = 'svc-env-worker'
            expect(new WorkerQueueClient.live('delivery').source).toBe(
                'svc-env-worker'
            )
            expect(
                new WorkerQueueClient.live('delivery', 'svc-explicit').source
            ).toBe('svc-explicit')
        } finally {
            if (previous === undefined) {
                delete process.env.DEPLOYER_WORKER_SOURCE
            } else {
                process.env.DEPLOYER_WORKER_SOURCE = previous
            }
        }
    })

    it('maps client failures to WorkerQueueUnavailable with the operation name', async () => {
        const env = setup({
            client: {
                enqueue: () => Effect.fail(new Error('jobs unreachable')),
            },
        })
        const client: WorkerQueueClientShape = new WorkerQueueClient.live(
            'execution'
        )

        const failure = await failureOf(
            env.provide(client.enqueue({ queue: 'execution', kind: 'deploy' }))
        )

        expect(failure.operation).toBe('enqueue')
        expect(failure.reason).toBe('jobs unreachable')
    })
})
