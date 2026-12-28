import { Context, Effect } from 'effect'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import type {
    RuntimeAppJob,
    RuntimeConfigSnapshot,
    RuntimeFlagsEvaluations,
    RuntimeJobEnqueueBody,
    RuntimeJobRun,
    RuntimeJobSchedule,
    RuntimeLogsPage,
    RuntimeMetricsSnapshot,
    runtimeInfoSchema,
    runtimeServiceSchema,
    runtimeWhoamiSchema,
} from '@deployer/runtime-app-contracts'

import { RuntimeServiceNotFound } from '../runtime.errors'

import type { z } from 'zod/v4'

/**
 * The record types below are derived from the contract schemas, not
 * restated: a schema change moves these with it. The `z` import is type-only
 * (erased at runtime), so the example carries no zod runtime import in src.
 */
/** One resolvable service, exactly as the discovery contract declares it. */
export type RuntimeServiceRecord = z.infer<typeof runtimeServiceSchema>

/** The `meta.info` answer, exactly as the contract declares it. */
export type RuntimeInfo = z.infer<typeof runtimeInfoSchema>

/** The `meta.whoami` answer, exactly as the contract declares it. */
export type RuntimeWhoami = z.infer<typeof runtimeWhoamiSchema>

/** One log line, exactly as the logs contract declares it. */
export type RuntimeLogLine = RuntimeLogsPage['lines'][number]

/**
 * The example's in-memory roster.
 *
 * `worker` mirrors the canonical fixture in `runtime-sdk.spec.ts`
 * (`http://worker:3000`, two replicas, not yet deployed), so this example
 * serves the same record the transport spec asserts. `api` follows the same
 * shape with a deployment attached.
 */
export const EXAMPLE_SERVICES: readonly RuntimeServiceRecord[] = [
    {
        name: 'api',
        endpoint: 'http://api:3000',
        healthy: true,
        replicas: 1,
        deploymentId: 'dep_example',
    },
    {
        name: 'worker',
        endpoint: 'http://worker:3000',
        healthy: true,
        replicas: 2,
        deploymentId: null,
    },
]

/**
 * The example's in-memory log fixture, oldest first.
 *
 * Same shape Docker lines take on the node agent: fixed timestamps and unique
 * ids keep a page deterministic across calls, and the three lines cover both
 * streams and every level the contract declares.
 */
export const EXAMPLE_LOG_LINES: readonly RuntimeLogLine[] = [
    {
        id: 'container_example:line_1',
        containerId: 'container_example',
        containerName: 'api-example-1',
        at: '2026-12-14T00:00:00.000Z',
        stream: 'stdout',
        level: 'info',
        text: 'listening on :3000',
    },
    {
        id: 'container_example:line_2',
        containerId: 'container_example',
        containerName: 'api-example-1',
        at: '2026-12-14T00:00:01.000Z',
        stream: 'stderr',
        level: 'warn',
        text: 'upstream probe timed out; retrying',
    },
    {
        id: 'container_example:line_3',
        containerId: 'container_example',
        containerName: 'api-example-1',
        at: '2026-12-14T00:00:02.000Z',
        stream: 'stderr',
        level: 'error',
        text: 'request failed: database unavailable',
    },
]

/**
 * The example's in-memory metrics fixture: one container's latest sample.
 *
 * Fixed timestamps and non-negative CPU/memory figures keep every snapshot
 * identical, as if one deployment's container had just been sampled.
 */
export const EXAMPLE_METRICS_SNAPSHOT: RuntimeMetricsSnapshot = {
    containers: [
        {
            containerId: 'container_example',
            containerName: 'api-example-1',
            cpuUsage: 1.25,
            memoryUsage: 52_428_800,
            memoryLimit: 134_217_728,
            at: '2026-12-14T00:00:02.000Z',
        },
    ],
    at: '2026-12-14T00:00:02.000Z',
}

/**
 * The runtime example's surface: protocol handshake, caller identity,
 * service discovery over an in-memory roster, and fixture log/metric reads.
 * No method needs a collaborator, so every `R` channel is empty and a handler
 * that yields this tag requires exactly this tag.
 */
export const EXAMPLE_CONFIG_VARIABLES = [
    {
        key: 'DATABASE_URL',
        source: 'project' as const,
        scope: 'runtime' as const,
        secret: true,
        value: null,
    },
    {
        key: 'APP_MODE',
        source: 'environment' as const,
        scope: 'both' as const,
        secret: false,
        value: 'example',
    },
]

export const EXAMPLE_JOB_SCHEDULE: RuntimeJobSchedule = {
    id: 'job-1',
    serviceId: 'svc_example',
    name: 'job-1',
    enabled: true,
    kind: 'cron',
    expression: '0 * * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'echo example',
    steps: null,
    retries: 0,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'skip',
    retryBackoffSeconds: 0,
    timeoutSeconds: 60,
    ttlSeconds: 300,
    rowVersion: 1,
    refusal: null,
    nextRunAt: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
}

export const EXAMPLE_JOB_RUN: RuntimeJobRun = {
    id: 'run-1',
    scheduleId: 'job-1',
    status: 'success',
    trigger: 'manual',
    actor: null,
    scheduledFor: null,
    attempt: 1,
    hasLogs: false,
    startedAt: '2026-12-14T00:00:00.000Z',
    finishedAt: '2026-12-14T00:00:01.000Z',
    exitCode: 0,
    containerId: null,
    error: null,
    createdAt: '2026-12-14T00:00:00.000Z',
}

export type RuntimeServiceShape = {
    readonly info: () => Effect.Effect<RuntimeInfo>
    readonly whoami: (
        workload: WorkloadPrincipal
    ) => Effect.Effect<RuntimeWhoami>
    readonly resolve: (
        name: string
    ) => Effect.Effect<RuntimeServiceRecord, RuntimeServiceNotFound>
    readonly list: () => Effect.Effect<{
        services: RuntimeServiceRecord[]
    }>
    readonly logs: (
        deploymentId: string,
        input: { readonly since?: Date; readonly limit: number }
    ) => Effect.Effect<RuntimeLogsPage>
    readonly streamLogs: (
        deploymentId: string,
        input: { readonly since?: Date; readonly tail: number }
    ) => Effect.Effect<AsyncGenerator<RuntimeLogLine>>
    readonly metrics: (
        deploymentId: string
    ) => Effect.Effect<RuntimeMetricsSnapshot>
    readonly config: (
        workload: WorkloadPrincipal
    ) => Effect.Effect<RuntimeConfigSnapshot>
    readonly flags: (
        workload: WorkloadPrincipal,
        input: { readonly keys?: string; readonly subjectId?: string }
    ) => Effect.Effect<RuntimeFlagsEvaluations>
    readonly jobs: (
        workload: WorkloadPrincipal
    ) => Effect.Effect<{ jobs: RuntimeJobSchedule[] }>
    readonly jobRuns: (
        workload: WorkloadPrincipal,
        input: { readonly id: string; readonly limit: number }
    ) => Effect.Effect<{ runs: RuntimeJobRun[] }>
    readonly enqueueJob: (
        workload: WorkloadPrincipal,
        input: RuntimeJobEnqueueBody
    ) => Effect.Effect<RuntimeAppJob>
    readonly getJob: (
        workload: WorkloadPrincipal,
        id: string
    ) => Effect.Effect<RuntimeAppJob, RuntimeServiceNotFound>
}

/**
 * Tag and implementation together, the health precedent: the tag is the
 * contract, `live` the one implementation, provided as
 * `{ provide: RuntimeService, useClass: RuntimeService.live }`.
 *
 * The roster is a constructor argument with a default because the module
 * wires the service with a no-arg `useClass`, while a spec can pass its own
 * roster to `new RuntimeService.live(…)`.
 */
export class RuntimeService extends Context.Service<
    RuntimeService,
    RuntimeServiceShape
>()('example/RuntimeService') {
    static readonly live = class RuntimeServiceImpl implements RuntimeServiceShape {
        private readonly appJobs = new Map<string, RuntimeAppJob>()
        private readonly jobsByIdempotency = new Map<string, RuntimeAppJob>()
        private jobSequence = 1

        constructor(
            private readonly services: readonly RuntimeServiceRecord[] = EXAMPLE_SERVICES
        ) {
            const seed: RuntimeAppJob = {
                id: 'job-1',
                serviceId: 'svc_example',
                deploymentId: 'dep_example',
                status: 'queued',
                command: 'echo job-1',
                result: null,
                error: null,
                attempt: 1,
                maxAttempts: 1,
                timeoutSeconds: 60,
                ttlSeconds: 360,
                createdAt: '2026-12-16T00:00:00.000Z',
                startedAt: null,
                finishedAt: null,
                expiresAt: '2026-12-16T01:00:00.000Z',
            }
            this.appJobs.set(seed.id, seed)
        }

        info(): ReturnType<RuntimeServiceShape['info']> {
            return Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: [
                    'identity',
                    'discovery',
                    'config',
                    'flags',
                    'logs',
                    'metrics',
                    'jobs',
                ],
            })
        }

        whoami(
            workload: WorkloadPrincipal
        ): ReturnType<RuntimeServiceShape['whoami']> {
            return Effect.succeed({
                workloadId: workload.workloadId,
                serviceId: workload.serviceId,
                deploymentId: workload.deploymentId,
                projectId: workload.projectId,
                environment: workload.environment,
                node: workload.node,
                scopes: [...workload.scopes],
                protocolVersion: 1,
            })
        }

        resolve(name: string): ReturnType<RuntimeServiceShape['resolve']> {
            return Effect.gen({ self: this }, function* () {
                const record = this.services.find(
                    (service) => service.name === name
                )
                if (record === undefined) {
                    return yield* Effect.fail(new RuntimeServiceNotFound(name))
                }
                return record
            })
        }

        list(): ReturnType<RuntimeServiceShape['list']> {
            return Effect.succeed({ services: [...this.services] })
        }

        logs(
            _deploymentId: string,
            input: { readonly since?: Date; readonly limit: number }
        ): ReturnType<RuntimeServiceShape['logs']> {
            // The deployment is the authenticated principal's in production;
            // the fixture serves the same lines for any id.
            const since = input.since
            const filtered =
                since === undefined
                    ? EXAMPLE_LOG_LINES
                    : EXAMPLE_LOG_LINES.filter(
                          (line) => Date.parse(line.at) >= since.getTime()
                      )
            const start = Math.max(0, filtered.length - input.limit)
            return Effect.succeed({
                lines: filtered.slice(start).map((line) => ({ ...line })),
                truncated: filtered.length > input.limit,
            })
        }

        streamLogs(
            _deploymentId: string,
            input: { readonly since?: Date; readonly tail: number }
        ): ReturnType<RuntimeServiceShape['streamLogs']> {
            // Same fixture-only deployment handling as the unary read.
            const since = input.since
            const filtered =
                since === undefined
                    ? EXAMPLE_LOG_LINES
                    : EXAMPLE_LOG_LINES.filter(
                          (line) => Date.parse(line.at) >= since.getTime()
                      )
            const start = Math.max(0, filtered.length - input.tail)
            const lines = filtered.slice(start).map((line) => ({ ...line }))
            return Effect.succeed(
                // Async to match the engine's streamed iterator.
                (async function* (): AsyncGenerator<RuntimeLogLine> {
                    await Promise.resolve()
                    for (const line of lines) {
                        yield line
                    }
                })()
            )
        }

        metrics(
            _deploymentId: string
        ): ReturnType<RuntimeServiceShape['metrics']> {
            // Same fixture-only deployment handling as the log reads.
            return Effect.succeed({
                containers: EXAMPLE_METRICS_SNAPSHOT.containers.map(
                    (container) => ({ ...container })
                ),
                at: EXAMPLE_METRICS_SNAPSHOT.at,
            })
        }

        config(
            workload: WorkloadPrincipal
        ): ReturnType<RuntimeServiceShape['config']> {
            return Effect.succeed({
                deploymentId: workload.deploymentId,
                serviceId: workload.serviceId,
                projectId: workload.projectId,
                environment: workload.environment,
                environmentId: 'env_example',
                environmentName: workload.environment,
                environmentKind: 'development',
                variables: EXAMPLE_CONFIG_VARIABLES.map((variable) => ({
                    ...variable,
                })),
                generatedAt: '2026-12-14T00:00:02.000Z',
            })
        }

        flags(
            _workload: WorkloadPrincipal,
            input: { readonly keys?: string; readonly subjectId?: string }
        ): ReturnType<RuntimeServiceShape['flags']> {
            const requested =
                input.keys === undefined
                    ? null
                    : new Set(
                          input.keys
                              .split(',')
                              .map((key) => key.trim())
                              .filter((key) => key.length > 0)
                      )
            const evaluations = [
                {
                    key: 'example.flag',
                    value: true,
                    kind: 'boolean' as const,
                    source: 'flag' as const,
                    reason: 'matched' as const,
                    flagId: 'flag_example',
                    scopeKind: 'service' as const,
                },
            ]
            return Effect.succeed({
                evaluations: evaluations.filter(
                    (evaluation) =>
                        requested === null || requested.has(evaluation.key)
                ),
                generatedAt: '2026-12-14T00:00:02.000Z',
            })
        }

        jobs(
            workload: WorkloadPrincipal
        ): ReturnType<RuntimeServiceShape['jobs']> {
            return Effect.succeed({
                jobs: [
                    {
                        ...EXAMPLE_JOB_SCHEDULE,
                        serviceId: workload.serviceId,
                    },
                ],
            })
        }

        jobRuns(
            _workload: WorkloadPrincipal,
            input: { readonly id: string; readonly limit: number }
        ): ReturnType<RuntimeServiceShape['jobRuns']> {
            const runs =
                input.id === EXAMPLE_JOB_RUN.scheduleId
                    ? [{ ...EXAMPLE_JOB_RUN }]
                    : []
            return Effect.succeed({ runs: runs.slice(0, input.limit) })
        }

        enqueueJob(
            workload: WorkloadPrincipal,
            input: RuntimeJobEnqueueBody
        ): ReturnType<RuntimeServiceShape['enqueueJob']> {
            const key =
                input.idempotencyKey === undefined
                    ? undefined
                    : `${workload.serviceId}:${input.idempotencyKey}`
            if (key !== undefined) {
                const existing = this.jobsByIdempotency.get(key)
                if (existing !== undefined) return Effect.succeed(existing)
            }
            this.jobSequence += 1
            const job: RuntimeAppJob = {
                id: `job-example-${String(this.jobSequence)}`,
                serviceId: workload.serviceId,
                deploymentId: workload.deploymentId,
                status: 'queued',
                command: input.command,
                result: null,
                error: null,
                attempt: 1,
                maxAttempts: 1,
                timeoutSeconds: input.timeoutSeconds ?? 60,
                ttlSeconds: 360,
                createdAt: '2026-12-16T00:00:00.000Z',
                startedAt: null,
                finishedAt: null,
                expiresAt: '2026-12-16T01:00:00.000Z',
            }
            this.appJobs.set(job.id, job)
            if (key !== undefined) this.jobsByIdempotency.set(key, job)
            return Effect.succeed(job)
        }

        getJob(
            workload: WorkloadPrincipal,
            id: string
        ): ReturnType<RuntimeServiceShape['getJob']> {
            const job = this.appJobs.get(id)
            return job?.serviceId !== workload.serviceId
                ? Effect.fail(new RuntimeServiceNotFound(id))
                : Effect.succeed(job)
        }
    }
}
