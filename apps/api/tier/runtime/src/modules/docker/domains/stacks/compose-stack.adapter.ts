import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Cause, Context, Effect, Option, Result } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type {
    ComposeStack,
    ComposeStackLiveService,
    ComposeStackServiceResult,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

import { ComposeRuntimeRunner } from '../../../runners/compose/compose-runtime-runner.service'
import type { RuntimeExecutionInput } from '../../../runners/runtime-runner.interface'
import {
    COMPOSE_RUNTIME_MANUAL_PATH,
    composeRuntimeUnavailable,
    ComposeStackOwnershipConflict,
    type ComposeRuntimeUnavailable,
} from './compose-stack.errors'
import {
    classifyComposeOwnership,
    redactComposeLogLine,
    type ComposeManagedResource,
} from './compose-stack.rules'

export type ComposeStackAdapterOutcome = {
    readonly status: 'succeeded' | 'partial' | 'failed'
    readonly services: Readonly<Record<string, ComposeStackServiceResult>>
    readonly logExcerpt: string | null
    readonly reason: string | null
}

export type ComposeStackAdapterInspection = {
    readonly services: readonly ComposeStackLiveService[]
    readonly ownedResourceCount: number
}

export type ComposeStackAdapterLogs = {
    readonly lines: readonly {
        readonly service: string | null
        readonly line: string
        readonly timestamp: string | null
    }[]
    readonly truncated: boolean
}

export type ComposeStackRuntimePortShape = {
    /** Classify engine resources by ownership labels; conflicts refuse before mutation. */
    readonly inspect: (
        stack: ComposeStack
    ) => Effect.Effect<
        ComposeStackAdapterInspection,
        ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
    >
    readonly preflightAdopt: (
        stack: ComposeStack
    ) => Effect.Effect<
        ComposeStackAdapterInspection,
        ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
    >
    readonly up: (
        stack: ComposeStack
    ) => Effect.Effect<
        ComposeStackAdapterOutcome,
        ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
    >
    readonly redeploy: (
        stack: ComposeStack
    ) => Effect.Effect<
        ComposeStackAdapterOutcome,
        ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
    >
    readonly down: (
        stack: ComposeStack
    ) => Effect.Effect<
        ComposeStackAdapterOutcome,
        ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
    >
    readonly status: (
        stack: ComposeStack
    ) => Effect.Effect<
        ComposeStackAdapterInspection,
        ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
    >
    readonly logs: (
        stack: ComposeStack,
        options: {
            readonly tail: number
            readonly service?: string | undefined
        }
    ) => Effect.Effect<
        ComposeStackAdapterLogs,
        ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
    >
}

export class ComposeStackRuntimePort extends Context.Service<
    ComposeStackRuntimePort,
    ComposeStackRuntimePortShape
>()('runtime/ComposeStackRuntimePort') {}

type EngineResourceCollection = {
    readonly resources: readonly ComposeManagedResource[]
    readonly owned: readonly ComposeManagedResource[]
    readonly services: readonly ComposeStackLiveService[]
}

function errorText(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    if (typeof cause === 'object' && cause !== null) {
        const reason = (cause as { reason?: unknown }).reason
        if (typeof reason === 'string') return reason
        const message = (cause as { message?: unknown }).message
        if (typeof message === 'string') return message
    }
    return String(cause)
}

function truncateExcerpt(text: string): string {
    return redactComposeLogLine(text).slice(0, 4_000)
}

const dockerUnavailable = (reason: string) =>
    composeRuntimeUnavailable({
        dependency: 'docker engine',
        reason,
        manualPath: COMPOSE_RUNTIME_MANUAL_PATH,
    })

function acquireEngine(): Effect.Effect<
    DockerEngineShape,
    ComposeRuntimeUnavailable
> {
    return Effect.gen(function* () {
        const option = yield* Effect.serviceOption(DockerEngine)
        if (Option.isNone(option)) {
            return yield* Effect.fail(
                dockerUnavailable(
                    'DockerEngine is not wired into this runtime process'
                )
            )
        }
        const engine = option.value
        const ready = yield* engine
            .ping()
            .pipe(Effect.catch(() => Effect.succeed(false)))
        if (!ready) {
            return yield* Effect.fail(
                dockerUnavailable('Docker engine did not answer ping')
            )
        }
        return engine
    })
}

function containerServiceName(
    labels: Readonly<Record<string, string>>,
    name: string
): string {
    return (
        labels['com.docker.compose.service'] ??
        labels['deployer.compose_service'] ??
        name.replace(/^\/+/, '').replace(/^deployer-[^-]+-/, '') ??
        name
    )
}

function collectEngineResources(
    engine: DockerEngineShape,
    stack: ComposeStack
): Effect.Effect<
    EngineResourceCollection,
    ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
> {
    return Effect.gen(function* () {
        const containers = yield* engine.containers
            .list({ all: true })
            .pipe(
                Effect.catch((error) =>
                    Effect.fail(dockerUnavailable(errorText(error)))
                )
            )
        const swarmServices = yield* engine.swarmServices
            .list()
            .pipe(
                Effect.catch((error) =>
                    Effect.fail(dockerUnavailable(errorText(error)))
                )
            )

        const candidates: ComposeManagedResource[] = []
        const containerMeta = new Map<
            string,
            { state: string; name: string; labels: Record<string, string> }
        >()
        for (const info of containers) {
            const labels = info.Labels ?? {}
            const name = (info.Names?.[0] ?? info.Id).replace(/^\/+/, '')
            const resource: ComposeManagedResource = {
                kind: 'container',
                id: info.Id,
                name,
                labels,
            }
            candidates.push(resource)
            containerMeta.set(`${resource.kind}:${resource.id}`, {
                state: info.State ?? 'unknown',
                name,
                labels,
            })
        }
        const serviceMeta = new Map<
            string,
            {
                name: string
                labels: Record<string, string>
                updateState: string | null
                message: string | null
            }
        >()
        for (const service of swarmServices) {
            const labels = service.Spec.Labels ?? {}
            const resource: ComposeManagedResource = {
                kind: 'service',
                id: service.ID ?? service.Spec.Name,
                name: service.Spec.Name,
                labels,
            }
            candidates.push(resource)
            serviceMeta.set(`${resource.kind}:${resource.id}`, {
                name: service.Spec.Name,
                labels,
                updateState: service.UpdateStatus?.State ?? null,
                message: service.UpdateStatus?.Message ?? null,
            })
        }

        const classified = classifyComposeOwnership(candidates, stack)
        if (classified.conflicts.length > 0) {
            const first = classified.conflicts[0]!
            return yield* Effect.fail(
                new ComposeStackOwnershipConflict({
                    code: 'compose_stack_ownership_conflict',
                    resource: first.resource,
                    owner: first.owner,
                    reason: `${first.resource} is owned by ${first.owner}; refusing to touch another owner's resources`,
                })
            )
        }

        const servicesByKey = new Map<string, ComposeStackLiveService>()
        for (const resource of classified.owned) {
            if (resource.kind === 'container') {
                const meta = containerMeta.get(
                    `${resource.kind}:${resource.id}`
                )
                if (meta === undefined) continue
                const serviceName = containerServiceName(meta.labels, meta.name)
                const state = meta.state
                const status: ComposeStackLiveService['status'] =
                    state === 'running'
                        ? 'running'
                        : state === 'exited' ||
                            state === 'dead' ||
                            state === 'restarting' ||
                            state === 'removing'
                          ? 'failed'
                          : state === 'paused' || state === 'created'
                            ? 'stopped'
                            : 'unknown'
                const existing = servicesByKey.get(serviceName)
                if (existing === undefined || existing.status !== 'running') {
                    servicesByKey.set(serviceName, {
                        service: serviceName,
                        status,
                        containerId: resource.id,
                        serviceId: null,
                        detail:
                            status === 'failed'
                                ? `container state ${state}`
                                : null,
                    })
                }
                continue
            }
            if (resource.kind === 'service') {
                const meta = serviceMeta.get(`${resource.kind}:${resource.id}`)
                if (meta === undefined) continue
                const serviceName =
                    meta.labels['deployer.compose_service'] ??
                    meta.name.replace(/^deployer-[^-]+-/, '')
                const tasks = yield* engine.swarmServices
                    .listTasks(meta.name)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.fail(dockerUnavailable(errorText(error)))
                        )
                    )
                const runningTasks = tasks.filter(
                    (task) =>
                        task.DesiredState === 'running' &&
                        task.Status.State === 'running'
                ).length
                const failedTasks = tasks.filter(
                    (task) =>
                        task.Status.State === 'failed' ||
                        task.Status.State === 'rejected' ||
                        task.Status.Err !== undefined
                ).length
                const rollback =
                    meta.updateState !== null &&
                    /rollback|paused/i.test(meta.updateState)
                const status: ComposeStackLiveService['status'] =
                    rollback || failedTasks > 0
                        ? failedTasks > 0 && runningTasks > 0
                            ? 'degraded'
                            : 'failed'
                        : runningTasks > 0
                          ? 'running'
                          : tasks.length > 0
                            ? 'unknown'
                            : 'unknown'
                servicesByKey.set(serviceName, {
                    service: serviceName,
                    status,
                    containerId: null,
                    serviceId: resource.id,
                    detail:
                        meta.message ??
                        (failedTasks > 0
                            ? `${String(failedTasks)} task(s) failed`
                            : null),
                })
            }
        }

        return {
            resources: candidates,
            owned: classified.owned,
            services: [...servicesByKey.values()].sort((a, b) =>
                a.service.localeCompare(b.service)
            ),
        }
    })
}

function outcomeFromInspection(
    collection: EngineResourceCollection,
    successStatus: 'running' | 'stopped'
): ComposeStackAdapterOutcome {
    const services: Record<string, ComposeStackServiceResult> = {}
    for (const service of collection.services) {
        const ok = service.status === successStatus
        services[service.service] = {
            status: ok ? 'succeeded' : 'failed',
            containerId: service.containerId,
            serviceId: service.serviceId,
            error: ok
                ? null
                : (service.detail ?? `service status ${service.status}`),
            updatedAt: new Date().toISOString(),
        }
    }
    const entries = Object.entries(services)
    if (entries.length === 0) {
        return {
            status: 'failed',
            services,
            logExcerpt: null,
            reason: 'No engine resources owned by this stack were observed after the operation',
        }
    }
    const succeeded = entries.filter(
        ([, result]) => result.status === 'succeeded'
    ).length
    if (succeeded === entries.length) {
        return { status: 'succeeded', services, logExcerpt: null, reason: null }
    }
    const reason = entries
        .filter(([, result]) => result.status !== 'succeeded')
        .map(([name, result]) => `${name}: ${result.error ?? 'failed'}`)
        .join('; ')
    return {
        status: succeeded > 0 ? 'partial' : 'failed',
        services,
        logExcerpt: truncateExcerpt(reason),
        reason,
    }
}

function composeWorkspaceFile(stack: ComposeStack): {
    readonly root: string
    readonly file: string
} {
    const workspace =
        (process.env.WORKSPACE_DIR ?? '').trim() !== ''
            ? (process.env.WORKSPACE_DIR ?? '').trim()
            : '/tmp/deployer-workspace'
    const root = path.resolve(workspace, `deployment-${stack.id}`)
    const file = path.resolve(root, stack.composePath)
    if (file !== root && !file.startsWith(`${root}${path.sep}`)) {
        throw new Error('Compose path escapes the stack workspace')
    }
    return { root, file }
}

function resolveEnvRefs(refs: readonly string[]): Record<string, string> {
    const resolved: Record<string, string> = {}
    for (const ref of refs) {
        const value = process.env[ref]
        if (value !== undefined && value !== '') resolved[ref] = value
    }
    return resolved
}

function writeStackComposeFile(
    stack: ComposeStack
): Effect.Effect<string, ComposeRuntimeUnavailable> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const { file } = composeWorkspaceFile(stack)
            await mkdir(path.dirname(file), { recursive: true })
            await writeFile(file, stack.composeContent, 'utf8')
            return file
        },
        catch: (cause) =>
            composeRuntimeUnavailable({
                dependency: 'stack workspace filesystem',
                reason: `Could not write compose file: ${errorText(cause)}`,
                manualPath: COMPOSE_RUNTIME_MANUAL_PATH,
            }),
    })
}

function syntheticRunnerInput(
    stack: ComposeStack,
    env: Record<string, string>
): RuntimeExecutionInput {
    return {
        deployment: {
            deploymentId: stack.id,
            serviceId: `compose-stack:${stack.id}`,
            projectId: stack.projectId,
            environment: stack.environment,
            deploymentContainerName: null,
            deploymentContainerImage: null,
            healthCheckUrl: null,
        },
        artifact: {
            containerImage: null,
            containerName: null,
            artifactDigest: null,
            artifactSizeBytes: null,
            buildLogsUrl: null,
        },
        healthGateConfig: { maxRetries: 1, retryIntervalMs: 500 },
        runtimeRunnerOptions: {
            runner: 'docker_compose',
            dockerCompose: {
                composeFile: stack.composePath,
                ...(stack.profiles.length > 0
                    ? { profiles: [...stack.profiles] }
                    : {}),
            },
        },
        ...(Object.keys(env).length > 0
            ? { executorOptions: { environmentVariables: env } }
            : {}),
    } as RuntimeExecutionInput
}

/**
 * Live compose stack adapter over the existing Docker engine and compose
 * runner. It calls the runner once per up/redeploy, writes the persisted
 * compose document into the stack's own workspace directory, then reads the
 * engine back to report per-service facts. No result is fabricated: an absent
 * engine/runner is a typed `compose_runtime_unavailable`.
 */
export class ComposeStackRuntimeAdapter extends ComposeStackRuntimePort {
    static readonly live = class ComposeStackRuntimeAdapterImpl implements ComposeStackRuntimePortShape {
        inspect = (stack: ComposeStack) =>
            Effect.gen(function* () {
                const engine = yield* acquireEngine()
                const collection = yield* collectEngineResources(engine, stack)
                return {
                    services: collection.services,
                    ownedResourceCount: collection.owned.length,
                }
            })

        preflightAdopt = this.inspect

        private realize(
            stack: ComposeStack
        ): Effect.Effect<
            ComposeStackAdapterOutcome,
            ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
        > {
            return Effect.gen(function* () {
                const engine = yield* acquireEngine()
                // Ownership is verified before anything touches the engine.
                yield* collectEngineResources(engine, stack)
                const runnerOption =
                    yield* Effect.serviceOption(ComposeRuntimeRunner)
                if (Option.isNone(runnerOption)) {
                    return yield* Effect.fail(
                        composeRuntimeUnavailable({
                            dependency:
                                'docker compose runner (ComposeRuntimeRunner)',
                            reason: 'ComposeRuntimeRunner is not wired into this runtime process',
                            manualPath: COMPOSE_RUNTIME_MANUAL_PATH,
                        })
                    )
                }
                const runner = runnerOption.value
                yield* writeStackComposeFile(stack)
                const env = resolveEnvRefs(stack.envRefs)
                const input = syntheticRunnerInput(stack, env)
                const result = yield* (
                    runner.executeRuntime(input) as Effect.Effect<
                        unknown,
                        unknown,
                        never
                    >
                ).pipe(
                    Effect.catchCause((cause) => {
                        const failure = Cause.squash(cause)
                        const reason = errorText(failure)
                        if (
                            /service not found|not provided|missing service/i.test(
                                reason
                            )
                        ) {
                            return Effect.fail(
                                composeRuntimeUnavailable({
                                    dependency:
                                        'docker compose runner dependencies',
                                    reason,
                                    manualPath: COMPOSE_RUNTIME_MANUAL_PATH,
                                })
                            )
                        }
                        return Effect.fail(new Error(reason))
                    }),
                    Effect.result
                )
                if (Result.isFailure(result)) {
                    if (
                        typeof result.failure === 'object' &&
                        result.failure !== null &&
                        (result.failure as { _tag?: unknown })._tag ===
                            'ComposeRuntimeUnavailable'
                    ) {
                        return yield* Effect.fail(
                            result.failure as ComposeRuntimeUnavailable
                        )
                    }
                    const reason = truncateExcerpt(errorText(result.failure))
                    return {
                        status: 'failed',
                        services: {},
                        logExcerpt: reason,
                        reason: `Compose runner failed: ${reason}`,
                    }
                }
                const inspected = yield* collectEngineResources(
                    engine,
                    stack
                ).pipe(Effect.result)
                if (Result.isFailure(inspected)) {
                    const reason = truncateExcerpt(errorText(inspected.failure))
                    return {
                        status: 'failed',
                        services: {},
                        logExcerpt: reason,
                        reason: `Compose engine inspection failed after runner: ${reason}`,
                    }
                }
                return outcomeFromInspection(inspected.success, 'running')
            })
        }

        up = (stack: ComposeStack) => this.realize(stack)
        redeploy = (stack: ComposeStack) => this.realize(stack)

        down(
            stack: ComposeStack
        ): Effect.Effect<
            ComposeStackAdapterOutcome,
            ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
        > {
            return Effect.gen(function* () {
                const engine = yield* acquireEngine()
                const collection = yield* collectEngineResources(engine, stack)
                const services: Record<string, ComposeStackServiceResult> = {}
                for (const resource of collection.owned) {
                    const serviceName =
                        resource.labels['deployer.compose_service'] ??
                        resource.labels['com.docker.compose.service'] ??
                        resource.name
                    const removal =
                        resource.kind === 'container'
                            ? engine.containers.remove(resource.id).pipe(
                                  Effect.catch((error) =>
                                      error._tag === 'DockerNotFound'
                                          ? Effect.void
                                          : Effect.fail(error)
                                  ),
                                  Effect.result
                              )
                            : engine.swarmServices
                                  .remove(resource.name)
                                  .pipe(Effect.result)
                    const removed = yield* removal
                    const failed = Result.isFailure(removed)
                    const existing = services[serviceName]
                    if (
                        existing !== undefined &&
                        existing.status === 'failed' &&
                        failed
                    ) {
                        continue
                    }
                    services[serviceName] = {
                        status: failed ? 'failed' : 'succeeded',
                        containerId:
                            resource.kind === 'container' ? resource.id : null,
                        serviceId:
                            resource.kind === 'service' ? resource.id : null,
                        error: failed
                            ? truncateExcerpt(errorText(removed.failure))
                            : null,
                        updatedAt: new Date().toISOString(),
                    }
                }
                const entries = Object.entries(services)
                if (entries.length === 0) {
                    return {
                        status: 'succeeded',
                        services,
                        logExcerpt: null,
                        reason: null,
                    }
                }
                const failures = entries.filter(
                    ([, result]) => result.status === 'failed'
                )
                if (failures.length === 0) {
                    return {
                        status: 'succeeded',
                        services,
                        logExcerpt: null,
                        reason: null,
                    }
                }
                const reason = failures
                    .map(
                        ([name, result]) =>
                            `${name}: ${result.error ?? 'failed'}`
                    )
                    .join('; ')
                return {
                    status:
                        failures.length === entries.length
                            ? 'failed'
                            : 'partial',
                    services,
                    logExcerpt: truncateExcerpt(reason),
                    reason,
                }
            })
        }

        status = (stack: ComposeStack) =>
            Effect.gen(function* () {
                const engine = yield* acquireEngine()
                const collection = yield* collectEngineResources(engine, stack)
                return {
                    services: collection.services,
                    ownedResourceCount: collection.owned.length,
                }
            })

        logs(
            stack: ComposeStack,
            options: {
                readonly tail: number
                readonly service?: string | undefined
            }
        ): Effect.Effect<
            ComposeStackAdapterLogs,
            ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
        > {
            return Effect.gen(function* () {
                const engine = yield* acquireEngine()
                const collection = yield* collectEngineResources(engine, stack)
                const lines: {
                    service: string | null
                    line: string
                    timestamp: string | null
                }[] = []
                for (const resource of collection.owned) {
                    if (resource.kind === 'container') {
                        const serviceName = containerServiceName(
                            resource.labels,
                            resource.name
                        )
                        if (
                            options.service !== undefined &&
                            options.service !== serviceName
                        ) {
                            continue
                        }
                        const text = yield* engine.logs
                            .read(resource.id, {
                                stdout: true,
                                stderr: true,
                                tail: options.tail,
                                timestamps: true,
                            })
                            .pipe(
                                Effect.catch((error) =>
                                    Effect.fail(
                                        dockerUnavailable(errorText(error))
                                    )
                                )
                            )
                        for (const line of text.split('\n')) {
                            if (line.length === 0) continue
                            lines.push({
                                service: serviceName,
                                line: redactComposeLogLine(line),
                                timestamp: null,
                            })
                        }
                    } else {
                        const serviceName =
                            resource.labels['deployer.compose_service'] ??
                            resource.name
                        if (
                            options.service !== undefined &&
                            options.service !== serviceName
                        ) {
                            continue
                        }
                        const text = yield* engine.swarmServices
                            .logs(resource.name, {
                                stdout: true,
                                stderr: true,
                                tail: options.tail,
                                timestamps: true,
                            })
                            .pipe(Effect.catch(() => Effect.succeed('')))
                        for (const line of text.split('\n')) {
                            if (line.length === 0) continue
                            lines.push({
                                service: serviceName,
                                line: redactComposeLogLine(line),
                                timestamp: null,
                            })
                        }
                    }
                }
                const bounded = lines.slice(
                    -Math.max(1, Math.min(1000, options.tail))
                )
                return {
                    lines: bounded,
                    truncated: lines.length > bounded.length,
                }
            })
        }
    }
}
