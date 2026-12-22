export const HARDWARE_TELEMETRY_SCHEMA_VERSION = 1 as const
export const HARDWARE_TELEMETRY_SOURCE = 'node-agent' as const
export const HARDWARE_TELEMETRY_MAX_PAYLOAD_BYTES = 262_144
export const HARDWARE_TELEMETRY_MAX_REDACTED_FIELDS = 64
export const HARDWARE_TELEMETRY_INTERVAL_MS = 5 * 60 * 1000

export type HardwareTelemetryCpu = {
    readonly model: string | null
    readonly logicalCount: number | null
    readonly physicalCount: number | null
    readonly unavailableReason: string | null
}

export type HardwareTelemetryMemory = {
    readonly totalBytes: number | null
    readonly availableBytes: number | null
    readonly unavailableReason: string | null
}

export type HardwareTelemetryDiskDevice = {
    readonly device: string
    readonly mountPoint: string
    readonly filesystem: string | null
    readonly totalBytes: number | null
    readonly availableBytes: number | null
    readonly usedBytes: number | null
}

export type HardwareTelemetryDisks = {
    readonly devices: readonly HardwareTelemetryDiskDevice[]
    readonly totalBytes: number | null
    readonly availableBytes: number | null
    readonly unavailableReason: string | null
}

export type HardwareTelemetryOs = {
    readonly name: string | null
    readonly version: string | null
    readonly kernel: string | null
    readonly arch: string | null
    readonly unavailableReason: string | null
}

export type HardwareTelemetryGpuDevice = {
    readonly index: number
    readonly name: string | null
    readonly memoryTotalBytes: number | null
}

export type HardwareTelemetryGpus = {
    readonly available: boolean
    readonly reason: string | null
    readonly devices: readonly HardwareTelemetryGpuDevice[]
}

export type HardwareTelemetryNetworkInterface = {
    readonly name: string
    readonly addresses: readonly string[]
    readonly mac: string | null
    readonly internal: boolean
    readonly up: boolean | null
}

export type HardwareTelemetryNetwork = {
    readonly interfaces: readonly HardwareTelemetryNetworkInterface[]
    readonly unavailableReason: string | null
}

export type HardwareTelemetryFacts = {
    readonly cpu: HardwareTelemetryCpu
    readonly memory: HardwareTelemetryMemory
    readonly disks: HardwareTelemetryDisks
    readonly os: HardwareTelemetryOs
    readonly gpus: HardwareTelemetryGpus
    readonly network: HardwareTelemetryNetwork
    readonly redactedFields: readonly string[]
}

/** Facts plus the metadata the publisher stamps from trusted identity/clock. */
export type HardwareTelemetryPayload = HardwareTelemetryFacts & {
    readonly schemaVersion: typeof HARDWARE_TELEMETRY_SCHEMA_VERSION
    readonly source: typeof HARDWARE_TELEMETRY_SOURCE
    readonly nodeId: string
    readonly agentVersion: string
    readonly collectedAt: string
}

export type HardwareTelemetryIdentityValue = {
    readonly nodeId: string
    readonly organizationId: string
    readonly agentVersion: string
    readonly endpoint: string
}
