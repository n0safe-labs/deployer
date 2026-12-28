import { and, asc, desc, eq, gte, isNotNull, lte, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import { appConfig } from '@deployer/schema/global/platform/app-config'
import {
    meteringRollups,
    meteringSamples,
} from '@deployer/schema/global/runtime/metering'
import { REGISTRY_GC_RECLAIM_KEY } from '@deployer/runtime-contracts'
import {
    storage,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import type { PlatformControlStoreShape } from '@deployer/shared/core/modules/platform-control/platform-control.store'

import type {
    MeteringReadInput,
    MeteringRepositoryShape,
    MeteringRollup,
    MeteringRollupRead,
    MeteringSample,
} from '../metering.types'

type SampleRow = typeof meteringSamples.$inferInsert
type RollupRow = typeof meteringRollups.$inferInsert

function sampleRow(sample: MeteringSample): SampleRow {
    return {
        sampledAt: sample.sampledAt,
        projectId: sample.projectId,
        serviceId: sample.serviceId,
        environment: sample.environment,
        nodeId: sample.nodeId,
        cpuCoreSeconds: sample.cpuCoreSeconds,
        memoryByteSeconds: sample.memoryByteSeconds,
        networkRxBytes: sample.networkRxBytes,
        networkTxBytes: sample.networkTxBytes,
        blockReadBytes: sample.blockReadBytes,
        blockWriteBytes: sample.blockWriteBytes,
        runningReplicas: sample.runningReplicas,
        hostDiskUsedBytes: sample.hostDiskUsedBytes,
        hostDiskTotalBytes: sample.hostDiskTotalBytes,
        storageBytes: sample.storageBytes,
        source: sample.source,
    }
}

function rollupRow(rollup: MeteringRollup): RollupRow {
    return {
        resolution: rollup.resolution,
        bucketStart: rollup.bucketStart,
        bucketEnd: rollup.bucketEnd,
        projectId: rollup.projectId,
        serviceId: rollup.serviceId,
        environment: rollup.environment,
        cpuCoreSeconds: rollup.cpuCoreSeconds,
        memoryByteSeconds: rollup.memoryByteSeconds,
        networkRxBytes: rollup.networkRxBytes,
        networkTxBytes: rollup.networkTxBytes,
        blockReadBytes: rollup.blockReadBytes,
        blockWriteBytes: rollup.blockWriteBytes,
        runningReplicasMax: rollup.runningReplicasMax,
        sampleCount: rollup.sampleCount,
        storageBytesMax: rollup.storageBytesMax,
        hostDiskUsedBytesMax: rollup.hostDiskUsedBytesMax,
        hostDiskTotalBytesMax: rollup.hostDiskTotalBytesMax,
    }
}

/**
 * Drizzle access for metering. No rule lives here: the collector decides what a
 * sample means, the rollup service decides what a bucket is, and this class only
 * persists and reads those values.
 */
const PEER_READS_MAX_IDS = 500

function chunksOf<T>(values: readonly T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let index = 0; index < values.length; index += size) {
        chunks.push(values.slice(index, index + size))
    }
    return chunks
}

export class MeteringRepository implements MeteringRepositoryShape {
    constructor(
        private readonly databaseService: DatabaseShape,
        private readonly platform: PlatformControlStoreShape | undefined,
        private readonly platformDatabase: DatabaseShape,
        private readonly peer?: PeerReads
    ) {}

    recordSamples(
        samples: readonly MeteringSample[]
    ): ReturnType<MeteringRepositoryShape['recordSamples']> {
        if (samples.length === 0) return Effect.succeed(0)
        return storage(this.databaseService, (db) =>
            db
                .insert(meteringSamples)
                .values(samples.map(sampleRow))
                // A replayed tick is the same fact. The unique key makes it a no-op.
                .onConflictDoNothing({
                    target: [
                        meteringSamples.serviceId,
                        meteringSamples.environment,
                        meteringSamples.nodeId,
                        meteringSamples.sampledAt,
                    ],
                })
                .returning({ id: meteringSamples.id })
        ).pipe(Effect.map((rows) => rows.length))
    }

    listSamples(
        from: Date,
        to: Date
    ): ReturnType<MeteringRepositoryShape['listSamples']> {
        return storage(this.databaseService, (db) =>
            db
                .select()
                .from(meteringSamples)
                .where(
                    and(
                        gte(meteringSamples.sampledAt, from),
                        lte(meteringSamples.sampledAt, to)
                    )
                )
                .orderBy(asc(meteringSamples.sampledAt))
        ).pipe(
            Effect.map((rows) =>
                rows.map((row) => ({
                    sampledAt: row.sampledAt,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    environment: row.environment,
                    nodeId: row.nodeId ?? null,
                    cpuCoreSeconds: row.cpuCoreSeconds,
                    memoryByteSeconds: row.memoryByteSeconds,
                    networkRxBytes: row.networkRxBytes,
                    networkTxBytes: row.networkTxBytes,
                    blockReadBytes: row.blockReadBytes,
                    blockWriteBytes: row.blockWriteBytes,
                    runningReplicas: row.runningReplicas,
                    hostDiskUsedBytes: row.hostDiskUsedBytes ?? null,
                    hostDiskTotalBytes: row.hostDiskTotalBytes ?? null,
                    storageBytes: row.storageBytes ?? null,
                    source: row.source,
                }))
            )
        )
    }

    upsertRollups(
        rollups: readonly MeteringRollup[]
    ): ReturnType<MeteringRepositoryShape['upsertRollups']> {
        if (rollups.length === 0) return Effect.succeed(0)
        return storage(this.databaseService, (db) =>
            db
                .insert(meteringRollups)
                .values(rollups.map(rollupRow))
                // REPLACE, never add: the bucket is a pure function of its samples.
                .onConflictDoUpdate({
                    target: [
                        meteringRollups.resolution,
                        meteringRollups.serviceId,
                        meteringRollups.environment,
                        meteringRollups.bucketStart,
                    ],
                    set: {
                        bucketEnd: sql`excluded.bucket_end`,
                        projectId: sql`excluded.project_id`,
                        cpuCoreSeconds: sql`excluded.cpu_core_seconds`,
                        memoryByteSeconds: sql`excluded.memory_byte_seconds`,
                        networkRxBytes: sql`excluded.network_rx_bytes`,
                        networkTxBytes: sql`excluded.network_tx_bytes`,
                        blockReadBytes: sql`excluded.block_read_bytes`,
                        blockWriteBytes: sql`excluded.block_write_bytes`,
                        runningReplicasMax: sql`excluded.running_replicas_max`,
                        sampleCount: sql`excluded.sample_count`,
                        storageBytesMax: sql`excluded.storage_bytes_max`,
                        hostDiskUsedBytesMax: sql`excluded.host_disk_used_bytes_max`,
                        hostDiskTotalBytesMax: sql`excluded.host_disk_total_bytes_max`,
                        updatedAt: sql`now()`,
                    },
                })
                .returning({ id: meteringRollups.id })
        ).pipe(Effect.map((rows) => rows.length))
    }

    listRollups(
        input: MeteringReadInput
    ): ReturnType<MeteringRepositoryShape['listRollups']> {
        const conditions = [
            eq(meteringRollups.resolution, input.resolution),
            gte(meteringRollups.bucketStart, input.from),
            lte(meteringRollups.bucketStart, input.to),
        ]
        if (input.projectId !== undefined) {
            conditions.push(eq(meteringRollups.projectId, input.projectId))
        }
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const rows = yield* storage(this.databaseService, (db) =>
                db
                    .select()
                    .from(meteringRollups)
                    .where(and(...conditions))
                    .orderBy(
                        asc(meteringRollups.bucketStart),
                        asc(meteringRollups.serviceId)
                    )
            )
            const projectIds = [...new Set(rows.map((row) => row.projectId))]
            const serviceIds = [...new Set(rows.map((row) => row.serviceId))]
            const projectNames = new Map<string, string>()
            for (const ids of chunksOf(projectIds, PEER_READS_MAX_IDS)) {
                const { projects } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.projectRefs({ ids })
                )
                for (const project of projects) {
                    projectNames.set(project.id, project.name)
                }
            }
            const serviceNames = new Map<string, string>()
            for (const ids of chunksOf(serviceIds, PEER_READS_MAX_IDS)) {
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.serviceRefs({ ids })
                )
                for (const service of services) {
                    serviceNames.set(service.id, service.name)
                }
            }
            return rows.map((rollup) => ({
                resolution: rollup.resolution as MeteringRollup['resolution'],
                bucketStart: rollup.bucketStart,
                bucketEnd: rollup.bucketEnd,
                projectId: rollup.projectId,
                serviceId: rollup.serviceId,
                environment: rollup.environment,
                cpuCoreSeconds: rollup.cpuCoreSeconds,
                memoryByteSeconds: rollup.memoryByteSeconds,
                networkRxBytes: rollup.networkRxBytes,
                networkTxBytes: rollup.networkTxBytes,
                blockReadBytes: rollup.blockReadBytes,
                blockWriteBytes: rollup.blockWriteBytes,
                runningReplicasMax: rollup.runningReplicasMax,
                sampleCount: rollup.sampleCount,
                storageBytesMax: rollup.storageBytesMax ?? null,
                hostDiskUsedBytesMax: rollup.hostDiskUsedBytesMax ?? null,
                hostDiskTotalBytesMax:
                    rollup.hostDiskTotalBytesMax ?? null,
                projectName: projectNames.get(rollup.projectId) ?? null,
                serviceName: serviceNames.get(rollup.serviceId) ?? null,
            }))
        })
    }

    deleteSamplesBefore(
        cutoff: Date
    ): ReturnType<MeteringRepositoryShape['deleteSamplesBefore']> {
        return storage(this.databaseService, (db) =>
            db
                .delete(meteringSamples)
                .where(lte(meteringSamples.sampledAt, cutoff))
                .returning({ id: meteringSamples.id })
        ).pipe(Effect.map((rows) => rows.length))
    }

    deleteRollupsBefore(
        resolution: 'hour' | 'day',
        cutoff: Date
    ): ReturnType<MeteringRepositoryShape['deleteRollupsBefore']> {
        return storage(this.databaseService, (db) =>
            db
                .delete(meteringRollups)
                .where(
                    and(
                        eq(meteringRollups.resolution, resolution),
                        lte(meteringRollups.bucketStart, cutoff)
                    )
                )
                .returning({ id: meteringRollups.id })
        ).pipe(Effect.map((rows) => rows.length))
    }

    getProjectStorageBytes(
        projectId: string
    ): ReturnType<MeteringRepositoryShape['getProjectStorageBytes']> {
        // The latest measurement per service/environment, summed.
        return storage(this.databaseService, (db) =>
            db
                .select({
                    serviceId: meteringRollups.serviceId,
                    environment: meteringRollups.environment,
                    bytes: meteringRollups.storageBytesMax,
                })
                .from(meteringRollups)
                .where(
                    and(
                        eq(meteringRollups.projectId, projectId),
                        isNotNull(meteringRollups.storageBytesMax)
                    )
                )
                .orderBy(
                    asc(meteringRollups.serviceId),
                    asc(meteringRollups.environment),
                    desc(meteringRollups.bucketStart)
                )
        ).pipe(
            Effect.map((rows) => {
                const latest = new Map<string, number>()
                for (const row of rows) {
                    if (typeof row.bytes !== 'number') continue
                    const key = `${row.serviceId}|${row.environment}`
                    if (!latest.has(key)) latest.set(key, row.bytes)
                }
                if (latest.size === 0) return null
                return [...latest.values()].reduce(
                    (sum, value) => sum + value,
                    0
                )
            })
        )
    }

    /**
     * Cumulative bytes the registry blob GC reclaimed, read from the one
     * `app_config` key the GC writes. A missing row is 0 — the GC has not run
     * yet — which is a measured zero for this counter.
     */
    getRegistryReclaimedBytes(): ReturnType<
        MeteringRepositoryShape['getRegistryReclaimedBytes']
    > {
        return Effect.gen({ self: this }, function* () {
            let raw: string | undefined
            if (this.platform) {
                const config = yield* this.platform.getConfig(
                    REGISTRY_GC_RECLAIM_KEY
                )
                raw = config?.value
            } else {
                const rows = yield* storage(this.platformDatabase, (db) =>
                    db
                        .select({ value: appConfig.value })
                        .from(appConfig)
                        .where(eq(appConfig.key, REGISTRY_GC_RECLAIM_KEY))
                        .limit(1)
                )
                raw = rows[0]?.value
            }
            if (raw === undefined) return 0
            try {
                const parsed: unknown = JSON.parse(raw)
                if (typeof parsed !== 'object' || parsed === null) return 0
                const bytes = (parsed as Record<string, unknown>).bytes
                return typeof bytes === 'number' &&
                    Number.isFinite(bytes) &&
                    bytes > 0
                    ? Math.floor(bytes)
                    : 0
            } catch {
                // A corrupt ledger is a reportable zero, never a crash of the screen.
                return 0
            }
        })
    }
}
