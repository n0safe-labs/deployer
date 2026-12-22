import { Context, Effect, Option } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    resolveNomadClusterConfig,
    type NomadEnvReader,
} from '../runners/nomad/nomad-cluster-config'
import { RunnerEnvPort } from '../runners/runners.ports'
import { KubernetesClusterRegistry } from '../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import type { KubernetesClusterConfig } from '../runners/kubernetes/kubernetes-cluster-config'
import {
    KubernetesScheduleApi,
    NomadScheduleApi,
    type KubernetesScheduleFetch,
    type NomadExecutorConfig,
    type NomadScheduleFetch,
} from '../schedule-executors/schedule-executor.adapters'
import {
    KUBERNETES_MANUAL_PATH,
    NOMAD_MANUAL_PATH,
    ScheduleExecutorDependencyMissing,
    ScheduleExecutorRefused,
    ScheduleExecutorUpstreamFailed,
} from '../schedule-executors/schedule-executor.errors'
import {
    boundKubernetesNamespace,
    boundNomadNamespace,
    specHashOf,
} from '../schedule-executors/schedule-executor.rules'

import {
    RuntimeAppG03Error,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import type {
    RuntimeScheduleExternalStatus,
    RuntimeScheduleRecord,
    RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'
import {
    assertKubernetesScheduleNamespace,
    assertNomadScheduleName,
    buildKubernetesScheduleJobManifest,
    buildNomadScheduleJobManifest,
    externalNameFromKubernetesBody,
    externalNameFromNomadJob,
    externalUidFromKubernetesBody,
    kubernetesExistingJobOwnedBy,
    kubernetesScheduleJobName,
    nomadExistingJobOwnedBy,
    nomadScheduleJobName,
    parseKubernetesScheduleJobStatus,
    parseNomadScheduleJobStatus,
    reconcileKubernetesScheduleJob,
    reconcileNomadScheduleJob,
    type RuntimeAppScheduleReconcileOutcome,
} from './runtime-app.schedule-executor.rules'

export type RuntimeAppScheduleDispatchInput = {
    readonly schedule: RuntimeScheduleRecord
    readonly runId: string
    readonly scheduledFor: Date
    readonly claims: WorkloadAssertionClaims
    readonly image: string
    readonly imageDigest: string
    readonly command: readonly string[]
    readonly timeoutMs: number
    readonly ttlSeconds: number
}

export type RuntimeAppScheduleDispatchResult = {
    readonly provider: 'kubernetes' | 'nomad'
    readonly clusterId: string
    readonly namespace: string
    readonly datacenter?: string
    readonly externalName: string
    readonly externalUid: string | null
    readonly externalStatus: RuntimeScheduleExternalStatus
    readonly specHash: string
}

export type RuntimeAppScheduleReconcileInput = {
    readonly schedule: RuntimeScheduleRecord
    readonly run: RuntimeScheduleRunRecord
}

export type RuntimeAppScheduleReconcileResult =
    RuntimeAppScheduleReconcileOutcome

export type RuntimeAppScheduleExecutorPortShape = {
    readonly dispatch: (
        input: RuntimeAppScheduleDispatchInput
    ) => Effect.Effect<
        RuntimeAppScheduleDispatchResult,
        RuntimeAppG03ServiceError
    >
    readonly reconcileRun: (
        input: RuntimeAppScheduleReconcileInput
    ) => Effect.Effect<
        RuntimeAppScheduleReconcileResult,
        RuntimeAppG03ServiceError
    >
}

export type RuntimeAppScheduleKubernetesRegistry = {
    readonly resolve: (
        clusterId?: string
    ) => Effect.Effect<KubernetesClusterConfig, unknown, never>
}

export type RuntimeAppScheduleExecutorOptions = {
    readonly fetch?: (
        input: string,
        init?: RequestInit & { readonly tls?: { readonly ca?: string } }
    ) => Promise<Response>
    readonly kubernetesRegistry?: RuntimeAppScheduleKubernetesRegistry
    readonly runnerEnv?: NomadEnvReader
    readonly kubernetesApi?: Pick<KubernetesScheduleApi, 'createJob' | 'getJob'>
    readonly nomadApi?: Pick<
        NomadScheduleApi,
        'getJob' | 'submitJob' | 'listAllocations'
    >
}

function messageOf(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) return error.message
    if (typeof error === 'object' && error !== null) {
        const record = error as {
            readonly reason?: unknown
            readonly message?: unknown
        }
        if (typeof record.reason === 'string' && record.reason.length > 0) {
            return record.reason
        }
        if (typeof record.message === 'string' && record.message.length > 0) {
            return record.message
        }
    }
    return String(error)
}

function dependencyRefusal(input: {
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
    readonly provider: 'kubernetes' | 'nomad'
}): RuntimeAppG03PreconditionError {
    return new RuntimeAppG03PreconditionError(
        'schedule_executor_dependency_missing',
        input.reason,
        {
            code: 'dependency_missing',
            dependency: input.dependency,
            manualPath: input.manualPath,
            provider: input.provider,
        }
    )
}

function upstreamRefusal(
    error: ScheduleExecutorUpstreamFailed
): RuntimeAppG03UnavailableError {
    const manualPath =
        error.provider === 'kubernetes'
            ? KUBERNETES_MANUAL_PATH
            : NOMAD_MANUAL_PATH
    return new RuntimeAppG03UnavailableError(
        'schedule_executor_upstream_failed',
        error.reason,
        {
            code: 'upstream_failed',
            provider: error.provider,
            operation: error.operation,
            status: error.status,
            retryable: true,
            dependency:
                error.provider === 'kubernetes'
                    ? 'kubernetes-api'
                    : 'nomad-api',
            manualPath,
        }
    )
}

export function mapScheduleExecutorError(
    error: unknown,
    provider: 'kubernetes' | 'nomad'
): RuntimeAppG03ServiceError {
    if (error instanceof RuntimeAppG03Error) return error
    if (error instanceof ScheduleExecutorDependencyMissing) {
        return dependencyRefusal({
            dependency: error.dependency,
            manualPath: error.manualPath,
            reason: error.reason,
            provider,
        })
    }
    if (error instanceof ScheduleExecutorRefused) {
        const defaultManualPath =
            provider === 'kubernetes'
                ? KUBERNETES_MANUAL_PATH
                : NOMAD_MANUAL_PATH
        if (error.code === 'namespace_not_allowed') {
            return new RuntimeAppG03PreconditionError(
                'namespace_not_allowed',
                error.reason,
                {
                    code: 'namespace_not_allowed',
                    dependency:
                        provider === 'kubernetes'
                            ? 'kubernetes-namespace'
                            : 'nomad-namespace',
                    manualPath: defaultManualPath,
                    provider,
                }
            )
        }
        const manualPath = error.manualPath ?? defaultManualPath
        if (error.code === 'ownership_conflict') {
            return new RuntimeAppG03PreconditionError(
                'ownership_conflict',
                error.reason,
                {
                    code: 'ownership_conflict',
                    dependency: null,
                    manualPath,
                    provider,
                }
            )
        }
        return new RuntimeAppG03PreconditionError(error.code, error.reason, {
            code: error.code,
            dependency: error.dependency,
            manualPath,
            provider,
        })
    }
    if (error instanceof ScheduleExecutorUpstreamFailed) {
        return upstreamRefusal(error)
    }
    return new RuntimeAppG03UnavailableError(
        'schedule_executor_upstream_failed',
        messageOf(error),
        {
            code: 'upstream_failed',
            provider,
            operation: 'dispatch',
            status: null,
            retryable: true,
            dependency:
                provider === 'kubernetes' ? 'kubernetes-api' : 'nomad-api',
            manualPath:
                provider === 'kubernetes'
                    ? KUBERNETES_MANUAL_PATH
                    : NOMAD_MANUAL_PATH,
        }
    )
}

/**
 * Runtime-app schedule executor port: dispatches a due schedule occurrence as a
 * real one-shot Kubernetes batch/v1 Job or Nomad batch job, reusing H09's
 * HTTP adapters/rules/error classes. Every missing dependency or upstream
 * failure is a typed refusal; success never fabricates an external object.
 */
export class RuntimeAppScheduleExecutorPort extends Context.Service<
    RuntimeAppScheduleExecutorPort,
    RuntimeAppScheduleExecutorPortShape
>()('runtime/RuntimeAppScheduleExecutorPort') {
    static readonly live = class RuntimeAppScheduleExecutorPortImpl implements RuntimeAppScheduleExecutorPortShape {
        private readonly options: RuntimeAppScheduleExecutorOptions

        constructor(options: RuntimeAppScheduleExecutorOptions = {}) {
            this.options = options
        }

        private resolveKubernetes(
            clusterId: string
        ): Effect.Effect<KubernetesClusterConfig, RuntimeAppG03ServiceError> {
            const lookup =
                clusterId.trim() === '' ? undefined : clusterId.trim()
            return Effect.gen({ self: this }, function* () {
                if (this.options.kubernetesRegistry !== undefined) {
                    const outcome = yield* Effect.result(
                        lookup === undefined
                            ? this.options.kubernetesRegistry.resolve()
                            : this.options.kubernetesRegistry.resolve(lookup)
                    )
                    if (outcome._tag === 'Success') return outcome.success
                    const reason = messageOf(outcome.failure)
                    const dependency =
                        /No Kubernetes (?:cluster configuration|credentials)|service-account|has no token|does not exist|No Kubernetes cluster/i.test(
                            reason
                        )
                            ? 'kubernetes-cluster-credentials'
                            : 'kubernetes-cluster'
                    return yield* Effect.fail(
                        dependencyRefusal({
                            dependency,
                            manualPath: KUBERNETES_MANUAL_PATH,
                            reason,
                            provider: 'kubernetes',
                        })
                    )
                }
                const registryOption = yield* Effect.serviceOption(
                    KubernetesClusterRegistry
                )
                if (Option.isNone(registryOption)) {
                    return yield* Effect.fail(
                        dependencyRefusal({
                            dependency: 'kubernetes-cluster',
                            manualPath: KUBERNETES_MANUAL_PATH,
                            reason: 'Kubernetes cluster registry is unavailable; configure cluster credentials in the runtime',
                            provider: 'kubernetes',
                        })
                    )
                }
                const outcome = yield* Effect.result(
                    (lookup === undefined
                        ? registryOption.value.resolve()
                        : registryOption.value.resolve(
                              lookup
                          )) as Effect.Effect<KubernetesClusterConfig, unknown>
                )
                if (outcome._tag === 'Success') return outcome.success
                const reason = messageOf(outcome.failure)
                const dependency =
                    /No Kubernetes (?:cluster configuration|credentials)|service-account|has no token|does not exist|No Kubernetes cluster/i.test(
                        reason
                    )
                        ? 'kubernetes-cluster-credentials'
                        : 'kubernetes-cluster'
                return yield* Effect.fail(
                    dependencyRefusal({
                        dependency,
                        manualPath: KUBERNETES_MANUAL_PATH,
                        reason,
                        provider: 'kubernetes',
                    })
                )
            })
        }

        private resolveRunnerEnv(): Effect.Effect<
            NomadEnvReader,
            RuntimeAppG03ServiceError
        > {
            return Effect.gen({ self: this }, function* () {
                if (this.options.runnerEnv !== undefined) {
                    return this.options.runnerEnv
                }
                const envOption = yield* Effect.serviceOption(RunnerEnvPort)
                if (Option.isNone(envOption)) {
                    return yield* Effect.fail(
                        dependencyRefusal({
                            dependency: 'nomad-config',
                            manualPath: NOMAD_MANUAL_PATH,
                            reason: 'Nomad environment is unavailable; set NOMAD_ADDR/NOMAD_TOKEN in the runtime environment',
                            provider: 'nomad',
                        })
                    )
                }
                return envOption.value as unknown as NomadEnvReader
            })
        }

        private dispatchKubernetes(
            input: RuntimeAppScheduleDispatchInput
        ): Effect.Effect<
            RuntimeAppScheduleDispatchResult,
            RuntimeAppG03ServiceError
        > {
            return Effect.gen({ self: this }, function* () {
                const clusterId = (
                    input.schedule.externalClusterId ?? ''
                ).trim()
                const config = yield* this.resolveKubernetes(clusterId)

                let namespace: string
                try {
                    const allowed = (config.namespace ?? '').trim()
                    const requested = (
                        input.schedule.externalNamespace ?? ''
                    ).trim()
                    namespace = boundKubernetesNamespace(
                        allowed,
                        requested === '' ? allowed : requested
                    )
                    assertKubernetesScheduleNamespace(namespace)
                } catch (error) {
                    return yield* Effect.fail(
                        mapScheduleExecutorError(error, 'kubernetes')
                    )
                }

                const name = kubernetesScheduleJobName({
                    scheduleId: input.schedule.id,
                    scheduledFor: input.scheduledFor,
                    runId: input.runId,
                })
                let manifest: Record<string, unknown>
                try {
                    manifest = buildKubernetesScheduleJobManifest({
                        schedule: input.schedule,
                        runId: input.runId,
                        scheduledFor: input.scheduledFor,
                        claims: input.claims,
                        image: input.image,
                        imageDigest: input.imageDigest,
                        command: input.command,
                        timeoutMs: input.timeoutMs,
                        ttlSeconds: input.ttlSeconds,
                        namespace,
                        name,
                    })
                } catch (error) {
                    return yield* Effect.fail(
                        mapScheduleExecutorError(error, 'kubernetes')
                    )
                }
                const specHash = specHashOf(manifest)
                const api =
                    this.options.kubernetesApi ??
                    new KubernetesScheduleApi({
                        fetchImpl: this.options.fetch as
                            KubernetesScheduleFetch | undefined,
                    })
                const created = yield* api
                    .createJob(config, namespace, manifest)
                    .pipe(
                        Effect.mapError((error) =>
                            mapScheduleExecutorError(error, 'kubernetes')
                        )
                    )
                if (
                    !created.created &&
                    !kubernetesExistingJobOwnedBy(
                        created.body,
                        input.schedule.id
                    )
                ) {
                    return yield* Effect.fail(
                        mapScheduleExecutorError(
                            new ScheduleExecutorRefused({
                                code: 'ownership_conflict',
                                reason: `Kubernetes Job '${name}' already exists with foreign ownership labels`,
                                dependency: null,
                                manualPath: KUBERNETES_MANUAL_PATH,
                            }),
                            'kubernetes'
                        )
                    )
                }
                return {
                    provider: 'kubernetes',
                    clusterId,
                    namespace,
                    externalName: externalNameFromKubernetesBody(
                        created.body,
                        name
                    ),
                    externalUid: externalUidFromKubernetesBody(created.body),
                    externalStatus: parseKubernetesScheduleJobStatus(
                        created.body
                    ),
                    specHash,
                }
            }) as Effect.Effect<
                RuntimeAppScheduleDispatchResult,
                RuntimeAppG03ServiceError,
                never
            >
        }

        private dispatchNomad(
            input: RuntimeAppScheduleDispatchInput
        ): Effect.Effect<
            RuntimeAppScheduleDispatchResult,
            RuntimeAppG03ServiceError
        > {
            return Effect.gen({ self: this }, function* () {
                const nomadClusterId = (
                    input.schedule.externalClusterId ?? ''
                ).trim()
                if (nomadClusterId !== '') {
                    return yield* Effect.fail(
                        dependencyRefusal({
                            dependency: 'nomad-cluster-registry',
                            manualPath: NOMAD_MANUAL_PATH,
                            reason: `Nomad has no cluster registry: clusterId '${nomadClusterId}' cannot be resolved; configure the single Nomad environment (NOMAD_ADDR) or remove clusterId`,
                            provider: 'nomad',
                        })
                    )
                }
                const envReader = yield* this.resolveRunnerEnv()
                const resolvedOutcome = yield* Effect.result(
                    resolveNomadClusterConfig({ env: envReader })
                )
                if (resolvedOutcome._tag === 'Failure') {
                    const reason = messageOf(resolvedOutcome.failure)
                    return yield* Effect.fail(
                        dependencyRefusal({
                            dependency: /NOMAD_ADDR/.test(reason)
                                ? 'NOMAD_ADDR'
                                : 'nomad-config',
                            manualPath: NOMAD_MANUAL_PATH,
                            reason,
                            provider: 'nomad',
                        })
                    )
                }
                const config = resolvedOutcome.success
                if (config.token === null || config.token.trim() === '') {
                    return yield* Effect.fail(
                        dependencyRefusal({
                            dependency: 'NOMAD_TOKEN',
                            manualPath: NOMAD_MANUAL_PATH,
                            reason: 'No Nomad token is configured; set NOMAD_TOKEN (or disable ACLs explicitly and use the manual path)',
                            provider: 'nomad',
                        })
                    )
                }

                let namespace: string
                let datacenter: string
                try {
                    namespace = boundNomadNamespace(
                        config.namespace,
                        (input.schedule.externalNamespace ?? '').trim()
                    )
                    assertNomadScheduleName(namespace, 'namespace')
                    datacenter =
                        (input.schedule.externalDatacenter ?? '').trim() ||
                        config.datacenter?.trim() ||
                        'dc1'
                    assertNomadScheduleName(datacenter, 'datacenter')
                } catch (error) {
                    return yield* Effect.fail(
                        mapScheduleExecutorError(error, 'nomad')
                    )
                }
                const name = nomadScheduleJobName({
                    scheduleId: input.schedule.id,
                    scheduledFor: input.scheduledFor,
                    runId: input.runId,
                })
                let manifest: Record<string, unknown>
                try {
                    manifest = buildNomadScheduleJobManifest({
                        schedule: input.schedule,
                        runId: input.runId,
                        scheduledFor: input.scheduledFor,
                        claims: input.claims,
                        image: input.image,
                        imageDigest: input.imageDigest,
                        command: input.command,
                        namespace,
                        datacenter,
                        name,
                    })
                } catch (error) {
                    return yield* Effect.fail(
                        mapScheduleExecutorError(error, 'nomad')
                    )
                }
                const specHash = specHashOf(manifest)
                const nomadConfig: NomadExecutorConfig = {
                    ...config,
                    token: config.token,
                    namespace,
                }
                const api =
                    this.options.nomadApi ??
                    new NomadScheduleApi({
                        fetchImpl: this.options.fetch as
                            NomadScheduleFetch | undefined,
                    })
                const existing = yield* api
                    .getJob(nomadConfig, name)
                    .pipe(
                        Effect.mapError((error) =>
                            mapScheduleExecutorError(error, 'nomad')
                        )
                    )
                if (existing !== null) {
                    if (!nomadExistingJobOwnedBy(existing, input.schedule.id)) {
                        return yield* Effect.fail(
                            mapScheduleExecutorError(
                                new ScheduleExecutorRefused({
                                    code: 'ownership_conflict',
                                    reason: `Nomad job '${name}' already exists with foreign ownership labels`,
                                    dependency: null,
                                    manualPath: NOMAD_MANUAL_PATH,
                                }),
                                'nomad'
                            )
                        )
                    }
                    return {
                        provider: 'nomad',
                        clusterId: '',
                        namespace,
                        datacenter,
                        externalName: externalNameFromNomadJob(existing, name),
                        externalUid: null,
                        externalStatus: parseNomadScheduleJobStatus(existing),
                        specHash,
                    }
                }
                yield* api
                    .submitJob(nomadConfig, manifest)
                    .pipe(
                        Effect.mapError((error) =>
                            mapScheduleExecutorError(error, 'nomad')
                        )
                    )
                return {
                    provider: 'nomad',
                    clusterId: '',
                    namespace,
                    datacenter,
                    externalName: name,
                    externalUid: null,
                    externalStatus: 'provisioned',
                    specHash,
                }
            }) as Effect.Effect<
                RuntimeAppScheduleDispatchResult,
                RuntimeAppG03ServiceError,
                never
            >
        }

        private reconcileKubernetes(
            input: RuntimeAppScheduleReconcileInput
        ): Effect.Effect<
            RuntimeAppScheduleReconcileResult,
            RuntimeAppG03ServiceError
        > {
            return Effect.gen({ self: this }, function* () {
                const name =
                    (input.run.externalName ?? '').trim() ||
                    (input.schedule.externalJobName ?? '').trim()
                if (name === '') {
                    return reconcileKubernetesScheduleJob(null)
                }
                const clusterId =
                    (input.run.externalClusterId ?? '').trim() ||
                    (input.schedule.externalClusterId ?? '').trim()
                const config = yield* this.resolveKubernetes(clusterId)
                let namespace: string
                try {
                    const allowed = (config.namespace ?? '').trim()
                    const requested =
                        (input.run.externalNamespace ?? '').trim() ||
                        (input.schedule.externalNamespace ?? '').trim()
                    namespace = boundKubernetesNamespace(
                        allowed,
                        requested === '' ? allowed : requested
                    )
                    assertKubernetesScheduleNamespace(namespace)
                } catch (error) {
                    return yield* Effect.fail(
                        mapScheduleExecutorError(error, 'kubernetes')
                    )
                }
                const api =
                    this.options.kubernetesApi ??
                    new KubernetesScheduleApi({
                        fetchImpl: this.options.fetch as
                            KubernetesScheduleFetch | undefined,
                    })
                const body = yield* api
                    .getJob(config, namespace, name)
                    .pipe(
                        Effect.mapError((error) =>
                            mapScheduleExecutorError(error, 'kubernetes')
                        )
                    )
                return reconcileKubernetesScheduleJob(body)
            }) as Effect.Effect<
                RuntimeAppScheduleReconcileResult,
                RuntimeAppG03ServiceError,
                never
            >
        }

        private reconcileNomad(
            input: RuntimeAppScheduleReconcileInput
        ): Effect.Effect<
            RuntimeAppScheduleReconcileResult,
            RuntimeAppG03ServiceError
        > {
            return Effect.gen({ self: this }, function* () {
                const name =
                    (input.run.externalName ?? '').trim() ||
                    (input.schedule.externalJobName ?? '').trim()
                if (name === '') {
                    return reconcileNomadScheduleJob(null)
                }
                const nomadClusterId =
                    (input.run.externalClusterId ?? '').trim() ||
                    (input.schedule.externalClusterId ?? '').trim()
                if (nomadClusterId !== '') {
                    return yield* Effect.fail(
                        dependencyRefusal({
                            dependency: 'nomad-cluster-registry',
                            manualPath: NOMAD_MANUAL_PATH,
                            reason: `Nomad has no cluster registry: clusterId '${nomadClusterId}' cannot be resolved; configure the single Nomad environment (NOMAD_ADDR) or remove clusterId`,
                            provider: 'nomad',
                        })
                    )
                }
                const envReader = yield* this.resolveRunnerEnv()
                const resolvedOutcome = yield* Effect.result(
                    resolveNomadClusterConfig({ env: envReader })
                )
                if (resolvedOutcome._tag === 'Failure') {
                    const reason = messageOf(resolvedOutcome.failure)
                    return yield* Effect.fail(
                        dependencyRefusal({
                            dependency: /NOMAD_ADDR/.test(reason)
                                ? 'NOMAD_ADDR'
                                : 'nomad-config',
                            manualPath: NOMAD_MANUAL_PATH,
                            reason,
                            provider: 'nomad',
                        })
                    )
                }
                const config = resolvedOutcome.success
                if (config.token === null || config.token.trim() === '') {
                    return yield* Effect.fail(
                        dependencyRefusal({
                            dependency: 'NOMAD_TOKEN',
                            manualPath: NOMAD_MANUAL_PATH,
                            reason: 'No Nomad token is configured; set NOMAD_TOKEN (or disable ACLs explicitly and use the manual path)',
                            provider: 'nomad',
                        })
                    )
                }
                let namespace: string
                try {
                    const requested =
                        (input.run.externalNamespace ?? '').trim() ||
                        (input.schedule.externalNamespace ?? '').trim()
                    namespace = boundNomadNamespace(config.namespace, requested)
                    assertNomadScheduleName(namespace, 'namespace')
                } catch (error) {
                    return yield* Effect.fail(
                        mapScheduleExecutorError(error, 'nomad')
                    )
                }
                const nomadConfig: NomadExecutorConfig = {
                    ...config,
                    token: config.token,
                    namespace,
                }
                const api =
                    this.options.nomadApi ??
                    new NomadScheduleApi({
                        fetchImpl: this.options.fetch as
                            NomadScheduleFetch | undefined,
                    })
                const job = yield* api
                    .getJob(nomadConfig, name)
                    .pipe(
                        Effect.mapError((error) =>
                            mapScheduleExecutorError(error, 'nomad')
                        )
                    )
                let allocations: Record<string, unknown>[] = []
                if (job !== null && job.Status === 'dead') {
                    allocations = yield* api
                        .listAllocations(nomadConfig, name)
                        .pipe(
                            Effect.mapError((error) =>
                                mapScheduleExecutorError(error, 'nomad')
                            )
                        )
                }
                return reconcileNomadScheduleJob(job, allocations)
            }) as Effect.Effect<
                RuntimeAppScheduleReconcileResult,
                RuntimeAppG03ServiceError,
                never
            >
        }

        reconcileRun(
            input: RuntimeAppScheduleReconcileInput
        ): Effect.Effect<
            RuntimeAppScheduleReconcileResult,
            RuntimeAppG03ServiceError
        > {
            const provider =
                input.run.externalProvider ?? input.schedule.placement
            if (provider === 'kubernetes') {
                return this.reconcileKubernetes(input)
            }
            if (provider === 'nomad') {
                return this.reconcileNomad(input)
            }
            return Effect.fail(
                new RuntimeAppG03PreconditionError(
                    'placement_unsupported',
                    `Schedule placement '${provider}' has no external executor`,
                    { placement: provider }
                )
            )
        }

        dispatch(
            input: RuntimeAppScheduleDispatchInput
        ): Effect.Effect<
            RuntimeAppScheduleDispatchResult,
            RuntimeAppG03ServiceError
        > {
            const provider = input.schedule.placement
            if (provider === 'kubernetes') {
                return this.dispatchKubernetes(input)
            }
            if (provider === 'nomad') {
                return this.dispatchNomad(input)
            }
            return Effect.fail(
                new RuntimeAppG03PreconditionError(
                    'placement_unsupported',
                    `Schedule placement '${provider}' has no external executor`,
                    { placement: provider }
                )
            )
        }
    }
}
