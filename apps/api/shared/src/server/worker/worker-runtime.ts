import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'

import { Cause, Context, Data, Effect, Exit } from 'effect'

import { ModulesContainer } from '@nestjs/core'
import {
    EffectHost,
    serviceLifecycle,
    type EffectHostShape,
    type ServiceLifecycleShape,
} from '@deployer/nest-effect'

import {
    WorkerQueueClient,
    type WorkerQueueClientRequirements,
    type WorkerQueueClientShape,
} from './worker-queue.client'
import { isWorkerProcess, isWorkerRole, type WorkerScope } from './worker-role'

import type { WorkerClaimedJob, WorkerJobDefinition } from './worker-job'
import type { INestApplicationContext, Provider, Type } from '@nestjs/common'

export const WORKER_ERROR_MAX_LENGTH = 300

/** The worker lost its lease (or a heartbeat failed too many times) and must stop without writing. */
export class WorkerLeaseLost extends Data.TaggedError('WorkerLeaseLost')<{
    readonly jobId: string
    readonly reason: string
}> {}

export type WorkerJobRegistryShape = {
    readonly scope?: WorkerScope
    readonly definitions?: readonly WorkerJobDefinition[]
    readonly jobs?: readonly WorkerJobDefinition[]
    readonly get: (kind: string) => WorkerJobDefinition | undefined
    readonly scheduled?: () => readonly WorkerJobDefinition[]
    readonly scheduledJobs?: () => readonly WorkerJobDefinition[]
}

/** The job definitions a worker process registered, scoped to one tier. */
export class WorkerJobRegistry extends Context.Service<
    WorkerJobRegistry,
    WorkerJobRegistryShape
>()('shared/WorkerJobRegistry') {
    static readonly live = class WorkerJobRegistryImpl implements WorkerJobRegistryShape {
        readonly scope: WorkerScope
        readonly definitions: readonly WorkerJobDefinition[]
        readonly jobs: readonly WorkerJobDefinition[]
        private readonly byKind = new Map<string, WorkerJobDefinition>()

        constructor(
            scope: WorkerScope,
            definitions: readonly WorkerJobDefinition[] = []
        ) {
            this.scope = scope
            this.definitions = definitions
            this.jobs = definitions
            for (const definition of definitions) {
                this.byKind.set(definition.kind, definition)
            }
        }

        get(kind: string): WorkerJobDefinition | undefined {
            return this.byKind.get(kind)
        }

        scheduled(): readonly WorkerJobDefinition[] {
            return this.definitions.filter(
                (definition) => definition.schedule !== undefined
            )
        }

        scheduledJobs(): readonly WorkerJobDefinition[] {
            return this.scheduled()
        }
    }
}

export type WorkerDrainOptions = {
    readonly limit?: number
    readonly kinds?: readonly string[]
}

export type WorkerRuntimeOptions = {
    readonly concurrency?: number
    readonly leaseDurationSec?: number
    readonly pollIntervalMs?: number
    readonly heartbeatIntervalMs?: number
    readonly maxMissedHeartbeats?: number
    readonly workerId?: string
}

export type WorkerRuntimeDeps = {
    readonly scope: WorkerScope
    readonly registry: WorkerJobRegistryShape
    readonly queue: WorkerQueueClientShape
    readonly host: Pick<EffectHostShape, 'context'>
    readonly options?: WorkerRuntimeOptions
}

export type WorkerRuntimeShape =
    ServiceLifecycleShape<WorkerQueueClientRequirements> & {
        run(): Effect.Effect<void, never, WorkerQueueClientRequirements>
        drainOnce(
            options?: WorkerDrainOptions
        ): Effect.Effect<number, never, WorkerQueueClientRequirements>
    }

type ResolvedWorkerRuntimeConfig = {
    readonly concurrency: number
    readonly leaseDurationSec: number
    readonly pollIntervalMs: number
    readonly heartbeatIntervalMs: number
    readonly maxMissedHeartbeats: number
    readonly workerId: string
}

const positiveInteger = (
    value: string | undefined,
    fallback: number
): number => {
    if (value === undefined) return fallback
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

const resolveConfig = (
    scope: WorkerScope,
    options: WorkerRuntimeOptions
): ResolvedWorkerRuntimeConfig => ({
    concurrency: Math.min(
        100,
        Math.max(
            1,
            options.concurrency ??
                positiveInteger(process.env.WORKER_CONCURRENCY, 4)
        )
    ),
    leaseDurationSec: options.leaseDurationSec ?? 60,
    pollIntervalMs: Math.max(
        1,
        options.pollIntervalMs ??
            positiveInteger(process.env.WORKER_POLL_INTERVAL_MS, 1000)
    ),
    heartbeatIntervalMs: Math.max(1, options.heartbeatIntervalMs ?? 15_000),
    maxMissedHeartbeats: Math.max(1, options.maxMissedHeartbeats ?? 3),
    workerId:
        options.workerId ??
        `${scope}:${hostname()}:${process.pid}:${randomUUID()}`,
})

const CREDENTIAL_ASSIGNMENT =
    /\b(password|passwd|secret|token|authorization|api[_-]?key)\b(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|Bearer\s+[^\s,;]+|[^\s,;]+)/gi
const BEARER_TOKEN = /\bBearer\s+[^\s,;]+/gi

/** A safe, single-line, bounded description; never includes a stack or raw payload. */
export function sanitizeWorkerError(error: unknown): string {
    let raw: string
    if (
        typeof error === 'object' &&
        error !== null &&
        'reason' in error &&
        typeof (error as { reason?: unknown }).reason === 'string' &&
        (error as { reason: string }).reason.trim() !== ''
    ) {
        raw = (error as { reason: string }).reason
    } else if (error instanceof Error) {
        raw = error.message.trim() !== '' ? error.message : error.name
    } else if (typeof error === 'string') {
        raw = error
    } else if (
        typeof error === 'object' &&
        error !== null &&
        'message' in error &&
        typeof (error as { message?: unknown }).message === 'string'
    ) {
        raw = (error as { message: string }).message
    } else {
        raw = String(error)
    }
    const clean = raw
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(CREDENTIAL_ASSIGNMENT, '$1$2[redacted]')
        .replace(BEARER_TOKEN, 'Bearer [redacted]')
    if (clean === '') return 'unknown error'
    return clean.length > WORKER_ERROR_MAX_LENGTH
        ? `${clean.slice(0, WORKER_ERROR_MAX_LENGTH - 3)}...`
        : clean
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const prototype = Object.getPrototypeOf(value) as unknown
    return prototype === Object.prototype || prototype === null
}

const jsonSafe = (value: unknown): unknown => {
    if (value === undefined) return null
    try {
        const serialized = JSON.stringify(value)
        return serialized === undefined
            ? String(value)
            : (JSON.parse(serialized) as unknown)
    } catch {
        return String(value)
    }
}

/**
 * Wrap a handler's result in the jobs contract's record shape.
 * Plain objects pass through as-is; primitives, null and arrays become `{ value }`; undefined stays absent.
 */
export function toWorkerResult(
    value: unknown
): Record<string, unknown> | undefined {
    if (value === undefined) return undefined
    if (isPlainRecord(value)) return value
    return { value: jsonSafe(value) }
}

/**
 * Polls its scope's queue and runs claimed jobs until interrupted.
 *
 * Failures of the queue or of a handler are logged and contained so the loop survives; only an
 * interruption (shutdown) or a lost lease stops the in-flight work. A lost lease abandons the job
 * without writing a failure, leaving reaping to the queue service.
 */
export class WorkerRuntime extends Context.Service<
    WorkerRuntime,
    WorkerRuntimeShape
>()('shared/WorkerRuntime') {
    static readonly live = class WorkerRuntimeImpl implements WorkerRuntimeShape {
        private readonly scope: WorkerScope
        private readonly registry: WorkerJobRegistryShape
        private readonly queue: WorkerQueueClientShape
        private readonly host: Pick<EffectHostShape, 'context'>
        private readonly options: WorkerRuntimeOptions

        constructor(deps: WorkerRuntimeDeps) {
            this.scope = deps.scope
            this.registry = deps.registry
            this.queue = deps.queue
            this.host = deps.host
            this.options = deps.options ?? {}
        }

        run(): Effect.Effect<void, never, WorkerQueueClientRequirements> {
            const self = this
            return Effect.gen(function* () {
                yield* self.syncSchedules()
                const config = resolveConfig(self.scope, self.options)
                yield* Effect.forever(
                    Effect.gen(function* () {
                        yield* self.pollOnce(config)
                        yield* Effect.sleep(config.pollIntervalMs)
                    })
                )
            })
        }

        drainOnce(
            options: WorkerDrainOptions = {}
        ): Effect.Effect<number, never, WorkerQueueClientRequirements> {
            const self = this
            return Effect.gen(function* () {
                const requested = options.limit ?? 100
                const limit = Number.isFinite(requested)
                    ? Math.max(0, Math.floor(requested))
                    : 100
                if (limit <= 0) return 0
                const config = resolveConfig(self.scope, self.options)
                let processed = 0
                while (processed < limit) {
                    const remaining = limit - processed
                    const batchLimit = Math.min(remaining, 100)
                    const claimed = yield* self.claimJobs(
                        config,
                        batchLimit,
                        options.kinds
                    )
                    if (claimed === null || claimed.length === 0) break
                    yield* Effect.forEach(
                        claimed,
                        (job) => self.processJob(job, config),
                        {
                            concurrency: config.concurrency,
                            discard: true,
                        }
                    )
                    processed += claimed.length
                }
                return processed
            })
        }

        private scheduledDefinitions(): readonly WorkerJobDefinition[] {
            return (
                this.registry.scheduledJobs?.() ??
                this.registry.scheduled?.() ??
                (this.registry.definitions ?? this.registry.jobs ?? []).filter(
                    (definition) => definition.schedule !== undefined
                )
            )
        }

        private syncSchedules(): Effect.Effect<
            void,
            never,
            WorkerQueueClientRequirements
        > {
            const self = this
            return Effect.forEach(
                this.scheduledDefinitions(),
                (definition) => {
                    const schedule = definition.schedule
                    if (schedule === undefined) return Effect.void
                    return self.queue
                        .upsertSchedule({
                            queue: self.scope,
                            name: definition.kind,
                            kind: definition.kind,
                            payload: definition.defaultPayload ?? {},
                            schedule: {
                                kind: schedule.kind,
                                expression: schedule.expression,
                                ...(schedule.timezone === undefined
                                    ? {}
                                    : { timezone: schedule.timezone }),
                            },
                            enabled: true,
                        })
                        .pipe(
                            Effect.asVoid,
                            Effect.catchCause((cause) =>
                                Cause.hasInterrupts(cause)
                                    ? Effect.failCause(
                                          cause as Cause.Cause<never>
                                      )
                                    : Effect.logWarning(
                                          `worker ${self.scope}: schedule upsert for ${definition.kind} failed: ${sanitizeWorkerError(Cause.squash(cause))}`
                                      )
                            )
                        )
                },
                { discard: true }
            )
        }

        private claimJobs(
            config: ResolvedWorkerRuntimeConfig,
            limit: number,
            kinds?: readonly string[]
        ): Effect.Effect<
            readonly WorkerClaimedJob[] | null,
            never,
            WorkerQueueClientRequirements
        > {
            const self = this
            return self.queue
                .claim({
                    queue: self.scope,
                    workerId: config.workerId,
                    limit,
                    leaseDurationSec: config.leaseDurationSec,
                    ...(kinds === undefined ? {} : { kinds: [...kinds] }),
                })
                .pipe(
                    Effect.map((claimed) => claimed.jobs),
                    Effect.catchCause((cause) =>
                        Cause.hasInterrupts(cause)
                            ? Effect.failCause(cause as Cause.Cause<never>)
                            : Effect.logWarning(
                                  `worker ${self.scope}: claim failed: ${sanitizeWorkerError(Cause.squash(cause))}`
                              ).pipe(Effect.as(null))
                    )
                )
        }

        private pollOnce(
            config: ResolvedWorkerRuntimeConfig
        ): Effect.Effect<void, never, WorkerQueueClientRequirements> {
            const self = this
            return Effect.gen(function* () {
                const claimed = yield* self.claimJobs(
                    config,
                    config.concurrency
                )
                if (claimed === null || claimed.length === 0) return
                yield* Effect.forEach(
                    claimed,
                    (job) => self.processJob(job, config),
                    { concurrency: config.concurrency, discard: true }
                )
            })
        }

        private processJob(
            job: WorkerClaimedJob,
            config: ResolvedWorkerRuntimeConfig
        ): Effect.Effect<void, never, WorkerQueueClientRequirements> {
            const self = this
            return Effect.gen(function* () {
                const lockToken = job.lockToken
                if (lockToken === null || lockToken.trim() === '') {
                    yield* Effect.logWarning(
                        `worker ${self.scope}: abandoning job ${job.id} without a lock token`
                    )
                    return
                }
                const safeKind = sanitizeWorkerError(job.kind)
                const definition = self.registry.get(job.kind)
                if (definition === undefined) {
                    yield* Effect.logWarning(
                        `worker ${self.scope}: unknown job kind "${safeKind}" for job ${job.id}; dead-lettering`
                    )
                    yield* self.failJob(
                        job,
                        config.workerId,
                        lockToken,
                        `unknown job kind "${safeKind}"`,
                        false
                    )
                    return
                }
                const parsed = definition.payload.safeParse(job.payload)
                if (!parsed.success) {
                    yield* Effect.logWarning(
                        `worker ${self.scope}: invalid payload for job ${job.id} (${safeKind}); dead-lettering`
                    )
                    yield* self.failJob(
                        job,
                        config.workerId,
                        lockToken,
                        `invalid payload for job kind "${safeKind}"`,
                        false
                    )
                    return
                }

                const work = Effect.suspend(() =>
                    Effect.gen(function* () {
                        const context = yield* Effect.promise(() =>
                            self.host.context()
                        )
                        const result = yield* definition
                            .handler({ job, payload: parsed.data })
                            .pipe(Effect.provideContext(context))
                        yield* self.completeJob(
                            job,
                            config.workerId,
                            lockToken,
                            toWorkerResult(result)
                        )
                    })
                ).pipe(
                    Effect.exit,
                    Effect.map((exit) => ({ kind: 'work' as const, exit }))
                )
                const heartbeat = self
                    .heartbeatLoop(job.id, config.workerId, lockToken, config)
                    .pipe(
                        Effect.catchCause((cause) =>
                            Cause.hasInterrupts(cause)
                                ? Effect.failCause(cause as Cause.Cause<never>)
                                : Effect.succeed({
                                      kind: 'lease-lost' as const,
                                      error: Cause.squash(cause),
                                  })
                        )
                    )

                const outcome = yield* Effect.raceFirst(work, heartbeat)
                if (outcome.kind === 'lease-lost') {
                    const reason =
                        outcome.error instanceof WorkerLeaseLost
                            ? outcome.error.reason
                            : sanitizeWorkerError(outcome.error)
                    yield* Effect.logWarning(
                        `worker ${self.scope}: lost lease for job ${job.id}: ${reason}; abandoning`
                    )
                    return
                }

                const exit = outcome.exit
                if (Exit.isSuccess(exit)) return
                if (Cause.hasInterrupts(exit.cause)) {
                    return yield* Effect.failCause(
                        exit.cause as Cause.Cause<never>
                    )
                }
                const message = sanitizeWorkerError(Cause.squash(exit.cause))
                yield* Effect.logWarning(
                    `worker ${self.scope}: job ${job.id} (${safeKind}) failed: ${message}`
                )
                yield* self.failJob(
                    job,
                    config.workerId,
                    lockToken,
                    message,
                    true
                )
            })
        }

        private heartbeatLoop(
            jobId: string,
            workerId: string,
            lockToken: string,
            config: ResolvedWorkerRuntimeConfig
        ): Effect.Effect<
            never,
            WorkerLeaseLost,
            WorkerQueueClientRequirements
        > {
            const self = this
            return Effect.gen(function* () {
                let consecutiveErrors = 0
                while (true) {
                    const result = yield* self.queue
                        .heartbeat({
                            jobId,
                            workerId,
                            lockToken,
                            extendLeaseSec: config.leaseDurationSec,
                        })
                        .pipe(
                            Effect.map((output) => ({
                                ok: true as const,
                                job: output.job,
                            })),
                            Effect.catchCause((cause) =>
                                Cause.hasInterrupts(cause)
                                    ? Effect.failCause(
                                          cause as Cause.Cause<never>
                                      )
                                    : Effect.succeed({
                                          ok: false as const,
                                          error: Cause.squash(cause),
                                      })
                            )
                        )
                    if (result.ok) {
                        if (result.job === null) {
                            return yield* Effect.fail(
                                new WorkerLeaseLost({
                                    jobId,
                                    reason: 'heartbeat returned no job',
                                })
                            )
                        }
                        consecutiveErrors = 0
                    } else {
                        consecutiveErrors += 1
                        yield* Effect.logWarning(
                            `worker ${self.scope}: heartbeat for job ${jobId} failed (${consecutiveErrors}/${config.maxMissedHeartbeats}): ${sanitizeWorkerError(result.error)}`
                        )
                        if (consecutiveErrors >= config.maxMissedHeartbeats) {
                            return yield* Effect.fail(
                                new WorkerLeaseLost({
                                    jobId,
                                    reason: 'too many consecutive heartbeat failures',
                                })
                            )
                        }
                    }
                    yield* Effect.sleep(config.heartbeatIntervalMs)
                }
            })
        }

        private completeJob(
            job: WorkerClaimedJob,
            workerId: string,
            lockToken: string,
            result: Record<string, unknown> | undefined
        ): Effect.Effect<void, unknown, WorkerQueueClientRequirements> {
            const self = this
            const input = {
                jobId: job.id,
                workerId,
                lockToken,
                ...(result === undefined ? {} : { result }),
            }
            return self.queue
                .complete(input)
                .pipe(
                    Effect.flatMap((output) =>
                        output.job === null
                            ? Effect.logWarning(
                                  `worker ${self.scope}: complete for job ${job.id} returned no job`
                              )
                            : Effect.void
                    )
                )
        }

        private failJob(
            job: WorkerClaimedJob,
            workerId: string,
            lockToken: string,
            error: unknown,
            retryable: boolean
        ): Effect.Effect<void, never, WorkerQueueClientRequirements> {
            const message = sanitizeWorkerError(error)
            return this.unlessInterrupted(
                `fail write for job ${job.id}`,
                this.queue.fail({
                    jobId: job.id,
                    workerId,
                    lockToken,
                    error: message,
                    retryable,
                })
            )
        }

        private unlessInterrupted(
            operation: string,
            effect: Effect.Effect<
                unknown,
                unknown,
                WorkerQueueClientRequirements
            >
        ): Effect.Effect<void, never, WorkerQueueClientRequirements> {
            const self = this
            return effect.pipe(
                Effect.asVoid,
                Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                        ? Effect.failCause(cause as Cause.Cause<never>)
                        : Effect.logWarning(
                              `worker ${self.scope}: ${operation} failed: ${sanitizeWorkerError(Cause.squash(cause))}`
                          )
                )
            )
        }
    }
}

/**
 * The providers a worker service module adds to run its queue runtime.
 *
 * API tier roots do not add these. A standalone worker module adds them for its
 * scope, providing the job registry, the authenticated queue client, the runtime
 * over them and (for long-lived service mode) the lifecycle binding that forks
 * and interrupts `run`. In one-shot mode (`WORKER_RUN_ONCE=1`) the lifecycle
 * binding is omitted and `runWorkerOnce` drains available jobs directly.
 */
export function workerRuntimeProviders(
    scope: WorkerScope,
    jobs: readonly WorkerJobDefinition[] = []
): Provider[] {
    if (!isWorkerRole(scope)) return []
    const providers: Provider[] = [
        {
            provide: WorkerJobRegistry,
            useFactory: () => new WorkerJobRegistry.live(scope, jobs),
        },
        {
            provide: WorkerQueueClient,
            useFactory: () => new WorkerQueueClient.live(scope),
        },
        {
            provide: WorkerRuntime,
            useFactory: (
                registry: WorkerJobRegistryShape,
                queue: WorkerQueueClientShape,
                host: EffectHostShape
            ) => new WorkerRuntime.live({ scope, registry, queue, host }),
            inject: [WorkerJobRegistry, WorkerQueueClient, EffectHost],
        },
    ]
    if (process.env.WORKER_RUN_ONCE === '1') return providers
    return [...providers, serviceLifecycle(WorkerRuntime)]
}

export type WorkerOnceResult = {
    readonly processed: number
}

/** The instance behind a provider token without triggering Nest's throwing/exit lookup path. */
function providerOf<T>(
    app: INestApplicationContext,
    token: unknown
): T | undefined {
    let container: unknown
    try {
        container = app.get(ModulesContainer, { strict: false })
    } catch {
        container = undefined
    }
    const values =
        typeof container === 'object' &&
        container !== null &&
        'values' in container &&
        typeof (container as { values?: unknown }).values === 'function'
            ? (container as { values: () => Iterable<unknown> }).values()
            : undefined
    if (values !== undefined) {
        for (const module of values) {
            const providers = (module as { providers?: unknown }).providers
            if (
                providers === undefined ||
                providers === null ||
                typeof (providers as { get?: unknown }).get !== 'function'
            ) {
                continue
            }
            const wrapper = (
                providers as Map<unknown, { instance?: unknown }>
            ).get(token)
            if (wrapper?.instance !== undefined && wrapper.instance !== null) {
                return wrapper.instance as T
            }
        }
        return undefined
    }
    // Simple fake apps may have no ModulesContainer; real Nest always takes the scan above.
    try {
        return app.get<T>(token as never, { strict: false }) ?? undefined
    } catch {
        return undefined
    }
}

/**
 * One-shot drain of this worker scope's available jobs, for `--once` / `WORKER_RUN_ONCE=1`.
 *
 * Worker-main ordering contract: detect `process.argv.includes('--once') || process.env.WORKER_RUN_ONCE === '1'`,
 * set `DEPLOYER_PROCESS_ROLE=worker`, `DEPLOYER_WORKER_SCOPE=<scope>` and `WORKER_RUN_ONCE=1` BEFORE dynamically
 * importing the local app module (module-level `workerRuntimeProviders` evaluates env at import time), then call
 * `runWorkerOnce(AppModule)` and exit 0/1.
 */
export async function runWorkerOnce(
    rootModule: Type<unknown>
): Promise<WorkerOnceResult> {
    const { createCompileContext } = await import('../bootstrap')
    const app: INestApplicationContext = await createCompileContext(rootModule)
    try {
        const runtime = providerOf<WorkerRuntimeShape>(app, WorkerRuntime)
        if (runtime === undefined) {
            throw new Error(
                `runWorkerOnce needs the WorkerRuntime provider (DEPLOYER_PROCESS_ROLE=${String(process.env.DEPLOYER_PROCESS_ROLE)}, DEPLOYER_WORKER_SCOPE=${String(process.env.DEPLOYER_WORKER_SCOPE)}, WORKER_RUN_ONCE=${String(process.env.WORKER_RUN_ONCE)}). One-shot needs worker role + WORKER_RUN_ONCE=1 set before the app module import.`
            )
        }
        const host = providerOf<EffectHostShape>(app, EffectHost)
        if (host === undefined) {
            throw new Error(
                'runWorkerOnce needs the EffectHost provider (is EffectHostModule imported?)'
            )
        }
        const processed = await Effect.runPromise(
            Effect.gen(function* () {
                const ctx = yield* Effect.promise(() => host.context())
                return yield* runtime
                    .drainOnce()
                    .pipe(Effect.provideContext(ctx))
            })
        )
        return { processed }
    } finally {
        await app.close()
    }
}
