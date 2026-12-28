import { Context, Effect } from 'effect'

import type {
    MeteringBucket,
    MeteringReadOutput,
    MeteringReadQuery,
} from '@deployer/runtime-contracts'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { MeteringRepositoryPort } from '../metering.ports'
import {
    floorBucket,
    roundUsage,
    toCpuHours,
    toMemoryGibHours,
} from '../metering.rollup'

import type { MeteringResolution } from '../metering.types'

const DAY_MS = 24 * 60 * 60 * 1000

function windowFor(
    range: MeteringReadQuery['range'],
    now: Date
): { from: Date; resolution: MeteringResolution } {
    const days = range === '7d' ? 7 : range === '90d' ? 90 : 30
    // Hourly rollups are retained for exactly the 7-day window; longer ranges
    // use the daily series.
    const resolution: MeteringResolution = range === '7d' ? 'hour' : 'day'
    return {
        from: floorBucket(new Date(now.getTime() - days * DAY_MS), resolution),
        resolution,
    }
}

function latestPerService(
    buckets: readonly MeteringBucket[]
): Map<string, MeteringBucket> {
    const latest = new Map<string, MeteringBucket>()
    for (const bucket of buckets) {
        const key = `${bucket.serviceId}|${bucket.environment}`
        const existing = latest.get(key)
        if (
            existing === undefined ||
            new Date(bucket.bucketStart).getTime() >
                new Date(existing.bucketStart).getTime()
        ) {
            latest.set(key, bucket)
        }
    }
    return latest
}

/**
 * The read side of metering. It states what the stored buckets say and nothing
 * else: `sampleCount: 0` means no source, while a bucket full of zeroes means a
 * measured zero. The BFF uses that distinction to keep a "Not reported" figure
 * null instead of plotting an invented zero.
 */
export type MeteringReadShape = {
    readonly read: (
        query: MeteringReadQuery
    ) => Effect.Effect<
        MeteringReadOutput,
        StorageFailure,
        MeteringRepositoryPort
    >
}

export class MeteringReadService extends Context.Service<
    MeteringReadService,
    MeteringReadShape
>()('runtime/MeteringReadService') {
    static readonly live = class MeteringReadServiceImpl implements MeteringReadShape {
        read(query: MeteringReadQuery): ReturnType<MeteringReadShape['read']> {
            return Effect.gen(function* () {
                const repository = yield* MeteringRepositoryPort
                const now = new Date()
                const { from, resolution } = windowFor(query.range, now)
                const rows = yield* repository.listRollups({
                    from,
                    to: now,
                    resolution,
                    ...(query.projectId === undefined
                        ? {}
                        : { projectId: query.projectId }),
                })
                const reclaimedBytes = yield* repository
                    .getRegistryReclaimedBytes()
                    .pipe(Effect.catch(() => Effect.succeed(0)))

                const buckets: MeteringBucket[] = rows.map((row) => ({
                    resolution: row.resolution,
                    bucketStart: row.bucketStart.toISOString(),
                    bucketEnd: row.bucketEnd.toISOString(),
                    projectId: row.projectId,
                    projectName: row.projectName,
                    serviceId: row.serviceId,
                    serviceName: row.serviceName,
                    environment: row.environment,
                    cpuCoreSeconds: row.cpuCoreSeconds,
                    memoryByteSeconds: row.memoryByteSeconds,
                    networkRxBytes: row.networkRxBytes,
                    networkTxBytes: row.networkTxBytes,
                    blockReadBytes: row.blockReadBytes,
                    blockWriteBytes: row.blockWriteBytes,
                    runningReplicasMax: row.runningReplicasMax,
                    sampleCount: row.sampleCount,
                    storageBytesMax: row.storageBytesMax,
                }))

                const latest = latestPerService(buckets)
                const storageValues = [...latest.values()]
                    .map((bucket) => bucket.storageBytesMax)
                    .filter((value): value is number => value !== null)
                const replicaValues = [...latest.values()].map(
                    (bucket) => bucket.runningReplicasMax
                )
                const sampleCount = buckets.reduce(
                    (sum, bucket) => sum + bucket.sampleCount,
                    0
                )
                const cpuCoreSeconds = buckets.reduce(
                    (sum, bucket) => sum + bucket.cpuCoreSeconds,
                    0
                )
                const memoryByteSeconds = buckets.reduce(
                    (sum, bucket) => sum + bucket.memoryByteSeconds,
                    0
                )
                const egressBytes = buckets.reduce(
                    (sum, bucket) => sum + bucket.networkTxBytes,
                    0
                )

                return {
                    range: query.range,
                    resolution,
                    buckets,
                    totals: {
                        cpuHours: roundUsage(toCpuHours(cpuCoreSeconds)),
                        memoryGibHours: roundUsage(
                            toMemoryGibHours(memoryByteSeconds)
                        ),
                        egressBytes: roundUsage(egressBytes, 0),
                        storageBytes:
                            storageValues.length === 0
                                ? null
                                : roundUsage(
                                      storageValues.reduce(
                                          (sum, value) => sum + value,
                                          0
                                      ),
                                      0
                                  ),
                        runningReplicas:
                            replicaValues.length === 0
                                ? null
                                : replicaValues.reduce(
                                      (sum, value) => sum + value,
                                      0
                                  ),
                        reclaimedBytes,
                    },
                    sampleCount,
                    generatedAt: now.toISOString(),
                }
            })
        }
    }
}
