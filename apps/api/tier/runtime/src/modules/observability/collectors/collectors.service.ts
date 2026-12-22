import { hostname } from 'node:os'

import { Context, Effect } from 'effect'

import type { NewRuntimeLogRow } from '@deployer/schema/global/runtime/logs'
import type { NewServiceMetricSampleRow } from '@deployer/schema/global/runtime/metric-sample'

import type { KubernetesClusterConfig } from '../../runners/kubernetes/kubernetes-cluster-config'
import {
    KubernetesClusterRegistry,
    type KubernetesClusterRegistryRequirements,
} from '../../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import type { NomadClusterConfig } from '../../runners/nomad/nomad-cluster-config'

import {
    COLLECTOR_DEPENDENCY_MISSING,
    COLLECTOR_LEASE_CONFLICT,
    COLLECTOR_MANUAL_PATHS,
    CollectorDependencyMissingError,
    CollectorUpstreamError,
    collectorDefinition,
    collectorLogFingerprint,
    collectorSeriesKey,
    isStaleReading,
    kubernetesPodOf,
    parseCollectorLogLines,
    parseKubernetesPodMetricsItems,
    parseNomadAllocationStats,
    resolveCollectorTenant,
    resolveRuntimeCollectorsConfig,
    tenantLabelsOf,
    type CollectorTenantLabels,
    type ResolvedCollectorTenant,
    type RuntimeCollectorDefinition,
    type RuntimeCollectorId,
} from './collectors.rules'
import {
    KubernetesCollectorAdapter,
    NomadCollectorAdapter,
    type KubernetesCollectorAdapterShape,
    type NomadCollectorAdapterShape,
} from './collectors.adapters'
import {
    CollectorRepository,
    type CollectorRepositoryShape,
    type CollectorStateRecord,
} from './collectors.repository'

export type CollectorAvailability = {
    readonly availability:
        'available' | 'unavailable' | 'refused' | 'not_checked'
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly refusalReason?: string | null
    readonly message?: string | null
}

export type CollectorCounts = {
    readonly samples: number
    readonly logs: number
    readonly skipped: number
    readonly failed: number
}

export type CollectorTickOutcome = {
    readonly collectorId: RuntimeCollectorId
    readonly provider: 'kubernetes' | 'nomad'
    readonly kind: 'logs' | 'metrics'
    readonly status: 'succeeded' | 'partial' | 'failed' | 'skipped' | 'refused'
    readonly skipped: boolean
    readonly reason: string | null
    readonly counts: CollectorCounts
    readonly error: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly upstreamFailed: boolean
    readonly leaseConflict: boolean
    readonly runId: string | null
    readonly startedAt: string
    readonly finishedAt: string
}

export type RuntimeCollectorsServiceOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly workerId?: string
}

export type RuntimeCollectorsServiceRequirements =
    | CollectorRepository
    | KubernetesCollectorAdapter
    | NomadCollectorAdapter
    | KubernetesClusterRegistry
    | KubernetesClusterRegistryRequirements

export type RuntimeCollectorsServiceShape = {
    readonly availability: (
        collectorId: RuntimeCollectorId
    ) => Effect.Effect<
        CollectorAvailability,
        never,
        | KubernetesCollectorAdapter
        | NomadCollectorAdapter
        | KubernetesClusterRegistry
        | KubernetesClusterRegistryRequirements
    >
    readonly tick: (
        collectorId: RuntimeCollectorId,
        input?: { readonly at?: Date; readonly leaseOwner?: string }
    ) => Effect.Effect<
        CollectorTickOutcome,
        unknown,
        RuntimeCollectorsServiceRequirements
    >
}

const zeroCounts = (): CollectorCounts => ({
    samples: 0,
    logs: 0,
    skipped: 0,
    failed: 0,
})

type ProviderResult = {
    readonly counts: CollectorCounts
    readonly cursor?: Record<string, unknown>
    readonly partial?: boolean
    readonly error?: string
}

type ProviderInput = {
    readonly definition: RuntimeCollectorDefinition
    readonly at: Date
    readonly state: CollectorStateRecord
    readonly repo: CollectorRepositoryShape
    readonly staleSeconds: number
    readonly futureSkewSeconds: number
    readonly maxLogLines: number
    readonly maxLogLineChars: number
    readonly maxResponseBytes: number
    readonly metricRetentionHours: number
}

function errorMessage(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

function manualPathFor(
    dependency: string,
    definition: RuntimeCollectorDefinition
): string {
    return COLLECTOR_MANUAL_PATHS[dependency] ?? definition.manualPath
}

function cursorRecord(state: CollectorStateRecord): Record<string, unknown> {
    return state.cursor ?? {}
}

function stringAt(record: Record<string, unknown>, key: string): string | null {
    const value = record[key]
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

function offsetAt(cursor: Record<string, unknown>, key: string): number {
    const offsets =
        typeof cursor.offsets === 'object' &&
        cursor.offsets !== null &&
        !Array.isArray(cursor.offsets)
            ? (cursor.offsets as Record<string, unknown>)
            : {}
    const raw = Number(offsets[key])
    return Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : 0
}

function storedMetricLabels(input: {
    readonly provider: 'kubernetes' | 'nomad'
    readonly extra: Readonly<Record<string, string | undefined>>
    readonly tenant: ResolvedCollectorTenant
    readonly labels: CollectorTenantLabels
}): Record<string, string> {
    const out: Record<string, string> = {
        provider: input.provider,
        service_id: input.tenant.serviceId,
        project_id: input.tenant.projectId,
    }
    if (input.tenant.deploymentId !== null) {
        out.deployment_id = input.tenant.deploymentId
    }
    if (input.tenant.environment !== null) {
        out.environment = input.tenant.environment
    }
    if (input.labels.runtimeRunner !== undefined) {
        out.runner = input.labels.runtimeRunner
    }
    for (const [key, value] of Object.entries(input.extra)) {
        if (typeof value === 'string' && value !== '') out[key] = value
    }
    return out
}

function metricRow(input: {
    readonly tenant: ResolvedCollectorTenant
    readonly metric: string
    readonly value: number
    readonly labels: Record<string, string>
    readonly observedAt: Date
    readonly expiresAt: Date
}): NewServiceMetricSampleRow {
    return {
        organizationId: input.tenant.organizationId,
        projectId: input.tenant.projectId,
        serviceId: input.tenant.serviceId,
        environment: input.tenant.environment,
        seriesKey: collectorSeriesKey({
            source: 'service',
            serviceId: input.tenant.serviceId,
            metric: input.metric,
            labels: input.labels,
        }),
        source: 'service',
        metric: input.metric,
        kind: 'gauge',
        value: input.value,
        labels: input.labels,
        observedAt: input.observedAt,
        expiresAt: input.expiresAt,
    }
}

function resolveKubernetesConfig(
    definition: RuntimeCollectorDefinition,
    adapter: KubernetesCollectorAdapterShape
): Effect.Effect<
    KubernetesClusterConfig,
    CollectorDependencyMissingError,
    KubernetesClusterRegistry | KubernetesClusterRegistryRequirements
> {
    return adapter
        .resolveCluster()
        .pipe(
            Effect.flatMap((resolution) =>
                resolution.ok
                    ? Effect.succeed(resolution.config)
                    : Effect.fail(
                          new CollectorDependencyMissingError(
                              definition.id,
                              resolution.dependency,
                              resolution.message,
                              resolution.manualPath
                          )
                      )
            )
        )
}

function resolveNomadConfig(
    definition: RuntimeCollectorDefinition,
    adapter: NomadCollectorAdapterShape
): Effect.Effect<NomadClusterConfig, CollectorDependencyMissingError> {
    return adapter
        .resolveNomad()
        .pipe(
            Effect.flatMap((resolution) =>
                resolution.ok
                    ? Effect.succeed(resolution.config)
                    : Effect.fail(
                          new CollectorDependencyMissingError(
                              definition.id,
                              resolution.dependency,
                              resolution.message,
                              resolution.manualPath
                          )
                      )
            )
        )
}

function tenantForLabels(input: {
    readonly labels: Readonly<Record<string, string>>
    readonly repo: CollectorRepositoryShape
}): Effect.Effect<
    | {
          readonly kind: 'none'
      }
    | { readonly kind: 'skipped' }
    | {
          readonly kind: 'ok'
          readonly tenant: ResolvedCollectorTenant
          readonly tenantLabels: CollectorTenantLabels
      },
    Error
> {
    const tenantLabels = tenantLabelsOf(input.labels)
    if (tenantLabels === null) {
        return Effect.succeed({ kind: 'none' as const })
    }
    return Effect.tryPromise(() =>
        input.repo.resolveServiceTenant(tenantLabels.serviceId)
    ).pipe(
        Effect.map((service) => {
            const resolved = resolveCollectorTenant(tenantLabels, service)
            if (!resolved.ok) return { kind: 'skipped' as const }
            return {
                kind: 'ok' as const,
                tenant: resolved.tenant,
                tenantLabels,
            }
        })
    )
}

function runKubernetesLogs(
    input: ProviderInput,
    adapter: KubernetesCollectorAdapterShape
): Effect.Effect<
    ProviderResult,
    CollectorDependencyMissingError | CollectorUpstreamError | Error,
    KubernetesClusterRegistry | KubernetesClusterRegistryRequirements
> {
    return Effect.gen(function* () {
        const config = yield* resolveKubernetesConfig(input.definition, adapter)
        const namespace = config.namespace.trim()
        if (namespace === '') {
            return yield* Effect.fail(
                new CollectorDependencyMissingError(
                    input.definition.id,
                    'kubernetes-namespace',
                    'Kubernetes collector needs a non-empty namespace'
                )
            )
        }
        let skipped = 0
        let failed = 0
        let anySuccess = false
        let lastError: string | undefined
        const podsRaw = yield* adapter
            .listPods(config, namespace, 'deployer.service_id')
            .pipe(
                Effect.mapError(
                    (error) =>
                        new CollectorUpstreamError(
                            input.definition.id,
                            errorMessage(error),
                            'kubernetes-api'
                        )
                )
            )
        const cursor = cursorRecord(input.state)
        const sinceTime = stringAt(cursor, 'sinceTime')
        const rows: NewRuntimeLogRow[] = []
        const maxRows = input.maxLogLines * 10
        for (const raw of podsRaw) {
            const pod = kubernetesPodOf(raw, namespace)
            if (pod === null) {
                skipped += 1
                continue
            }
            const tenant = yield* tenantForLabels({
                labels: pod.labels,
                repo: input.repo,
            })
            if (tenant.kind === 'none') continue
            if (tenant.kind === 'skipped') {
                skipped += 1
                continue
            }
            if (pod.containers.length === 0) {
                skipped += 1
                continue
            }
            for (const container of pod.containers) {
                const logs = yield* adapter
                    .getPodLogs(config, namespace, pod.name, {
                        container,
                        ...(sinceTime === null
                            ? { sinceSeconds: input.staleSeconds }
                            : { sinceTime }),
                        tailLines: input.maxLogLines,
                        timestamps: true,
                    })
                    .pipe(Effect.result)
                if (logs._tag === 'Failure') {
                    failed += 1
                    lastError = errorMessage(logs.failure)
                    continue
                }
                anySuccess = true
                const parsed = parseCollectorLogLines({
                    text: logs.success,
                    fallbackAt: input.at,
                    defaultStream: 'stdout',
                    maxLines: input.maxLogLines,
                    maxLineChars: input.maxLogLineChars,
                })
                skipped += parsed.skipped
                for (const line of parsed.lines) {
                    if (
                        isStaleReading(
                            line.occurredAt,
                            input.at,
                            input.staleSeconds,
                            input.futureSkewSeconds
                        )
                    ) {
                        skipped += 1
                        continue
                    }
                    if (rows.length >= maxRows) {
                        skipped += 1
                        continue
                    }
                    const containerId = `${namespace}/${pod.name}/${container}`
                    const containerName = `${pod.name}/${container}`
                    rows.push({
                        fingerprint: collectorLogFingerprint({
                            provider: 'kubernetes',
                            namespace,
                            pod: pod.name,
                            container,
                            stream: line.stream,
                            occurredAt: line.occurredAt,
                            rawLine: line.rawLine,
                        }),
                        containerId,
                        containerName,
                        nodeId: pod.nodeName,
                        serviceId: tenant.tenant.serviceId,
                        projectId: tenant.tenant.projectId,
                        deploymentId: tenant.tenant.deploymentId,
                        environment: tenant.tenant.environment,
                        organizationId: tenant.tenant.organizationId,
                        source: 'kubernetes',
                        stream: line.stream,
                        level: line.level,
                        message: line.message,
                        fields: line.fields,
                        occurredAt: line.occurredAt,
                        receivedAt: input.at,
                    })
                }
            }
        }
        const inserted = yield* Effect.tryPromise(() =>
            input.repo.insertLogs(rows)
        )
        const duplicates = Math.max(0, rows.length - inserted)
        return {
            counts: {
                samples: 0,
                logs: inserted,
                skipped: skipped + duplicates,
                failed,
            },
            cursor: { sinceTime: input.at.toISOString() },
            partial: failed > 0 && anySuccess,
            ...(lastError === undefined ? {} : { error: lastError }),
        }
    })
}

function runKubernetesMetrics(
    input: ProviderInput,
    adapter: KubernetesCollectorAdapterShape
): Effect.Effect<
    ProviderResult,
    CollectorDependencyMissingError | CollectorUpstreamError | Error,
    KubernetesClusterRegistry | KubernetesClusterRegistryRequirements
> {
    return Effect.gen(function* () {
        const config = yield* resolveKubernetesConfig(input.definition, adapter)
        const namespace = config.namespace.trim()
        if (namespace === '') {
            return yield* Effect.fail(
                new CollectorDependencyMissingError(
                    input.definition.id,
                    'kubernetes-namespace',
                    'Kubernetes collector needs a non-empty namespace'
                )
            )
        }
        let skipped = 0
        const podsRaw = yield* adapter
            .listPods(config, namespace, 'deployer.service_id')
            .pipe(
                Effect.mapError(
                    (error) =>
                        new CollectorUpstreamError(
                            input.definition.id,
                            errorMessage(error),
                            'kubernetes-api'
                        )
                )
            )
        const podsByName = new Map<string, ReturnType<typeof kubernetesPodOf>>()
        for (const raw of podsRaw) {
            const pod = kubernetesPodOf(raw, namespace)
            if (pod !== null) podsByName.set(pod.name, pod)
        }
        const items = yield* adapter
            .listPodMetrics(config, namespace, {
                labelSelector: 'deployer.service_id',
                maxBytes: input.maxResponseBytes,
            })
            .pipe(
                Effect.mapError(
                    (error) =>
                        new CollectorUpstreamError(
                            input.definition.id,
                            errorMessage(error),
                            'kubernetes-metrics-api'
                        )
                )
            )
        const parsed = parseKubernetesPodMetricsItems(items, {
            namespace,
            fallbackAt: input.at,
        })
        skipped += parsed.malformed
        const rows: NewServiceMetricSampleRow[] = []
        const expiresAt = new Date(
            input.at.getTime() + input.metricRetentionHours * 3_600_000
        )
        for (const measurement of parsed.measurements) {
            const pod = podsByName.get(measurement.pod)
            const labels =
                pod?.labels !== undefined && Object.keys(pod.labels).length > 0
                    ? pod.labels
                    : measurement.labels
            const tenant = yield* tenantForLabels({
                labels,
                repo: input.repo,
            })
            if (tenant.kind === 'none') continue
            if (tenant.kind === 'skipped') {
                skipped += 1
                continue
            }
            if (
                isStaleReading(
                    measurement.observedAt,
                    input.at,
                    input.staleSeconds,
                    input.futureSkewSeconds
                )
            ) {
                skipped += 1
                continue
            }
            const storedLabels = storedMetricLabels({
                provider: 'kubernetes',
                extra: {
                    namespace: measurement.namespace,
                    pod: measurement.pod,
                    container: measurement.container,
                    node: pod?.nodeName ?? undefined,
                },
                tenant: tenant.tenant,
                labels: tenant.tenantLabels,
            })
            if (measurement.cpuMillicores !== undefined) {
                rows.push(
                    metricRow({
                        tenant: tenant.tenant,
                        metric: 'kubernetes.pod.cpu.millicores',
                        value: measurement.cpuMillicores,
                        labels: storedLabels,
                        observedAt: measurement.observedAt,
                        expiresAt,
                    })
                )
            }
            if (measurement.memoryBytes !== undefined) {
                rows.push(
                    metricRow({
                        tenant: tenant.tenant,
                        metric: 'kubernetes.pod.memory.bytes',
                        value: measurement.memoryBytes,
                        labels: storedLabels,
                        observedAt: measurement.observedAt,
                        expiresAt,
                    })
                )
            }
        }
        const inserted = yield* Effect.tryPromise(() =>
            input.repo.insertMetricSamples(rows)
        )
        const duplicates = Math.max(0, rows.length - inserted)
        return {
            counts: {
                samples: inserted,
                logs: 0,
                skipped: skipped + duplicates,
                failed: 0,
            },
            cursor: { lastObservedAt: input.at.toISOString() },
        }
    })
}

function runNomadLogs(
    input: ProviderInput,
    adapter: NomadCollectorAdapterShape
): Effect.Effect<
    ProviderResult,
    CollectorDependencyMissingError | CollectorUpstreamError | Error
> {
    return Effect.gen(function* () {
        const config = yield* resolveNomadConfig(input.definition, adapter)
        const jobs = yield* adapter
            .listJobs(config)
            .pipe(
                Effect.mapError(
                    (error) =>
                        new CollectorUpstreamError(
                            input.definition.id,
                            errorMessage(error),
                            'nomad-api'
                        )
                )
            )
        const cursor = cursorRecord(input.state)
        const existingOffsets =
            typeof cursor.offsets === 'object' &&
            cursor.offsets !== null &&
            !Array.isArray(cursor.offsets)
                ? { ...(cursor.offsets as Record<string, unknown>) }
                : {}
        const offsets: Record<string, unknown> = { ...existingOffsets }
        const rows: NewRuntimeLogRow[] = []
        let skipped = 0
        let failed = 0
        let anySuccess = false
        let lastError: string | undefined
        const maxRows = input.maxLogLines * 10
        for (const job of jobs) {
            const tenant = yield* tenantForLabels({
                labels: job.meta,
                repo: input.repo,
            })
            if (tenant.kind === 'none') continue
            if (tenant.kind === 'skipped') {
                skipped += 1
                continue
            }
            const allocations = yield* adapter
                .listJobAllocations(config, job.id)
                .pipe(Effect.result)
            if (allocations._tag === 'Failure') {
                failed += 1
                lastError = errorMessage(allocations.failure)
                continue
            }
            for (const allocation of allocations.success) {
                if (
                    allocation.clientStatus !== null &&
                    allocation.clientStatus !== 'running'
                ) {
                    continue
                }
                const tasks: Array<string | null> =
                    allocation.taskStates.length > 0
                        ? allocation.taskStates
                        : [null]
                for (const task of tasks) {
                    for (const stream of ['stdout', 'stderr'] as const) {
                        const key = `${job.id}:${allocation.id}:${task ?? ''}:${stream}`
                        const offset = offsetAt(cursor, key)
                        const logs = yield* adapter
                            .getAllocationLogs(config, allocation.id, {
                                ...(task === null ? {} : { task }),
                                logType: stream,
                                offset,
                                plain: true,
                                maxBytes: input.maxResponseBytes,
                            })
                            .pipe(Effect.result)
                        if (logs._tag === 'Failure') {
                            failed += 1
                            lastError = errorMessage(logs.failure)
                            continue
                        }
                        anySuccess = true
                        offsets[key] =
                            offset + Buffer.byteLength(logs.success, 'utf8')
                        const parsed = parseCollectorLogLines({
                            text: logs.success,
                            fallbackAt: input.at,
                            defaultStream: stream,
                            maxLines: input.maxLogLines,
                            maxLineChars: input.maxLogLineChars,
                        })
                        skipped += parsed.skipped
                        for (const line of parsed.lines) {
                            if (
                                isStaleReading(
                                    line.occurredAt,
                                    input.at,
                                    input.staleSeconds,
                                    input.futureSkewSeconds
                                )
                            ) {
                                skipped += 1
                                continue
                            }
                            if (rows.length >= maxRows) {
                                skipped += 1
                                continue
                            }
                            const suffix = task ?? 'alloc'
                            rows.push({
                                fingerprint: collectorLogFingerprint({
                                    provider: 'nomad',
                                    allocationId: allocation.id,
                                    task: suffix,
                                    stream,
                                    occurredAt: line.occurredAt,
                                    rawLine: line.rawLine,
                                }),
                                containerId: `${allocation.id}/${suffix}`,
                                containerName: `${job.name}/${suffix}`,
                                nodeId: allocation.nodeId,
                                serviceId: tenant.tenant.serviceId,
                                projectId: tenant.tenant.projectId,
                                deploymentId: tenant.tenant.deploymentId,
                                environment: tenant.tenant.environment,
                                organizationId: tenant.tenant.organizationId,
                                source: 'nomad',
                                stream: line.stream,
                                level: line.level,
                                message: line.message,
                                fields: line.fields,
                                occurredAt: line.occurredAt,
                                receivedAt: input.at,
                            })
                        }
                    }
                }
            }
        }
        const inserted = yield* Effect.tryPromise(() =>
            input.repo.insertLogs(rows)
        )
        const duplicates = Math.max(0, rows.length - inserted)
        return {
            counts: {
                samples: 0,
                logs: inserted,
                skipped: skipped + duplicates,
                failed,
            },
            cursor: { offsets },
            partial: failed > 0 && anySuccess,
            ...(lastError === undefined ? {} : { error: lastError }),
        }
    })
}

function runNomadMetrics(
    input: ProviderInput,
    adapter: NomadCollectorAdapterShape
): Effect.Effect<
    ProviderResult,
    CollectorDependencyMissingError | CollectorUpstreamError | Error
> {
    return Effect.gen(function* () {
        const config = yield* resolveNomadConfig(input.definition, adapter)
        const jobs = yield* adapter
            .listJobs(config)
            .pipe(
                Effect.mapError(
                    (error) =>
                        new CollectorUpstreamError(
                            input.definition.id,
                            errorMessage(error),
                            'nomad-api'
                        )
                )
            )
        const rows: NewServiceMetricSampleRow[] = []
        const expiresAt = new Date(
            input.at.getTime() + input.metricRetentionHours * 3_600_000
        )
        let skipped = 0
        let failed = 0
        let anySuccess = false
        let lastError: string | undefined
        for (const job of jobs) {
            const tenant = yield* tenantForLabels({
                labels: job.meta,
                repo: input.repo,
            })
            if (tenant.kind === 'none') continue
            if (tenant.kind === 'skipped') {
                skipped += 1
                continue
            }
            const allocations = yield* adapter
                .listJobAllocations(config, job.id)
                .pipe(Effect.result)
            if (allocations._tag === 'Failure') {
                failed += 1
                lastError = errorMessage(allocations.failure)
                continue
            }
            for (const allocation of allocations.success) {
                if (
                    allocation.clientStatus !== null &&
                    allocation.clientStatus !== 'running'
                ) {
                    continue
                }
                const stats = yield* adapter
                    .getAllocationStats(config, allocation.id)
                    .pipe(Effect.result)
                if (stats._tag === 'Failure') {
                    failed += 1
                    lastError = errorMessage(stats.failure)
                    continue
                }
                anySuccess = true
                if (stats.success === null) continue
                const parsed = parseNomadAllocationStats(stats.success, {
                    fallbackAt: input.at,
                })
                skipped += parsed.malformed
                for (const measurement of parsed.measurements) {
                    if (
                        isStaleReading(
                            measurement.observedAt,
                            input.at,
                            input.staleSeconds,
                            input.futureSkewSeconds
                        )
                    ) {
                        skipped += 1
                        continue
                    }
                    const task = measurement.task ?? 'allocation'
                    const labels = storedMetricLabels({
                        provider: 'nomad',
                        extra: {
                            namespace: job.namespace ?? undefined,
                            job_id: job.id,
                            alloc_id: allocation.id,
                            node: allocation.nodeId ?? undefined,
                            task,
                        },
                        tenant: tenant.tenant,
                        labels: tenant.tenantLabels,
                    })
                    if (measurement.cpuMillicores !== undefined) {
                        rows.push(
                            metricRow({
                                tenant: tenant.tenant,
                                metric: 'nomad.alloc.cpu.millicores',
                                value: measurement.cpuMillicores,
                                labels,
                                observedAt: measurement.observedAt,
                                expiresAt,
                            })
                        )
                    }
                    if (measurement.memoryBytes !== undefined) {
                        rows.push(
                            metricRow({
                                tenant: tenant.tenant,
                                metric: 'nomad.alloc.memory.bytes',
                                value: measurement.memoryBytes,
                                labels,
                                observedAt: measurement.observedAt,
                                expiresAt,
                            })
                        )
                    }
                }
            }
        }
        const inserted = yield* Effect.tryPromise(() =>
            input.repo.insertMetricSamples(rows)
        )
        const duplicates = Math.max(0, rows.length - inserted)
        return {
            counts: {
                samples: inserted,
                logs: 0,
                skipped: skipped + duplicates,
                failed,
            },
            cursor: { lastObservedAt: input.at.toISOString() },
            partial: failed > 0 && anySuccess,
            ...(lastError === undefined ? {} : { error: lastError }),
        }
    })
}

function runProvider(input: {
    readonly definition: RuntimeCollectorDefinition
    readonly at: Date
    readonly state: CollectorStateRecord
    readonly repo: CollectorRepositoryShape
    readonly staleSeconds: number
    readonly futureSkewSeconds: number
    readonly maxLogLines: number
    readonly maxLogLineChars: number
    readonly maxResponseBytes: number
    readonly metricRetentionHours: number
    readonly adapter:
        KubernetesCollectorAdapterShape | NomadCollectorAdapterShape
}): Effect.Effect<
    ProviderResult,
    CollectorDependencyMissingError | CollectorUpstreamError | Error,
    KubernetesClusterRegistry | KubernetesClusterRegistryRequirements
> {
    const providerInput: ProviderInput = {
        definition: input.definition,
        at: input.at,
        state: input.state,
        repo: input.repo,
        staleSeconds: input.staleSeconds,
        futureSkewSeconds: input.futureSkewSeconds,
        maxLogLines: input.maxLogLines,
        maxLogLineChars: input.maxLogLineChars,
        maxResponseBytes: input.maxResponseBytes,
        metricRetentionHours: input.metricRetentionHours,
    }
    switch (input.definition.id) {
        case 'kubernetes-logs':
            return runKubernetesLogs(
                providerInput,
                input.adapter as KubernetesCollectorAdapterShape
            )
        case 'kubernetes-metrics':
            return runKubernetesMetrics(
                providerInput,
                input.adapter as KubernetesCollectorAdapterShape
            )
        case 'nomad-logs':
            return runNomadLogs(
                providerInput,
                input.adapter as NomadCollectorAdapterShape
            )
        case 'nomad-metrics':
            return runNomadMetrics(
                providerInput,
                input.adapter as NomadCollectorAdapterShape
            )
    }
}

export class RuntimeCollectorsService extends Context.Service<
    RuntimeCollectorsService,
    RuntimeCollectorsServiceShape
>()('runtime/RuntimeCollectorsService') {
    static readonly live = class RuntimeCollectorsServiceImpl implements RuntimeCollectorsServiceShape {
        private readonly now: () => Date
        private readonly workerId: string
        private readonly staleSeconds: number
        private readonly futureSkewSeconds: number
        private readonly maxLogLines: number
        private readonly maxLogLineChars: number
        private readonly maxResponseBytes: number
        private readonly metricRetentionHours: number
        private readonly leaseMs: number

        constructor(options: RuntimeCollectorsServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
            const resolved = resolveRuntimeCollectorsConfig(
                options.env ?? process.env
            )
            this.staleSeconds = resolved.staleSeconds
            this.futureSkewSeconds = resolved.maxFutureSkewSeconds
            this.maxLogLines = resolved.maxLogLines
            this.maxLogLineChars = resolved.maxLogLineChars
            this.maxResponseBytes = resolved.maxResponseBytes
            this.metricRetentionHours = resolved.metricRetentionHours
            this.leaseMs = resolved.leaseMs
            this.workerId =
                options.workerId ??
                `runtime-collector:${hostname()}:${String(process.pid)}`
        }

        availability(
            collectorId: RuntimeCollectorId
        ): ReturnType<RuntimeCollectorsServiceShape['availability']> {
            const definition = collectorDefinition(collectorId)
            return Effect.gen(function* () {
                if (definition.provider === 'kubernetes') {
                    const adapter = yield* KubernetesCollectorAdapter
                    const resolution = yield* adapter.resolveCluster()
                    if (resolution.ok) {
                        return {
                            availability: 'available' as const,
                            dependency: null,
                            manualPath: null,
                            refusalReason: null,
                            message: null,
                        }
                    }
                    return {
                        availability: 'refused' as const,
                        dependency: resolution.dependency,
                        manualPath: manualPathFor(
                            resolution.dependency,
                            definition
                        ),
                        refusalReason: COLLECTOR_DEPENDENCY_MISSING,
                        message: resolution.message,
                    }
                }
                const adapter = yield* NomadCollectorAdapter
                const resolution = yield* adapter.resolveNomad()
                if (resolution.ok) {
                    return {
                        availability: 'available' as const,
                        dependency: null,
                        manualPath: null,
                        refusalReason: null,
                        message: null,
                    }
                }
                return {
                    availability: 'refused' as const,
                    dependency: resolution.dependency,
                    manualPath: manualPathFor(
                        resolution.dependency,
                        definition
                    ),
                    refusalReason: COLLECTOR_DEPENDENCY_MISSING,
                    message: resolution.message,
                }
            }).pipe(
                Effect.catchCause(() =>
                    Effect.succeed({
                        availability: 'unavailable' as const,
                        dependency: null,
                        manualPath: null,
                        refusalReason: null,
                        message: 'collector configuration probe failed',
                    })
                )
            )
        }

        tick(
            collectorId: RuntimeCollectorId,
            input: { readonly at?: Date; readonly leaseOwner?: string } = {}
        ): ReturnType<RuntimeCollectorsServiceShape['tick']> {
            const self = this
            return Effect.gen(function* () {
                const definition = collectorDefinition(collectorId)
                const repo = yield* CollectorRepository
                const at = input.at ?? self.now()
                const owner =
                    input.leaseOwner ?? `${self.workerId}:${collectorId}`
                const claimed = yield* Effect.tryPromise(() =>
                    repo.claimLease({
                        collectorId,
                        owner,
                        now: at,
                        leaseMs: self.leaseMs,
                    })
                )
                if (!claimed) {
                    return {
                        collectorId,
                        provider: definition.provider,
                        kind: definition.kind,
                        status: 'skipped' as const,
                        skipped: true,
                        reason: COLLECTOR_LEASE_CONFLICT,
                        counts: zeroCounts(),
                        error: null,
                        refusalReason: null,
                        dependency: null,
                        manualPath: null,
                        upstreamFailed: false,
                        leaseConflict: true,
                        runId: null,
                        startedAt: at.toISOString(),
                        finishedAt: at.toISOString(),
                    } satisfies CollectorTickOutcome
                }
                return yield* Effect.gen(function* () {
                    yield* Effect.tryPromise(() =>
                        repo.beginRun({
                            collectorId,
                            owner,
                            startedAt: at,
                        })
                    )
                    const state = yield* Effect.tryPromise(() =>
                        repo.getState(collectorId)
                    )
                    const adapter =
                        definition.provider === 'kubernetes'
                            ? yield* KubernetesCollectorAdapter
                            : yield* NomadCollectorAdapter
                    const providerOutcome = yield* runProvider({
                        definition,
                        at,
                        state,
                        repo,
                        staleSeconds: self.staleSeconds,
                        futureSkewSeconds: self.futureSkewSeconds,
                        maxLogLines: self.maxLogLines,
                        maxLogLineChars: self.maxLogLineChars,
                        maxResponseBytes: self.maxResponseBytes,
                        metricRetentionHours: self.metricRetentionHours,
                        adapter,
                    }).pipe(Effect.result)
                    let status: CollectorTickOutcome['status']
                    let counts = zeroCounts()
                    let error: string | null = null
                    let refusalReason: string | null = null
                    let dependency: string | null = null
                    let manualPath: string | null = null
                    let upstreamFailed = false
                    let cursor: Record<string, unknown> | undefined
                    if (providerOutcome._tag === 'Failure') {
                        const failure = providerOutcome.failure
                        if (
                            failure instanceof CollectorDependencyMissingError
                        ) {
                            status = 'refused'
                            refusalReason = COLLECTOR_DEPENDENCY_MISSING
                            dependency = failure.dependency
                            manualPath =
                                failure.manualPath ??
                                manualPathFor(failure.dependency, definition)
                            error = failure.message.slice(0, 500)
                        } else {
                            status = 'failed'
                            error = errorMessage(failure)
                            upstreamFailed =
                                failure instanceof CollectorUpstreamError
                        }
                    } else {
                        const value = providerOutcome.success
                        counts = value.counts
                        cursor = value.cursor
                        const failedCount = value.counts.failed
                        if (
                            value.partial === true ||
                            (failedCount > 0 &&
                                (value.counts.logs > 0 ||
                                    value.counts.samples > 0))
                        ) {
                            status = 'partial'
                            error =
                                value.error ??
                                `collector_partial_failure: ${String(failedCount)} item(s) failed`
                        } else if (failedCount > 0) {
                            status = 'failed'
                            error =
                                value.error ??
                                `collector_upstream_failed: ${String(failedCount)} item(s) failed`
                            upstreamFailed = true
                        } else {
                            status = 'succeeded'
                        }
                    }
                    if (
                        cursor !== undefined &&
                        (status === 'succeeded' || status === 'partial')
                    ) {
                        yield* Effect.tryPromise(() =>
                            repo.saveCursor({
                                collectorId,
                                owner,
                                cursor,
                                now: at,
                            })
                        ).pipe(Effect.ignore)
                    }
                    const run = yield* Effect.tryPromise(() =>
                        repo.finishRun({
                            collectorId,
                            provider: definition.provider,
                            kind: definition.kind,
                            owner,
                            startedAt: at,
                            finishedAt: at,
                            status,
                            counts: {
                                samples: counts.samples,
                                logs: counts.logs,
                                skipped: counts.skipped,
                                failed: counts.failed,
                            },
                            error,
                            refusalReason,
                            dependency,
                            manualPath,
                        })
                    )
                    return {
                        collectorId,
                        provider: definition.provider,
                        kind: definition.kind,
                        status,
                        skipped: false,
                        reason: refusalReason,
                        counts,
                        error,
                        refusalReason,
                        dependency,
                        manualPath,
                        upstreamFailed,
                        leaseConflict: false,
                        runId: run.id,
                        startedAt: at.toISOString(),
                        finishedAt: at.toISOString(),
                    } satisfies CollectorTickOutcome
                }).pipe(
                    Effect.ensuring(
                        Effect.promise(() =>
                            repo
                                .releaseLease({
                                    collectorId,
                                    owner,
                                    now: self.now(),
                                })
                                .then(() => true)
                                .catch(() => false)
                        ).pipe(Effect.asVoid)
                    )
                )
            })
        }
    }
}
