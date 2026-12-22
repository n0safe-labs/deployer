/**
 * Pure presentation model for node-agent hardware/telemetry inventory.
 *
 * Mirrors the fleet/BFF read shape locally (the dashboard does not import the
 * contracts package). Missing, invalid or expired data is `unknown`; stale
 * snapshots keep their facts but are marked stale with age/reason; only a
 * valid in-window snapshot is `fresh`. Unknown/stale never display as healthy.
 */

import { formatBytes } from './node-facts-model'

export interface NodeTelemetryCpuView {
    model: string | null
    logicalCount: number | null
    physicalCount: number | null
    unavailableReason: string | null
}

export interface NodeTelemetryMemoryView {
    totalBytes: number | null
    availableBytes: number | null
    unavailableReason: string | null
}

export interface NodeTelemetryDiskDeviceView {
    device: string
    mountPoint: string
    filesystem: string | null
    totalBytes: number | null
    availableBytes: number | null
    usedBytes: number | null
}

export interface NodeTelemetryDisksView {
    devices: NodeTelemetryDiskDeviceView[]
    totalBytes: number | null
    availableBytes: number | null
    unavailableReason: string | null
}

export interface NodeTelemetryOsView {
    name: string | null
    version: string | null
    kernel: string | null
    arch: string | null
    unavailableReason: string | null
}

export interface NodeTelemetryGpuDeviceView {
    index: number
    name: string | null
    memoryTotalBytes: number | null
}

export interface NodeTelemetryGpusView {
    available: boolean
    reason: string | null
    devices: NodeTelemetryGpuDeviceView[]
}

export interface NodeTelemetryNetworkInterfaceView {
    name: string
    addresses: string[]
    mac: string | null
    internal: boolean
    up: boolean | null
}

export interface NodeTelemetryNetworkView {
    interfaces: NodeTelemetryNetworkInterfaceView[]
    unavailableReason: string | null
}

export interface NodeTelemetrySnapshotView {
    id: string
    nodeId: string
    source: 'node-agent'
    schemaVersion: number
    agentVersion: string
    agentIdentity: string
    collectedAt: string
    receivedAt: string
    staleAfter: string
    expiresAt: string
    payloadHash: string
    payloadBytes: number
    cpu: NodeTelemetryCpuView
    memory: NodeTelemetryMemoryView
    disks: NodeTelemetryDisksView
    os: NodeTelemetryOsView
    gpus: NodeTelemetryGpusView
    network: NodeTelemetryNetworkView
    redactedFields: string[]
}

export interface NodeTelemetrySourceAgentView {
    identity: string
    version: string
    source: 'node-agent'
}

export interface NodeTelemetryReadView {
    nodeId: string
    availability: 'inventory' | 'unknown'
    freshness: 'fresh' | 'stale' | 'unknown'
    staleReason: string | null
    observedAt: string | null
    receivedAt: string | null
    staleAfter: string | null
    expiresAt: string | null
    sourceAgent: NodeTelemetrySourceAgentView | null
    snapshot: NodeTelemetrySnapshotView | null
    redactedFields: string[]
}

export type NodeTelemetryPanelStateName = 'unknown' | 'stale' | 'fresh'

export type NodeTelemetryTone = 'live' | 'fault' | 'idle'

/**
 * Status tone for a panel state: only a fresh snapshot is live; stale is a
 * fault-toned warning and unknown is idle. Unknown and stale are never live.
 */
export function nodeTelemetryTone(
    state: NodeTelemetryPanelStateName
): NodeTelemetryTone {
    if (state === 'fresh') return 'live'
    if (state === 'stale') return 'fault'
    return 'idle'
}

export interface NodeTelemetryFactRow {
    key: string
    label: string
    value: string | null
    unknownReason: string | null
}

export interface NodeTelemetryPanelState {
    state: NodeTelemetryPanelStateName
    availability: 'inventory' | 'unknown'
    freshness: 'fresh' | 'stale' | 'unknown'
    headline: string
    /** Unknown/stale explanation; null only for a fresh panel. */
    reason: string | null
    /** Human age of the last observation for stale panels. */
    ageLabel: string | null
    observedAt: string | null
    receivedAt: string | null
    source: NodeTelemetrySourceAgentView | null
    snapshot: NodeTelemetrySnapshotView | null
    redactedFields: string[]
    facts: NodeTelemetryFactRow[]
}

const UNKNOWN_HEADLINE = 'Telemetry unknown'
const STALE_HEADLINE = 'Telemetry stale'
const FRESH_HEADLINE = 'Latest hardware inventory'
const NO_DATA_REASON =
    'No hardware telemetry inventory has been reported by the node agent yet.'

export function formatTelemetryAge(ms: number): string {
    const absolute = Math.max(0, Math.abs(ms))
    const seconds = Math.floor(absolute / 1000)
    if (seconds < 60) return `${String(seconds)}s`
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return `${String(minutes)}m`
    const hours = Math.floor(minutes / 60)
    const remainderMinutes = minutes % 60
    if (hours < 24) {
        return remainderMinutes === 0
            ? `${String(hours)}h`
            : `${String(hours)}h ${String(remainderMinutes)}m`
    }
    const days = Math.floor(hours / 24)
    const remainderHours = hours % 24
    return remainderHours === 0
        ? `${String(days)}d`
        : `${String(days)}d ${String(remainderHours)}h`
}

function row(
    key: string,
    label: string,
    value: string | null,
    fallbackReason: string
): NodeTelemetryFactRow {
    return {
        key,
        label,
        value: value === null || value.trim() === '' ? null : value,
        unknownReason:
            value === null || value.trim() === '' ? fallbackReason : null,
    }
}

export function nodeTelemetryFacts(
    snapshot: NodeTelemetrySnapshotView
): NodeTelemetryFactRow[] {
    const cpuParts = [
        snapshot.cpu.model,
        snapshot.cpu.logicalCount === null
            ? null
            : `${String(snapshot.cpu.logicalCount)} logical`,
        snapshot.cpu.physicalCount === null
            ? null
            : `${String(snapshot.cpu.physicalCount)} physical`,
    ].filter((entry): entry is string => entry !== null)
    const cpuFallback =
        snapshot.cpu.unavailableReason ?? 'CPU facts were not reported.'

    const totalMemory = formatBytes(snapshot.memory.totalBytes)
    const availableMemory = formatBytes(snapshot.memory.availableBytes)
    const memoryFallback =
        snapshot.memory.unavailableReason ?? 'Memory facts were not reported.'

    const diskTotal = formatBytes(snapshot.disks.totalBytes)
    const diskAvailable = formatBytes(snapshot.disks.availableBytes)
    const diskSummary =
        diskTotal === null
            ? null
            : `${String(snapshot.disks.devices.length)} filesystem(s) · ${diskTotal} total · ${diskAvailable ?? 'available unknown'}`
    const diskDevices =
        snapshot.disks.devices.length === 0
            ? null
            : snapshot.disks.devices
                  .slice(0, 16)
                  .map((device) => {
                      const usage = formatBytes(device.usedBytes)
                      const filesystem = device.filesystem ?? 'fs unknown'
                      return `${device.mountPoint} (${filesystem}) ${usage === null ? 'usage unknown' : `${usage} used`}`
                  })
                  .join('; ')
    const diskFallback =
        snapshot.disks.unavailableReason ?? 'Disk facts were not reported.'

    const osName = [snapshot.os.name, snapshot.os.version]
        .filter((entry): entry is string => entry !== null)
        .join(' ')
    const osFallback =
        snapshot.os.unavailableReason ?? 'OS facts were not reported.'

    const gpuReason = snapshot.gpus.available
        ? (snapshot.gpus.reason ?? 'GPU facts were not reported.')
        : (snapshot.gpus.reason ?? 'GPU facts are unavailable on this host.')
    const gpuValue =
        snapshot.gpus.available && snapshot.gpus.devices.length > 0
            ? snapshot.gpus.devices
                  .slice(0, 16)
                  .map((device) => {
                      const name = device.name ?? `GPU ${String(device.index)}`
                      const memory = formatBytes(device.memoryTotalBytes)
                      return memory === null ? name : `${name} (${memory})`
                  })
                  .join('; ')
            : null

    const networkValue =
        snapshot.network.interfaces.length === 0
            ? null
            : snapshot.network.interfaces
                  .slice(0, 32)
                  .map((iface) => {
                      const addresses =
                          iface.addresses.length === 0
                              ? 'no addresses'
                              : iface.addresses.slice(0, 16).join(', ')
                      return `${iface.name}: ${addresses}`
                  })
                  .join('; ')
    const networkFallback =
        snapshot.network.unavailableReason ??
        'Network interface facts were not reported.'

    return [
        row('os', 'OS', osName === '' ? null : osName, osFallback),
        row(
            'kernel',
            'Kernel',
            snapshot.os.kernel,
            snapshot.os.unavailableReason ?? 'Kernel facts were not reported.'
        ),
        row(
            'arch',
            'Architecture',
            snapshot.os.arch,
            snapshot.os.unavailableReason ??
                'Architecture facts were not reported.'
        ),
        row('cpu', 'CPU', cpuParts.join(' · '), cpuFallback),
        row(
            'memoryTotal',
            'Memory total',
            totalMemory,
            snapshot.memory.unavailableReason ??
                'Memory total was not reported.'
        ),
        row(
            'memoryAvailable',
            'Memory available',
            availableMemory,
            snapshot.memory.unavailableReason ??
                'Available memory was not reported.'
        ),
        row(
            'disks',
            'Disks',
            diskSummary,
            snapshot.disks.unavailableReason ?? diskFallback
        ),
        row('filesystems', 'Filesystems', diskDevices, diskFallback),
        row('gpus', 'GPUs', gpuValue, gpuReason),
        row('network', 'Network', networkValue, networkFallback),
    ]
}

function sourceOf(
    input: NodeTelemetryReadView | null | undefined
): NodeTelemetrySourceAgentView | null {
    if (input == null) return null
    if (input.sourceAgent !== null) return input.sourceAgent
    if (input.snapshot === null) return null
    return {
        identity: input.snapshot.agentIdentity,
        version: input.snapshot.agentVersion,
        source: input.snapshot.source,
    }
}

function isFreshView(
    input: NodeTelemetryReadView
): input is NodeTelemetryReadView & { snapshot: NodeTelemetrySnapshotView } {
    return (
        input.availability === 'inventory' &&
        input.freshness === 'fresh' &&
        input.snapshot !== null
    )
}

/**
 * Map one node telemetry read to panel state. `now` is injectable for stable
 * stale-age display and tests.
 */
export function nodeTelemetryPanelState(
    input: NodeTelemetryReadView | null | undefined,
    now: number | string | Date = Date.now()
): NodeTelemetryPanelState {
    const nowMs =
        typeof now === 'number'
            ? now
            : now instanceof Date
              ? now.getTime()
              : Date.parse(now)

    if (input == null) {
        return {
            state: 'unknown',
            availability: 'unknown',
            freshness: 'unknown',
            headline: UNKNOWN_HEADLINE,
            reason: NO_DATA_REASON,
            ageLabel: null,
            observedAt: null,
            receivedAt: null,
            source: null,
            snapshot: null,
            redactedFields: [],
            facts: [],
        }
    }

    const source = sourceOf(input)
    const redactedFields = [...input.redactedFields]

    if (
        input.availability !== 'inventory' ||
        input.freshness === 'unknown' ||
        input.snapshot === null
    ) {
        return {
            state: 'unknown',
            availability: 'unknown',
            freshness: 'unknown',
            headline: UNKNOWN_HEADLINE,
            reason:
                input.staleReason ??
                'No valid hardware telemetry snapshot is available.',
            ageLabel: null,
            observedAt: null,
            receivedAt: null,
            source: null,
            snapshot: null,
            redactedFields,
            facts: [],
        }
    }

    const snapshot = input.snapshot
    const facts = nodeTelemetryFacts(snapshot)

    if (input.freshness === 'stale') {
        const observedMs =
            Date.parse(input.observedAt ?? snapshot.collectedAt) ||
            Date.parse(input.receivedAt ?? snapshot.receivedAt)
        const ageLabel = Number.isFinite(observedMs)
            ? formatTelemetryAge(nowMs - observedMs)
            : null
        return {
            state: 'stale',
            availability: 'inventory',
            freshness: 'stale',
            headline: STALE_HEADLINE,
            reason:
                input.staleReason ??
                'The last telemetry snapshot is older than the freshness window.',
            ageLabel,
            observedAt: input.observedAt ?? snapshot.collectedAt,
            receivedAt: input.receivedAt ?? snapshot.receivedAt,
            source,
            snapshot,
            redactedFields,
            facts,
        }
    }

    if (isFreshView(input)) {
        return {
            state: 'fresh',
            availability: 'inventory',
            freshness: 'fresh',
            headline: FRESH_HEADLINE,
            reason: null,
            ageLabel: null,
            observedAt: input.observedAt ?? input.snapshot.collectedAt,
            receivedAt: input.receivedAt ?? input.snapshot.receivedAt,
            source,
            snapshot: input.snapshot,
            redactedFields,
            facts,
        }
    }

    return {
        state: 'unknown',
        availability: 'unknown',
        freshness: 'unknown',
        headline: UNKNOWN_HEADLINE,
        reason:
            input.staleReason ??
            'The telemetry snapshot state could not be determined.',
        ageLabel: null,
        observedAt: null,
        receivedAt: null,
        source: null,
        snapshot: null,
        redactedFields,
        facts: [],
    }
}
