import { statfs } from 'node:fs/promises'
import { hostname } from 'node:os'

import { Cause, Context, Effect, Exit, Option } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import { DockerEngine } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { MeteringRepositoryPort } from '../metering.ports'
import {
    METERING_SAMPLE_INTERVAL_MS,
    type MeteringSample,
} from '../metering.types'

/** How many container stats calls may be in flight. A bounded pool, never per-container fan-out. */
export const METERING_STATS_CONCURRENCY = 4
/** A hard ceiling on the number of containers one tick reads; beyond it the rest are reported as skipped. */
export const METERING_MAX_CONTAINERS = 200
/** First retry after a failed tick; doubles per consecutive failure. */
const METERING_BACKOFF_BASE_MS = 1_000
/** A failed tick never waits longer than this before trying again. */
const METERING_BACKOFF_CAP_MS = 60_000

/**
 * The delay before the next tick.
 *
 * A successful tick waits its interval plus up to 20 % of jitter, so replicas
 * that started together do not sample together. A failed tick backs off
 * exponentially (1 s, 2 s, 4 s … capped at a minute) instead of waiting the
 * full interval: a transient engine/database failure should be retried soon,
 * while a persistent one stops hammering.
 */
export function meteringSleepDelayMs(
    intervalMs: number,
    consecutiveFailures: number,
    random: () => number
): number {
    if (consecutiveFailures <= 0) {
        return Math.round(intervalMs * (1 + random() * 0.2))
    }
    return Math.min(
        METERING_BACKOFF_CAP_MS,
        METERING_BACKOFF_BASE_MS * 2 ** (consecutiveFailures - 1)
    )
}

export type ContainerMetricReading = {
    containerId: string
    cpuTotalNs: number
    memoryBytes: number
    networkRxBytes: number
    networkTxBytes: number
    blockReadBytes: number
    blockWriteBytes: number
}

export type ContainerIdentity = {
    projectId: string
    serviceId: string
    environment: string
}

export type MeteringCollectionResult = {
    /** Samples persisted this tick (one per service/environment with a successful stats read). */
    samples: number
    /** Containers the tick read stats for. */
    containers: number
    /** Labelled running containers left for a later tick because of the ceiling. */
    skipped: number
    /** Labelled containers whose stats call failed; their reading is absent, never zero. */
    failed: number
}

type HostDisk = {
    usedBytes: number | null
    totalBytes: number | null
}

type PreviousReading = {
    atMs: number
    reading: ContainerMetricReading
}

type VolumeUsage = {
    serviceId: string
    environment: string
    bytes: number | null
}

function readNumber(source: Record<string, unknown>, path: string[]): number {
    let current: unknown = source
    for (const segment of path) {
        if (!isRecord(current)) return 0
        current = current[segment]
    }
    return typeof current === 'number' && Number.isFinite(current) ? current : 0
}

function readString(
    source: Record<string, unknown>,
    path: string[]
): string | null {
    let current: unknown = source
    for (const segment of path) {
        if (!isRecord(current)) return null
        current = current[segment]
    }
    return typeof current === 'string' && current.length > 0 ? current : null
}

/** The labels a metered container must carry. Anything else is not ours. */
export function readContainerIdentity(
    labels: unknown
): ContainerIdentity | null {
    if (!isRecord(labels)) return null
    const projectId = labels['deployer.project_id']
    const serviceId = labels['deployer.service_id']
    const environment = labels['deployer.environment']
    if (
        typeof projectId !== 'string' ||
        projectId.length === 0 ||
        typeof serviceId !== 'string' ||
        serviceId.length === 0 ||
        typeof environment !== 'string' ||
        environment.length === 0
    ) {
        return null
    }
    return { projectId, serviceId, environment }
}

export function readContainerStats(
    containerId: string,
    stats: Record<string, unknown>
): ContainerMetricReading {
    const usage = readNumber(stats, ['memory_stats', 'usage'])
    const cache = readNumber(stats, ['memory_stats', 'stats', 'cache'])
    const networks = isRecord(stats.networks) ? stats.networks : {}
    let networkRxBytes = 0
    let networkTxBytes = 0
    for (const network of Object.values(networks)) {
        if (!isRecord(network)) continue
        networkRxBytes += readNumber(network, ['rx_bytes'])
        networkTxBytes += readNumber(network, ['tx_bytes'])
    }

    const blockIo = isRecord(stats.blkio_stats)
        ? stats.blkio_stats.io_service_bytes_recursive
        : undefined
    let blockReadBytes = 0
    let blockWriteBytes = 0
    if (Array.isArray(blockIo)) {
        for (const entry of blockIo) {
            if (!isRecord(entry)) continue
            const op = readString(entry, ['op'])?.toLowerCase()
            const value = readNumber(entry, ['value'])
            if (op === 'read') blockReadBytes += value
            if (op === 'write') blockWriteBytes += value
        }
    }

    return {
        containerId,
        cpuTotalNs: readNumber(stats, [
            'cpu_stats',
            'cpu_usage',
            'total_usage',
        ]),
        memoryBytes: Math.max(0, usage - cache),
        networkRxBytes,
        networkTxBytes,
        blockReadBytes,
        blockWriteBytes,
    }
}

/** The positive counter delta; a container restart resets the counter, which is not negative usage. */
function counterDelta(next: number, previous: number): number {
    return next >= previous ? next - previous : 0
}

/**
 * The periodic runtime metering collector.
 *
 * One tick lists the local engine's running containers, reads stats for the
 * labelled ones through a bounded pool, and writes one increment per
 * service/environment. It keeps only the previous counters in memory: the
 * persisted sample carries the delta, so a restart loses at most the first
 * interval's baseline and never duplicates one. A failed stats call produces no
 * contribution, which the read side reports as "not measured" rather than zero.
 */
export type MeteringCollectorRequirements =
    DockerEngine | MeteringRepositoryPort

export type MeteringCollectorShape =
    ServiceLifecycleShape<MeteringCollectorRequirements> & {
        readonly collectOnce: () => Effect.Effect<
            MeteringCollectionResult,
            StorageFailure,
            MeteringCollectorRequirements
        >
    }

export type MeteringCollectorOptions = {
    readonly now?: () => number
    readonly intervalMs?: number
    readonly maxContainers?: number
    readonly concurrency?: number
    /** Injected in tests so the collector does not read the test host's disk. */
    readonly hostDisk?: () => Promise<HostDisk>
    readonly nodeId?: string | null
    /** Injected in tests so the jitter is deterministic. */
    readonly random?: () => number
}

async function defaultHostDisk(): Promise<HostDisk> {
    try {
        const status = await statfs('/')
        const blockSize = status.bsize
        const totalBytes = blockSize * status.blocks
        const freeBytes = blockSize * status.bavail
        if (
            !Number.isFinite(totalBytes) ||
            !Number.isFinite(freeBytes) ||
            totalBytes <= 0
        ) {
            return { usedBytes: null, totalBytes: null }
        }
        return {
            usedBytes: Math.max(0, totalBytes - freeBytes),
            totalBytes,
        }
    } catch {
        return { usedBytes: null, totalBytes: null }
    }
}

/** The eight-character id prefix `stableVolumeName` uses. */
function serviceIdPrefix(serviceId: string): string {
    return serviceId
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(0, 8)
        .toLowerCase()
}

/**
 * Which service owns a volume when it carries no labels.
 *
 * Docker creates a compose volume with no labels, so label-only attribution
 * reported no storage for the common case. The platform's own names encode the
 * service: `deployer-storage-<serviceId>` (the swarm binding) and
 * `deployer_<id8>_<pathSlug>` (`stableVolumeName`). Matching those names is
 * exact enough to attribute bytes, and anything else stays unattributed.
 */
export function volumeServiceId(
    name: string,
    knownServiceIds: readonly string[]
): string | null {
    const normalized = name.toLowerCase()
    const exactPrefix = 'deployer-storage-'
    if (normalized.startsWith(exactPrefix)) {
        const candidate = normalized.slice(exactPrefix.length)
        const match = knownServiceIds.find(
            (serviceId) => serviceId.toLowerCase() === candidate
        )
        if (match !== undefined) return match
    }
    for (const serviceId of knownServiceIds) {
        if (normalized.startsWith(`deployer_${serviceIdPrefix(serviceId)}_`)) {
            return serviceId
        }
    }
    return null
}

export function volumeUsage(
    volumes: readonly {
        readonly Name?: string
        readonly Labels?: Readonly<Record<string, string>>
        readonly UsageData?: { readonly Size?: number }
    }[],
    identities: readonly ContainerIdentity[] = []
): VolumeUsage[] {
    const byKey = new Map<string, VolumeUsage>()
    const identityByService = new Map<string, ContainerIdentity>()
    for (const identity of identities) {
        if (!identityByService.has(identity.serviceId)) {
            identityByService.set(identity.serviceId, identity)
        }
    }
    const knownServiceIds = [...identityByService.keys()]

    for (const volume of volumes) {
        const labels = volume.Labels ?? {}
        const namedServiceId =
            labels['deployer.service_id'] ??
            (volume.Name === undefined
                ? null
                : volumeServiceId(volume.Name, knownServiceIds))
        if (!namedServiceId) continue
        const identity = identityByService.get(namedServiceId)
        const environment =
            labels['deployer.environment'] ?? identity?.environment
        if (!environment) continue
        const size =
            typeof volume.UsageData?.Size === 'number' &&
            Number.isFinite(volume.UsageData.Size)
                ? volume.UsageData.Size
                : null
        const key = `${namedServiceId}|${environment}`
        const existing = byKey.get(key)
        if (existing === undefined) {
            byKey.set(key, {
                serviceId: namedServiceId,
                environment,
                bytes: size,
            })
            continue
        }
        existing.bytes =
            existing.bytes === null || size === null
                ? (existing.bytes ?? size)
                : existing.bytes + size
    }
    return [...byKey.values()]
}

export class MeteringCollector extends Context.Service<
    MeteringCollector,
    MeteringCollectorShape
>()('runtime/MeteringCollector') {
    static readonly live = class MeteringCollectorImpl implements MeteringCollectorShape {
        /** Only the previous counters; bounded by the container ceiling above. */
        private readonly previous = new Map<string, PreviousReading>()

        constructor(private readonly options: MeteringCollectorOptions = {}) {}

        onStart(): Effect.Effect<void> {
            return Effect.void
        }

        onStop(): Effect.Effect<void> {
            this.previous.clear()
            return Effect.void
        }

        run(): Effect.Effect<void, unknown, MeteringCollectorRequirements> {
            const { options } = this
            let consecutiveFailures = 0
            return Effect.forever(
                this.collectOnce().pipe(
                    // `exit`, not `catchCause`: the outcome decides whether the
                    // next wait is the jittered interval or a backoff.
                    Effect.exit,
                    Effect.flatMap((outcome) => {
                        if (Exit.isFailure(outcome)) {
                            consecutiveFailures += 1
                            return Effect.logWarning(
                                `Metering collection failed: ${Cause.pretty(outcome.cause)}`
                            )
                        }
                        consecutiveFailures = 0
                        return Effect.void
                    }),
                    Effect.andThen(
                        Effect.suspend(() =>
                            Effect.sleep(
                                meteringSleepDelayMs(
                                    options.intervalMs ??
                                        METERING_SAMPLE_INTERVAL_MS,
                                    consecutiveFailures,
                                    options.random ?? Math.random
                                )
                            )
                        )
                    )
                )
            )
        }

        collectOnce(): ReturnType<MeteringCollectorShape['collectOnce']> {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const repository = yield* MeteringRepositoryPort
                const nowMs = this.options.now?.() ?? Date.now()
                const now = new Date(nowMs)
                const maxContainers =
                    this.options.maxContainers ?? METERING_MAX_CONTAINERS
                const concurrency =
                    this.options.concurrency ?? METERING_STATS_CONCURRENCY

                const containers = (yield* docker.containers
                    .list({ all: false })
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Metering could not list containers: ${String(error)}`
                            ).pipe(Effect.as([]))
                        )
                    )) as {
                    readonly Id: string
                    readonly Labels?: Readonly<Record<string, string>>
                }[]

                const metered = containers
                    .map((container) => {
                        const identity = readContainerIdentity(container.Labels)
                        return identity === null
                            ? null
                            : {
                                  containerId: container.Id,
                                  identity,
                              }
                    })
                    .filter(
                        (
                            entry
                        ): entry is {
                            containerId: string
                            identity: ContainerIdentity
                        } => entry !== null
                    )

                const limited = metered.slice(0, maxContainers)
                const skipped = metered.length - limited.length
                let failed = 0

                const readings = yield* Effect.forEach(
                    limited,
                    (entry) =>
                        docker.containers.stats(entry.containerId).pipe(
                            Effect.timeoutOption('10 seconds'),
                            Effect.map((outcome) =>
                                Option.isSome(outcome)
                                    ? readContainerStats(
                                          entry.containerId,
                                          outcome.value
                                      )
                                    : null
                            ),
                            Effect.catch(() => Effect.succeed(null))
                        ),
                    { concurrency }
                )

                const volumes = yield* docker.volumes
                    .list()
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Metering could not list volumes: ${String(error)}`
                            ).pipe(Effect.as([]))
                        )
                    )
                const volumeUsages = volumeUsage(
                    volumes,
                    limited.map((entry) => entry.identity)
                )
                const hostDisk = yield* Effect.promise(() =>
                    (this.options.hostDisk ?? defaultHostDisk)()
                )

                const groups = new Map<
                    string,
                    {
                        identity: ContainerIdentity
                        runningReplicas: number
                        cpuCoreSeconds: number
                        memoryByteSeconds: number
                        networkRxBytes: number
                        networkTxBytes: number
                        blockReadBytes: number
                        blockWriteBytes: number
                        measured: boolean
                    }
                >()

                for (const entry of limited) {
                    const key = [
                        entry.identity.projectId,
                        entry.identity.serviceId,
                        entry.identity.environment,
                    ].join('|')
                    const group = groups.get(key) ?? {
                        identity: entry.identity,
                        runningReplicas: 0,
                        cpuCoreSeconds: 0,
                        memoryByteSeconds: 0,
                        networkRxBytes: 0,
                        networkTxBytes: 0,
                        blockReadBytes: 0,
                        blockWriteBytes: 0,
                        measured: false,
                    }
                    group.runningReplicas += 1
                    groups.set(key, group)
                }

                limited.forEach((entry, index) => {
                    const reading = readings[index]
                    if (reading === null || reading === undefined) {
                        failed += 1
                        return
                    }
                    const key = [
                        entry.identity.projectId,
                        entry.identity.serviceId,
                        entry.identity.environment,
                    ].join('|')
                    const group = groups.get(key)
                    if (group === undefined) return
                    group.measured = true

                    const previous = this.previous.get(entry.containerId)
                    if (previous !== undefined) {
                        const elapsedSeconds = Math.max(
                            0,
                            (nowMs - previous.atMs) / 1000
                        )
                        group.cpuCoreSeconds +=
                            counterDelta(
                                reading.cpuTotalNs,
                                previous.reading.cpuTotalNs
                            ) / 1_000_000_000
                        group.memoryByteSeconds +=
                            reading.memoryBytes * elapsedSeconds
                        group.networkRxBytes += counterDelta(
                            reading.networkRxBytes,
                            previous.reading.networkRxBytes
                        )
                        group.networkTxBytes += counterDelta(
                            reading.networkTxBytes,
                            previous.reading.networkTxBytes
                        )
                        group.blockReadBytes += counterDelta(
                            reading.blockReadBytes,
                            previous.reading.blockReadBytes
                        )
                        group.blockWriteBytes += counterDelta(
                            reading.blockWriteBytes,
                            previous.reading.blockWriteBytes
                        )
                    }

                    this.previous.set(entry.containerId, {
                        atMs: nowMs,
                        reading,
                    })
                })

                const volumeByService = new Map(
                    volumeUsages.map((entry) => [
                        `${entry.serviceId}|${entry.environment}`,
                        entry.bytes,
                    ])
                )

                const samples: MeteringSample[] = []
                for (const group of groups.values()) {
                    // No successful stats read means no measurement; do not write
                    // a row of zeroes that the screen would render as "measured 0".
                    if (!group.measured) continue
                    const volumeBytes =
                        volumeByService.get(
                            `${group.identity.serviceId}|${group.identity.environment}`
                        ) ?? null
                    samples.push({
                        sampledAt: now,
                        projectId: group.identity.projectId,
                        serviceId: group.identity.serviceId,
                        environment: group.identity.environment,
                        nodeId:
                            this.options.nodeId === undefined
                                ? hostname()
                                : this.options.nodeId,
                        cpuCoreSeconds: group.cpuCoreSeconds,
                        memoryByteSeconds: group.memoryByteSeconds,
                        networkRxBytes: group.networkRxBytes,
                        networkTxBytes: group.networkTxBytes,
                        blockReadBytes: group.blockReadBytes,
                        blockWriteBytes: group.blockWriteBytes,
                        runningReplicas: group.runningReplicas,
                        hostDiskUsedBytes: hostDisk.usedBytes,
                        hostDiskTotalBytes: hostDisk.totalBytes,
                        storageBytes: volumeBytes,
                        source: 'docker',
                    })
                }

                if (samples.length > 0) {
                    yield* repository.recordSamples(samples)
                }

                this.prunePrevious(nowMs)
                return {
                    samples: samples.length,
                    containers: limited.length,
                    skipped,
                    failed,
                }
            })
        }

        private prunePrevious(nowMs: number): void {
            const cutoff =
                nowMs -
                (this.options.intervalMs ?? METERING_SAMPLE_INTERVAL_MS) * 10
            for (const [containerId, reading] of this.previous) {
                if (reading.atMs < cutoff) this.previous.delete(containerId)
            }
        }
    }
}
