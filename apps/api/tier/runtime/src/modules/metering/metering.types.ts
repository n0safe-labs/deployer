/** The shape a sample and a rollup share, independent of Drizzle or the engine. */
export type MeteringResolution = 'hour' | 'day'

export type MeteringSample = {
    sampledAt: Date
    projectId: string
    serviceId: string
    environment: string
    nodeId: string | null
    cpuCoreSeconds: number
    memoryByteSeconds: number
    networkRxBytes: number
    networkTxBytes: number
    blockReadBytes: number
    blockWriteBytes: number
    runningReplicas: number
    hostDiskUsedBytes: number | null
    hostDiskTotalBytes: number | null
    storageBytes: number | null
    source: string
}

export type MeteringRollup = {
    resolution: MeteringResolution
    bucketStart: Date
    bucketEnd: Date
    projectId: string
    serviceId: string
    environment: string
    cpuCoreSeconds: number
    memoryByteSeconds: number
    networkRxBytes: number
    networkTxBytes: number
    blockReadBytes: number
    blockWriteBytes: number
    runningReplicasMax: number
    sampleCount: number
    storageBytesMax: number | null
    hostDiskUsedBytesMax: number | null
    hostDiskTotalBytesMax: number | null
}

/** A rollup joined with the labels a screen shows. */
export type MeteringRollupRead = MeteringRollup & {
    projectName: string | null
    serviceName: string | null
}

export type MeteringReadInput = {
    from: Date
    to: Date
    resolution: MeteringResolution
    projectId?: string | undefined
}

/**
 * The persistence surface the collector and the read side need, so a spec can
 * fake it without a database and the arithmetic tests stay pure.
 */
export type MeteringRepositoryShape = {
    readonly recordSamples: (
        samples: readonly MeteringSample[]
    ) => Promise<number>
    readonly listSamples: (
        from: Date,
        to: Date
    ) => Promise<readonly MeteringSample[]>
    readonly upsertRollups: (
        rollups: readonly MeteringRollup[]
    ) => Promise<number>
    readonly listRollups: (
        input: MeteringReadInput
    ) => Promise<readonly MeteringRollupRead[]>
    readonly deleteSamplesBefore: (cutoff: Date) => Promise<number>
    readonly deleteRollupsBefore: (
        resolution: MeteringResolution,
        cutoff: Date
    ) => Promise<number>
    /**
     * The project's measured storage right now: the latest value per
     * service/environment summed. Null when no sample measured it.
     */
    readonly getProjectStorageBytes: (
        projectId: string
    ) => Promise<number | null>
    /** Cumulative bytes the registry blob GC has reclaimed. */
    readonly getRegistryReclaimedBytes: () => Promise<number>
}

export const METERING_SAMPLE_INTERVAL_MS = 60_000
export const METERING_RETENTION_DAYS = 7
export const METERING_DAILY_RETENTION_DAYS = 90
