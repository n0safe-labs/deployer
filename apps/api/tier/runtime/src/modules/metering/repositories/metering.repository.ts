import { and, asc, desc, eq, gte, isNotNull, lte, sql } from 'drizzle-orm'

import { appConfig } from '@deployer/nest-schema/global/platform/app-config'
import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import {
    meteringRollups,
    meteringSamples,
} from '@deployer/nest-schema/global/runtime/metering'
import { REGISTRY_GC_RECLAIM_KEY } from '@deployer/runtime-contracts'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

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
export class MeteringRepository implements MeteringRepositoryShape {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    async recordSamples(samples: readonly MeteringSample[]): Promise<number> {
        if (samples.length === 0) return 0
        const rows = await this.databaseService.db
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
        return rows.length
    }

    async listSamples(
        from: Date,
        to: Date
    ): Promise<readonly MeteringSample[]> {
        const rows = await this.databaseService.db
            .select()
            .from(meteringSamples)
            .where(
                and(
                    gte(meteringSamples.sampledAt, from),
                    lte(meteringSamples.sampledAt, to)
                )
            )
            .orderBy(asc(meteringSamples.sampledAt))
        return rows.map((row) => ({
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
    }

    async upsertRollups(rollups: readonly MeteringRollup[]): Promise<number> {
        if (rollups.length === 0) return 0
        const rows = await this.databaseService.db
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
        return rows.length
    }

    async listRollups(
        input: MeteringReadInput
    ): Promise<readonly MeteringRollupRead[]> {
        const conditions = [
            eq(meteringRollups.resolution, input.resolution),
            gte(meteringRollups.bucketStart, input.from),
            lte(meteringRollups.bucketStart, input.to),
        ]
        if (input.projectId !== undefined) {
            conditions.push(eq(meteringRollups.projectId, input.projectId))
        }
        const rows = await this.databaseService.db
            .select({
                rollup: meteringRollups,
                projectName: projects.name,
                serviceName: services.name,
            })
            .from(meteringRollups)
            .leftJoin(projects, eq(projects.id, meteringRollups.projectId))
            .leftJoin(services, eq(services.id, meteringRollups.serviceId))
            .where(and(...conditions))
            .orderBy(
                asc(meteringRollups.bucketStart),
                asc(meteringRollups.serviceId)
            )
        return rows.map(({ rollup, projectName, serviceName }) => ({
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
            hostDiskTotalBytesMax: rollup.hostDiskTotalBytesMax ?? null,
            projectName: projectName ?? null,
            serviceName: serviceName ?? null,
        }))
    }

    async deleteSamplesBefore(cutoff: Date): Promise<number> {
        const rows = await this.databaseService.db
            .delete(meteringSamples)
            .where(lte(meteringSamples.sampledAt, cutoff))
            .returning({ id: meteringSamples.id })
        return rows.length
    }

    async deleteRollupsBefore(
        resolution: 'hour' | 'day',
        cutoff: Date
    ): Promise<number> {
        const rows = await this.databaseService.db
            .delete(meteringRollups)
            .where(
                and(
                    eq(meteringRollups.resolution, resolution),
                    lte(meteringRollups.bucketStart, cutoff)
                )
            )
            .returning({ id: meteringRollups.id })
        return rows.length
    }

    async getProjectStorageBytes(projectId: string): Promise<number | null> {
        // The latest measurement per service/environment, summed.
        const rows = await this.databaseService.db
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
        const latest = new Map<string, number>()
        for (const row of rows) {
            if (typeof row.bytes !== 'number') continue
            const key = `${row.serviceId}|${row.environment}`
            if (!latest.has(key)) latest.set(key, row.bytes)
        }
        if (latest.size === 0) return null
        return [...latest.values()].reduce((sum, value) => sum + value, 0)
    }

    /**
     * Cumulative bytes the registry blob GC reclaimed, read from the one
     * `app_config` key the GC writes. A missing row is 0 — the GC has not run
     * yet — which is a measured zero for this counter.
     */
    async getRegistryReclaimedBytes(): Promise<number> {
        const [row] = await this.databaseService.db
            .select({ value: appConfig.value })
            .from(appConfig)
            .where(eq(appConfig.key, REGISTRY_GC_RECLAIM_KEY))
            .limit(1)
        if (!row) return 0
        try {
            const parsed: unknown = JSON.parse(row.value)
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
    }
}
