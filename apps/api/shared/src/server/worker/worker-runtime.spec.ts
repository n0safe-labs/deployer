import { Context, Deferred, Effect, Fiber } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import z from 'zod/v4'

import { EffectHost } from '@deployer/nest-effect'

import { PlatformSecret } from '../../core/modules/auth/orpc/secrets'
import { ServiceClients } from '../service-client/service-client'

import {
    WorkerJobRegistry,
    WorkerRuntime,
    WORKER_ERROR_MAX_LENGTH,
    sanitizeWorkerError,
    workerRuntimeProviders,
    type WorkerJobRegistryShape,
    type WorkerRuntimeOptions,
    type WorkerRuntimeShape,
} from './worker-runtime'
import {
    WorkerQueueClient,
    WorkerQueueUnavailable,
    type WorkerQueueClientShape,
} from './worker-queue.client'
import {
    workerJob,
    type JobView,
    type WorkerClaimedJob,
    type WorkerJobDefinition,
} from './worker-job'

import type { ServiceClientRegistry } from '../service-client/service-client'
import type { WorkerScope } from './worker-role'
import type { WorkerDrainOptions } from './worker-runtime'
import type {
    JobQueueClaimInput,
    JobQueueClaimOutput,
    JobQueueCompleteInput,
    JobQueueCompleteOutput,
    JobQueueFailInput,
    JobQueueFailOutput,
    JobQueueHeartbeatInput,
    JobQueueHeartbeatOutput,
    JobQueueJob,
    JobQueueSchedule,
    JobQueueScheduleInput,
    JobQueueScheduleUpsertOutput,
} from '@deployer/jobs-contracts'

const NOW = '2026-12-21T00:00:00.000Z'

function baseJob(overrides: Partial<JobQueueJob> = {}): JobView {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        queue: 'execution',
        kind: 'deploy',
        status: 'running',
        idempotencyKey: 'idem-1',
        payload: {},
        priority: 0,
        attempts: 1,
        maxAttempts: 3,
        availableAt: NOW,
        workerId: 'worker-test',
        lockToken: 'lock-1',
        leaseExpiresAt: NOW,
        lastHeartbeatAt: NOW,
        startedAt: NOW,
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

function scheduleFrom(input: JobQueueScheduleInput): JobQueueSchedule {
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

type QueueBehaviours = {
    readonly claim?: (
        input: JobQueueClaimInput
    ) => Effect.Effect<JobQueueClaimOutput, WorkerQueueUnavailable>
    readonly heartbeat?: (
        input: JobQueueHeartbeatInput
    ) => Effect.Effect<JobQueueHeartbeatOutput, WorkerQueueUnavailable>
    readonly complete?: (
        input: JobQueueCompleteInput
    ) => Effect.Effect<JobQueueCompleteOutput, WorkerQueueUnavailable>
    readonly fail?: (
        input: JobQueueFailInput
    ) => Effect.Effect<JobQueueFailOutput, WorkerQueueUnavailable>
    readonly upsertSchedule?: (
        input: JobQueueScheduleInput
    ) => Effect.Effect<JobQueueScheduleUpsertOutput, WorkerQueueUnavailable>
}

function makeQueue(
    pendingJobs: WorkerClaimedJob[] = [],
    behaviours: QueueBehaviours = {}
) {
    const pending = [...pendingJobs]
    const calls = {
        claims: [] as JobQueueClaimInput[],
        heartbeats: [] as JobQueueHeartbeatInput[],
        completes: [] as JobQueueCompleteInput[],
        fails: [] as JobQueueFailInput[],
        scheduleUpserts: [] as JobQueueScheduleInput[],
    }
    const queue: WorkerQueueClientShape = {
        enqueue: () => Effect.die('unused in worker runtime'),
        claim: (input) => {
            calls.claims.push(input)
            if (behaviours.claim !== undefined) return behaviours.claim(input)
            return Effect.sync(() => ({
                jobs: pending.splice(0, input.limit),
            }))
        },
        heartbeat: (input) => {
            calls.heartbeats.push(input)
            if (behaviours.heartbeat !== undefined) {
                return behaviours.heartbeat(input)
            }
            return Effect.succeed({ job: baseJob() })
        },
        complete: (input) => {
            calls.completes.push(input)
            if (behaviours.complete !== undefined) {
                return behaviours.complete(input)
            }
            return Effect.succeed({ job: baseJob() })
        },
        fail: (input) => {
            calls.fails.push(input)
            if (behaviours.fail !== undefined) return behaviours.fail(input)
            return Effect.succeed({ outcome: null })
        },
        cancel: () => Effect.succeed({ job: null }),
        get: () => Effect.succeed({ job: null }),
        list: () => Effect.succeed({ items: [], total: 0 }),
        reap: () => Effect.succeed({ released: 0 }),
        upsertSchedule: (input) => {
            calls.scheduleUpserts.push(input)
            if (behaviours.upsertSchedule !== undefined) {
                return behaviours.upsertSchedule(input)
            }
            return Effect.succeed({ schedule: scheduleFrom(input) })
        },
        listSchedules: () => Effect.succeed({ items: [] }),
        deleteSchedule: () => Effect.succeed({ deleted: true }),
    }
    return { queue, calls, pending }
}

const fibers: Fiber.Fiber<unknown, unknown>[] = []

const fakeServiceClients = {
    systemActorEffectFor: () => ({}),
} as unknown as ServiceClientRegistry

const fakePlatformSecret = {
    get: () => Effect.succeed<string | null>('test-secret'),
    accepted: () => Effect.succeed<readonly string[]>(['test-secret']),
}

function makeRuntime(
    queue: WorkerQueueClientShape,
    jobs: readonly WorkerJobDefinition[] = [],
    options: WorkerRuntimeOptions = {},
    context: Context.Context<unknown> = Context.empty() as unknown as Context.Context<unknown>
): WorkerRuntimeShape {
    const scope: WorkerScope = 'execution'
    return new WorkerRuntime.live({
        scope,
        registry: new WorkerJobRegistry.live(scope, jobs),
        queue,
        host: { context: () => Promise.resolve(context) },
        options: {
            concurrency: 1,
            pollIntervalMs: 5,
            heartbeatIntervalMs: 5,
            leaseDurationSec: 60,
            workerId: 'worker-test',
            ...options,
        },
    })
}

function start(runtime: WorkerRuntimeShape) {
    const fiber = Effect.runFork(
        runtime
            .run()
            .pipe(
                Effect.provideService(ServiceClients, fakeServiceClients),
                Effect.provideService(PlatformSecret, fakePlatformSecret)
            )
    )
    fibers.push(fiber)
    return fiber
}

function drain(runtime: WorkerRuntimeShape, options: WorkerDrainOptions = {}) {
    return Effect.runPromise(
        runtime
            .drainOnce(options)
            .pipe(
                Effect.provideService(ServiceClients, fakeServiceClients),
                Effect.provideService(PlatformSecret, fakePlatformSecret)
            )
    )
}

afterEach(async () => {
    for (const fiber of fibers.splice(0)) {
        await Effect.runPromise(Fiber.interrupt(fiber))
    }
})

describe('WorkerRuntime', () => {
    it('claims, executes and completes object and primitive results with the provided context', async () => {
        const marker = Context.Service<
            { readonly suffix: string },
            { readonly suffix: string }
        >()('test/WorkerMarker')
        const context = Context.make(marker, {
            suffix: ':from-context',
        }) as unknown as Context.Context<unknown>
        const seen: unknown[] = []
        const jobs = [
            workerJob({
                kind: 'object',
                payload: z.object({ n: z.number() }),
                handler: ({ payload }) =>
                    Effect.gen(function* () {
                        const got = yield* marker
                        seen.push(payload)
                        return { doubled: payload.n * 2, tag: got.suffix }
                    }),
            }),
            workerJob({
                kind: 'primitive',
                payload: z.object({}),
                handler: () => Effect.succeed(7),
            }),
            workerJob({
                kind: 'null',
                payload: z.object({}),
                handler: () => Effect.succeed(null),
            }),
            workerJob({
                kind: 'undefined',
                payload: z.object({}),
                handler: () => Effect.void,
            }),
        ]
        const { queue, calls } = makeQueue([
            baseJob({
                id: '11111111-1111-4111-8111-111111111111',
                kind: 'object',
                payload: { n: 21 },
            }),
            baseJob({
                id: '22222222-2222-4222-8222-222222222222',
                kind: 'primitive',
                payload: {},
            }),
            baseJob({
                id: '33333333-3333-4333-8333-333333333333',
                kind: 'null',
                payload: {},
            }),
            baseJob({
                id: '44444444-4444-4444-8444-444444444444',
                kind: 'undefined',
                payload: {},
            }),
        ])

        start(makeRuntime(queue, jobs, { concurrency: 4 }, context))

        await vi.waitFor(() => expect(calls.completes).toHaveLength(4), {
            timeout: 1000,
            interval: 5,
        })
        expect(seen).toEqual([{ n: 21 }])
        const byJob = new Map(
            calls.completes.map((input) => [input.jobId, input])
        )
        expect(
            byJob.get('11111111-1111-4111-8111-111111111111')?.result
        ).toEqual({ doubled: 42, tag: ':from-context' })
        expect(
            byJob.get('22222222-2222-4222-8222-222222222222')?.result
        ).toEqual({ value: 7 })
        expect(
            byJob.get('33333333-3333-4333-8333-333333333333')?.result
        ).toEqual({ value: null })
        expect(
            byJob.get('44444444-4444-4444-8444-444444444444')?.result
        ).toBeUndefined()
        expect(
            'result' in
                (byJob.get('44444444-4444-4444-8444-444444444444') ?? {})
        ).toBe(false)
        expect(calls.claims[0]).toMatchObject({
            queue: 'execution',
            workerId: 'worker-test',
            limit: 4,
            leaseDurationSec: 60,
        })
    })

    it('fails a throwing job retryable with a sanitized truncated message and keeps polling', async () => {
        const longMessage = `build failed ${'x'.repeat(1000)}\nsecret line`
        const definition = workerJob({
            kind: 'fail',
            payload: z.object({}),
            handler: () => Effect.fail(new Error(longMessage)),
        })
        const { queue, calls } = makeQueue([
            baseJob({ kind: 'fail', payload: {} }),
        ])

        start(makeRuntime(queue, [definition]))

        await vi.waitFor(() => expect(calls.fails).toHaveLength(1), {
            timeout: 1000,
            interval: 5,
        })
        const failure = calls.fails[0]
        expect(failure?.retryable).toBe(true)
        const message = failure?.error ?? ''
        expect(message).toContain('build failed')
        expect(message.length).toBeLessThanOrEqual(WORKER_ERROR_MAX_LENGTH)
        expect(message.endsWith('...')).toBe(true)
        expect(message).not.toContain('\n')
        expect(calls.completes).toHaveLength(0)

        await vi.waitFor(
            () => expect(calls.claims.length).toBeGreaterThanOrEqual(2),
            {
                timeout: 1000,
                interval: 5,
            }
        )
    })

    it('records a defect as a retryable failure instead of crashing the loop', async () => {
        const definition = workerJob({
            kind: 'defect',
            payload: z.object({}),
            handler: () => Effect.die(new Error('unexpected defect')),
        })
        const { queue, calls } = makeQueue([
            baseJob({ kind: 'defect', payload: {} }),
        ])

        start(makeRuntime(queue, [definition]))

        await vi.waitFor(() => expect(calls.fails).toHaveLength(1), {
            timeout: 1000,
            interval: 5,
        })
        expect(calls.fails[0]).toMatchObject({
            retryable: true,
            error: 'unexpected defect',
        })
        await vi.waitFor(
            () => expect(calls.claims.length).toBeGreaterThanOrEqual(2),
            {
                timeout: 1000,
                interval: 5,
            }
        )
    })

    it('dead-letters unknown kinds and invalid payloads without leaking raw payload values', async () => {
        const definition = workerJob({
            kind: 'needs-number',
            payload: z.object({ n: z.number() }),
            handler: () => Effect.succeed('never'),
        })
        const { queue, calls } = makeQueue([
            baseJob({
                id: '11111111-1111-4111-8111-111111111111',
                kind: 'unknown-kind',
                payload: { secret: 'top-secret-payload' },
            }),
            baseJob({
                id: '22222222-2222-4222-8222-222222222222',
                kind: 'needs-number',
                payload: { n: 'wrong', secret: 'raw-payload-value' },
            }),
        ])

        start(makeRuntime(queue, [definition], { concurrency: 2 }))

        await vi.waitFor(() => expect(calls.fails).toHaveLength(2), {
            timeout: 1000,
            interval: 5,
        })
        for (const failure of calls.fails) {
            expect(failure.retryable).toBe(false)
            expect(failure.error).not.toContain('top-secret-payload')
            expect(failure.error).not.toContain('raw-payload-value')
        }
        const messages = calls.fails.map((failure) => failure.error).join(' | ')
        expect(messages).toContain('unknown job kind')
        expect(messages).toContain('invalid payload')
        expect(calls.completes).toHaveLength(0)
    })

    it('abandons without a fail write and interrupts the handler when heartbeat returns no job', async () => {
        const started = Effect.runSync(Deferred.make<undefined>())
        const interrupted = Effect.runSync(Deferred.make<undefined>())
        const definition = workerJob({
            kind: 'long',
            payload: z.object({}),
            handler: () =>
                Effect.gen(function* () {
                    yield* Deferred.succeed(started, undefined)
                    yield* Effect.never
                }).pipe(
                    Effect.onInterrupt(() =>
                        Deferred.succeed(interrupted, undefined).pipe(
                            Effect.asVoid
                        )
                    )
                ),
        })
        const { queue, calls } = makeQueue(
            [baseJob({ kind: 'long', payload: {} })],
            {
                heartbeat: () =>
                    Deferred.await(started).pipe(Effect.as({ job: null })),
            }
        )

        start(makeRuntime(queue, [definition]))

        await Effect.runPromise(Deferred.await(interrupted))
        expect(calls.fails).toHaveLength(0)
        expect(calls.completes).toHaveLength(0)
        expect(calls.heartbeats.length).toBeGreaterThanOrEqual(1)
    })

    it('tolerates failed heartbeats until the limit and then abandons without a fail write', async () => {
        const started = Effect.runSync(Deferred.make<undefined>())
        const interrupted = Effect.runSync(Deferred.make<undefined>())
        const definition = workerJob({
            kind: 'long',
            payload: z.object({}),
            handler: () =>
                Effect.gen(function* () {
                    yield* Deferred.succeed(started, undefined)
                    yield* Effect.never
                }).pipe(
                    Effect.onInterrupt(() =>
                        Deferred.succeed(interrupted, undefined).pipe(
                            Effect.asVoid
                        )
                    )
                ),
        })
        const { queue, calls } = makeQueue(
            [baseJob({ kind: 'long', payload: {} })],
            {
                heartbeat: () =>
                    Effect.fail(
                        new WorkerQueueUnavailable({
                            operation: 'heartbeat',
                            reason: 'temporary failure',
                        })
                    ),
            }
        )

        start(
            makeRuntime(queue, [definition], {
                heartbeatIntervalMs: 5,
                maxMissedHeartbeats: 2,
            })
        )

        await Effect.runPromise(Deferred.await(interrupted))
        expect(calls.heartbeats.length).toBeGreaterThanOrEqual(2)
        expect(calls.fails).toHaveLength(0)
        expect(calls.completes).toHaveLength(0)
    })

    it('upserts schedules on boot with defaultPayload or {} and keeps claiming after an upsert failure', async () => {
        const scheduledEmpty = workerJob({
            kind: 'scheduled-empty',
            payload: z.object({}),
            handler: () => Effect.succeed('never'),
            schedule: { kind: 'interval', expression: '5000' },
        })
        const scheduledDefault = workerJob({
            kind: 'scheduled-default',
            payload: z.object({ mode: z.string() }),
            handler: () => Effect.succeed('never'),
            schedule: {
                kind: 'cron',
                expression: '0 * * * *',
                timezone: 'Europe/Paris',
            },
            defaultPayload: { mode: 'full' },
        })
        const worker = workerJob({
            kind: 'work',
            payload: z.object({}),
            handler: () => Effect.succeed('done'),
        })
        const { queue, calls } = makeQueue(
            [baseJob({ kind: 'work', payload: {} })],
            {
                upsertSchedule: (input) =>
                    input.kind === 'scheduled-default'
                        ? Effect.fail(
                              new WorkerQueueUnavailable({
                                  operation: 'schedules.upsert',
                                  reason: 'queue down',
                              })
                          )
                        : Effect.succeed({ schedule: scheduleFrom(input) }),
            }
        )

        start(makeRuntime(queue, [scheduledEmpty, scheduledDefault, worker]))

        await vi.waitFor(() => expect(calls.completes).toHaveLength(1), {
            timeout: 1000,
            interval: 5,
        })
        expect(calls.scheduleUpserts).toHaveLength(2)
        expect(
            calls.scheduleUpserts.find(
                (input) => input.name === 'scheduled-empty'
            )
        ).toMatchObject({
            queue: 'execution',
            name: 'scheduled-empty',
            kind: 'scheduled-empty',
            payload: {},
            enabled: true,
            schedule: { kind: 'interval', expression: '5000' },
        })
        expect(
            calls.scheduleUpserts.find(
                (input) => input.name === 'scheduled-default'
            )
        ).toMatchObject({
            queue: 'execution',
            name: 'scheduled-default',
            kind: 'scheduled-default',
            payload: { mode: 'full' },
            enabled: true,
            schedule: {
                kind: 'cron',
                expression: '0 * * * *',
                timezone: 'Europe/Paris',
            },
        })
    })

    it('stops in-flight work on graceful interrupt without writing a failure', async () => {
        const started = Effect.runSync(Deferred.make<undefined>())
        const interrupted = Effect.runSync(Deferred.make<undefined>())
        const definition = workerJob({
            kind: 'long',
            payload: z.object({}),
            handler: () =>
                Effect.gen(function* () {
                    yield* Deferred.succeed(started, undefined)
                    yield* Effect.never
                }).pipe(
                    Effect.onInterrupt(() =>
                        Deferred.succeed(interrupted, undefined).pipe(
                            Effect.asVoid
                        )
                    )
                ),
        })
        const { queue, calls } = makeQueue([
            baseJob({ kind: 'long', payload: {} }),
        ])
        const fiber = start(makeRuntime(queue, [definition]))

        await Effect.runPromise(Deferred.await(started))
        await Effect.runPromise(Fiber.interrupt(fiber))
        await Effect.runPromise(Deferred.await(interrupted))

        expect(calls.fails).toHaveLength(0)
        expect(calls.completes).toHaveLength(0)
    })

    it('treats a failed complete write as a retryable job failure outside the race', async () => {
        const definition = workerJob({
            kind: 'work',
            payload: z.object({}),
            handler: () => Effect.succeed('done'),
        })
        const { queue, calls } = makeQueue(
            [baseJob({ kind: 'work', payload: {} })],
            {
                complete: () =>
                    Effect.fail(
                        new WorkerQueueUnavailable({
                            operation: 'complete',
                            reason: 'completion write failed',
                        })
                    ),
            }
        )

        start(makeRuntime(queue, [definition]))

        await vi.waitFor(() => expect(calls.fails).toHaveLength(1), {
            timeout: 1000,
            interval: 5,
        })
        expect(calls.fails[0]).toMatchObject({
            retryable: true,
            error: 'completion write failed',
        })
        expect(calls.completes).toHaveLength(1)
        await vi.waitFor(
            () => expect(calls.claims.length).toBeGreaterThanOrEqual(2),
            {
                timeout: 1000,
                interval: 5,
            }
        )
    })

    it('keeps heartbeating during the complete write and abandons it on lease loss', async () => {
        const completeStarted = Effect.runSync(Deferred.make<undefined>())
        const completeInterrupted = Effect.runSync(Deferred.make<undefined>())
        let completing = false
        let completed = false
        const definition = workerJob({
            kind: 'work',
            payload: z.object({}),
            handler: () => Effect.succeed('done'),
        })
        const { queue, calls } = makeQueue(
            [baseJob({ kind: 'work', payload: {} })],
            {
                heartbeat: () =>
                    Effect.succeed({
                        job: completing ? null : baseJob(),
                    }),
                complete: () =>
                    Effect.gen(function* () {
                        completing = true
                        yield* Deferred.succeed(completeStarted, undefined)
                        yield* Effect.never
                        completed = true
                        return { job: baseJob() }
                    }).pipe(
                        Effect.onInterrupt(() =>
                            Deferred.succeed(
                                completeInterrupted,
                                undefined
                            ).pipe(Effect.asVoid)
                        )
                    ),
            }
        )

        start(
            makeRuntime(queue, [definition], {
                heartbeatIntervalMs: 5,
            })
        )

        await Effect.runPromise(Deferred.await(completeStarted))
        await vi.waitFor(
            () => expect(calls.heartbeats.length).toBeGreaterThanOrEqual(2),
            {
                timeout: 1000,
                interval: 5,
            }
        )
        await Effect.runPromise(Deferred.await(completeInterrupted))

        expect(completed).toBe(false)
        expect(calls.fails).toHaveLength(0)
    })

    it('redacts credentials and bearer tokens from error messages', () => {
        expect(
            sanitizeWorkerError(
                'login password=hunter2 token: abc123 api_key=key-999'
            )
        ).toBe('login password=[redacted] token: [redacted] api_key=[redacted]')
        expect(
            sanitizeWorkerError(
                'request failed Authorization: Bearer top-secret-token'
            )
        ).toBe('request failed Authorization: [redacted]')
        expect(sanitizeWorkerError('Bearer abc.def')).toBe('Bearer [redacted]')
        expect(
            sanitizeWorkerError(
                `secret=${'x'.repeat(WORKER_ERROR_MAX_LENGTH + 50)}`
            )
        ).toBe('secret=[redacted]')
    })

    it('accepts minimal fake registry and queue shapes and falls back to definitions for schedules', async () => {
        const scheduled = workerJob({
            kind: 'scheduled',
            payload: z.object({}),
            handler: () => Effect.succeed('never'),
            schedule: { kind: 'interval', expression: '5000' },
        })
        const worker = workerJob({
            kind: 'work',
            payload: z.object({}),
            handler: () => Effect.succeed('done'),
        })
        const { queue, calls } = makeQueue([
            baseJob({ kind: 'work', payload: {} }),
        ])
        const registry: WorkerJobRegistryShape = {
            get: (kind) => (kind === 'work' ? worker : undefined),
            definitions: [scheduled, worker],
        }
        const runtime = new WorkerRuntime.live({
            scope: 'execution',
            registry,
            queue,
            host: {
                context: () =>
                    Promise.resolve(
                        Context.empty() as unknown as Context.Context<unknown>
                    ),
            },
            options: {
                concurrency: 1,
                pollIntervalMs: 5,
                heartbeatIntervalMs: 5,
                workerId: 'worker-test',
            },
        })

        start(runtime)

        await vi.waitFor(() => expect(calls.completes).toHaveLength(1), {
            timeout: 1000,
            interval: 5,
        })
        expect(calls.scheduleUpserts).toHaveLength(1)
        expect(calls.scheduleUpserts[0]).toMatchObject({
            queue: 'execution',
            name: 'scheduled',
            payload: {},
            enabled: true,
        })
    })

    it('drainOnce processes all available jobs once without schedules or sleeping', async () => {
        const scheduled = workerJob({
            kind: 'scheduled',
            payload: z.object({}),
            handler: () => Effect.succeed('never'),
            schedule: { kind: 'interval', expression: '5000' },
        })
        const worker = workerJob({
            kind: 'work',
            payload: z.object({}),
            handler: () => Effect.succeed('ok'),
        })
        const { queue, calls, pending } = makeQueue([
            baseJob({
                id: '11111111-1111-4111-8111-111111111111',
                kind: 'work',
                payload: {},
            }),
            baseJob({
                id: '22222222-2222-4222-8222-222222222222',
                kind: 'work',
                payload: {},
            }),
            baseJob({
                id: '33333333-3333-4333-8333-333333333333',
                kind: 'work',
                payload: {},
            }),
        ])
        const runtime = makeRuntime(queue, [scheduled, worker])

        const processed = await drain(runtime)

        expect(processed).toBe(3)
        expect(calls.completes).toHaveLength(3)
        expect(calls.claims).toHaveLength(2)
        expect(calls.claims[0]).toMatchObject({
            queue: 'execution',
            workerId: 'worker-test',
            limit: 100,
            leaseDurationSec: 60,
        })
        expect(calls.scheduleUpserts).toHaveLength(0)
        expect(pending).toHaveLength(0)
    })

    it('drainOnce respects limit, forwards kinds, and skips claims for non-positive limits', async () => {
        const worker = workerJob({
            kind: 'work',
            payload: z.object({}),
            handler: () => Effect.succeed('ok'),
        })
        const { queue, calls, pending } = makeQueue([
            baseJob({
                id: '11111111-1111-4111-8111-111111111111',
                kind: 'work',
                payload: {},
            }),
            baseJob({
                id: '22222222-2222-4222-8222-222222222222',
                kind: 'work',
                payload: {},
            }),
            baseJob({
                id: '33333333-3333-4333-8333-333333333333',
                kind: 'work',
                payload: {},
            }),
        ])
        const runtime = makeRuntime(queue, [worker])

        expect(await drain(runtime, { limit: 0 })).toBe(0)
        expect(await drain(runtime, { limit: -5 })).toBe(0)
        expect(calls.claims).toHaveLength(0)

        expect(
            await drain(runtime, { limit: 2, kinds: ['work', 'other'] })
        ).toBe(2)
        expect(pending).toHaveLength(1)
        expect(calls.claims).toHaveLength(1)
        expect(calls.claims[0]).toMatchObject({
            limit: 2,
            kinds: ['work', 'other'],
        })
        expect(calls.completes).toHaveLength(2)

        expect(await drain(runtime)).toBe(1)
        expect(calls.claims[1]?.limit).toBe(100)
        expect(
            calls.claims[1] !== undefined && 'kinds' in calls.claims[1]
        ).toBe(false)
        expect(calls.scheduleUpserts).toHaveLength(0)
    })

    it('drainOnce treats a non-finite limit as the default cap instead of looping forever', async () => {
        const worker = workerJob({
            kind: 'work',
            payload: z.object({}),
            handler: () => Effect.succeed('ok'),
        })
        const { queue, calls } = makeQueue([
            baseJob({
                id: '11111111-1111-4111-8111-111111111111',
                kind: 'work',
                payload: {},
            }),
        ])

        expect(
            await drain(makeRuntime(queue, [worker]), {
                limit: Number.POSITIVE_INFINITY,
            })
        ).toBe(1)
        expect(calls.completes).toHaveLength(1)
        expect(calls.claims[0]?.limit).toBe(100)
    })

    it('drainOnce counts failed, unknown and invalid jobs as processed with existing semantics', async () => {
        const failing = workerJob({
            kind: 'fail',
            payload: z.object({}),
            handler: () => Effect.fail(new Error('boom')),
        })
        const good = workerJob({
            kind: 'work',
            payload: z.object({}),
            handler: () => Effect.succeed('ok'),
        })
        const needsNumber = workerJob({
            kind: 'needs-number',
            payload: z.object({ n: z.number() }),
            handler: () => Effect.succeed('never'),
        })
        const { queue, calls } = makeQueue([
            baseJob({
                id: '11111111-1111-4111-8111-111111111111',
                kind: 'fail',
                payload: {},
            }),
            baseJob({
                id: '22222222-2222-4222-8222-222222222222',
                kind: 'unknown-kind',
                payload: {},
            }),
            baseJob({
                id: '33333333-3333-4333-8333-333333333333',
                kind: 'needs-number',
                payload: { n: 'wrong' },
            }),
            baseJob({
                id: '44444444-4444-4444-8444-444444444444',
                kind: 'work',
                payload: {},
            }),
        ])

        const processed = await drain(
            makeRuntime(queue, [failing, good, needsNumber], {
                concurrency: 2,
            })
        )

        expect(processed).toBe(4)
        expect(calls.completes).toHaveLength(1)
        expect(calls.fails).toHaveLength(3)
        const failures = new Map(
            calls.fails.map((failure) => [failure.jobId, failure])
        )
        expect(
            failures.get('11111111-1111-4111-8111-111111111111')?.retryable
        ).toBe(true)
        expect(
            failures.get('22222222-2222-4222-8222-222222222222')?.retryable
        ).toBe(false)
        expect(
            failures.get('33333333-3333-4333-8333-333333333333')?.retryable
        ).toBe(false)
        expect(calls.claims).toHaveLength(2)
    })

    it('drainOnce logs a claim failure and returns 0 or the partial processed count', async () => {
        const worker = workerJob({
            kind: 'work',
            payload: z.object({}),
            handler: () => Effect.succeed('ok'),
        })
        const denied = makeQueue([], {
            claim: () =>
                Effect.fail(
                    new WorkerQueueUnavailable({
                        operation: 'claim',
                        reason: 'queue down',
                    })
                ),
        })

        expect(await drain(makeRuntime(denied.queue, [worker]))).toBe(0)
        expect(denied.calls.claims).toHaveLength(1)

        let attempt = 0
        const partial = makeQueue([], {
            claim: () => {
                attempt += 1
                if (attempt === 1) {
                    return Effect.succeed({
                        jobs: [
                            baseJob({
                                id: '11111111-1111-4111-8111-111111111111',
                                kind: 'work',
                                payload: {},
                            }),
                        ],
                    })
                }
                return Effect.fail(
                    new WorkerQueueUnavailable({
                        operation: 'claim',
                        reason: 'queue down',
                    })
                )
            },
        })

        expect(await drain(makeRuntime(partial.queue, [worker]))).toBe(1)
        expect(partial.calls.completes).toHaveLength(1)
        expect(partial.calls.claims).toHaveLength(2)
        expect(partial.calls.fails).toHaveLength(0)
    })

    it('provides nothing in API mode and the full worker stack in matching worker mode', () => {
        const saved = {
            role: process.env.DEPLOYER_PROCESS_ROLE,
            scope: process.env.DEPLOYER_WORKER_SCOPE,
            source: process.env.DEPLOYER_WORKER_SOURCE,
            once: process.env.WORKER_RUN_ONCE,
        }
        const restore = (name: string, value: string | undefined) => {
            if (value === undefined) delete process.env[name]
            else process.env[name] = value
        }
        try {
            delete process.env.DEPLOYER_PROCESS_ROLE
            delete process.env.DEPLOYER_WORKER_SCOPE
            delete process.env.DEPLOYER_WORKER_SOURCE
            delete process.env.WORKER_RUN_ONCE
            expect(workerRuntimeProviders('execution', [])).toEqual([])

            process.env.DEPLOYER_PROCESS_ROLE = 'api'
            process.env.DEPLOYER_WORKER_SCOPE = 'execution'
            expect(workerRuntimeProviders('execution', [])).toEqual([])

            process.env.DEPLOYER_PROCESS_ROLE = 'worker'
            process.env.DEPLOYER_WORKER_SCOPE = 'delivery'
            expect(workerRuntimeProviders('execution', [])).toEqual([])

            process.env.DEPLOYER_WORKER_SCOPE = 'execution'
            const definition = workerJob({
                kind: 'noop',
                payload: z.object({}),
                handler: () => Effect.succeed(undefined),
            })
            const providers = workerRuntimeProviders('execution', [
                definition,
            ]) as {
                provide?: unknown
                useFactory?: (...args: unknown[]) => unknown
                inject?: unknown[]
            }[]
            expect(providers).toHaveLength(4)
            const tokens = providers.map((provider) => provider.provide)
            expect(tokens).toContain(WorkerJobRegistry)
            expect(tokens).toContain(WorkerQueueClient)
            expect(tokens).toContain(WorkerRuntime)
            expect(tokens).toContain(
                Symbol.for('effect-lifecycle:shared/WorkerRuntime')
            )

            process.env.WORKER_RUN_ONCE = '1'
            const onceProviders = workerRuntimeProviders('execution', [
                definition,
            ]) as { provide?: unknown }[]
            expect(onceProviders).toHaveLength(3)
            const onceTokens = onceProviders.map((provider) => provider.provide)
            expect(onceTokens).toContain(WorkerJobRegistry)
            expect(onceTokens).toContain(WorkerQueueClient)
            expect(onceTokens).toContain(WorkerRuntime)
            expect(onceTokens).not.toContain(
                Symbol.for('effect-lifecycle:shared/WorkerRuntime')
            )
            delete process.env.WORKER_RUN_ONCE

            const providerFor = (token: unknown) =>
                providers.find((provider) => provider.provide === token)
            const registry = providerFor(WorkerJobRegistry)?.useFactory?.(
                ...([] as unknown[])
            ) as WorkerJobRegistryShape
            expect(registry).toBeInstanceOf(WorkerJobRegistry.live)
            expect(registry.get('noop')).toBe(definition)

            const queue = providerFor(WorkerQueueClient)?.useFactory?.(
                ...([] as unknown[])
            ) as WorkerQueueClientShape
            expect(queue).toBeInstanceOf(WorkerQueueClient.live)
            expect(queue.scope).toBe('execution')

            const runtimeProvider = providerFor(WorkerRuntime)
            expect(runtimeProvider?.inject).toEqual([
                WorkerJobRegistry,
                WorkerQueueClient,
                EffectHost,
            ])
            const runtime = runtimeProvider?.useFactory?.(registry, queue, {
                context: () =>
                    Promise.resolve(
                        Context.empty() as unknown as Context.Context<unknown>
                    ),
            })
            expect(runtime).toBeInstanceOf(WorkerRuntime.live)
        } finally {
            restore('DEPLOYER_PROCESS_ROLE', saved.role)
            restore('DEPLOYER_WORKER_SCOPE', saved.scope)
            restore('DEPLOYER_WORKER_SOURCE', saved.source)
            restore('WORKER_RUN_ONCE', saved.once)
        }
    })
})
