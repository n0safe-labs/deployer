import type {
    ServiceObservabilityContainer,
    ServiceObservabilityLogLine,
    ServiceObservabilityMetricSample,
    ServiceObservabilitySample,
} from '@deployer/bff-contracts'
import type {
    DockerContainer,
    DockerContainerLogEntry,
    DockerRuntimeEvent,
} from '@deployer/contracts-entities'

/**
 * Pure projections from the runtime's payloads to the observability screens' shapes.
 *
 * The clock is never read here: every instant comes from the engine's payload, so a line or a
 * sample is stamped when the engine produced it, not when the browser happened to receive it.
 */

/** The inventory fields the tabs use; the list item is the entity without `relations`. */
export type ObservabilityContainerSource = Pick<
    DockerContainer,
    'id' | 'name' | 'status' | 'health' | 'restartCount' | 'startedAt'
>

export function toObservabilityContainer(
    source: ObservabilityContainerSource
): ServiceObservabilityContainer {
    return {
        id: source.id,
        name: source.name,
        status: source.status,
        health: source.health,
        restartCount: source.restartCount,
        startedAt: source.startedAt,
    }
}

/** One runtime log entry, attributed to the container that wrote it. */
export function toLogLine(
    container: ObservabilityContainerSource,
    entry: DockerContainerLogEntry
): ServiceObservabilityLogLine {
    return {
        id: `${container.id}:${entry.id}`,
        containerId: container.id,
        containerName: container.name,
        nodeId: null,
        nodeName: null,
        at: entry.timestamp,
        stream: entry.stream,
        level: entry.level,
        text: entry.message,
    }
}

/** One persisted store line, with its node attribution resolved by the BFF. */
export function toPersistedLogLine(
    line: {
        readonly id: string
        readonly containerId: string
        readonly containerName: string
        readonly nodeId: string | null
        readonly occurredAt: string
        readonly stream: 'stdout' | 'stderr'
        readonly level: 'info' | 'warn' | 'error'
        readonly message: string
    },
    nodeName: string | null
): ServiceObservabilityLogLine {
    return {
        id: `${line.containerId}:${line.id}`,
        containerId: line.containerId,
        containerName: line.containerName,
        nodeId: line.nodeId,
        nodeName: line.nodeId === null ? null : nodeName,
        at: line.occurredAt,
        stream: line.stream,
        level: line.level,
        text: line.message,
    }
}

/**
 * One `container/metrics` event, or `null` for every other event on the feed.
 *
 * The name is resolved from the read's container list first, so a payload that omits it (or
 * carries only an id) still renders a name the operator recognises.
 */
export function toLiveMetricSample(
    names: ReadonlyMap<string, string>,
    event: DockerRuntimeEvent
): ServiceObservabilityMetricSample | null {
    if (event.source !== 'container' || event.action !== 'metrics') {
        return null
    }
    const metrics = event.payload.metrics
    const containerId = event.payload.containerId
    if (metrics === undefined || metrics === null || containerId === null) {
        return null
    }
    return {
        containerId,
        containerName:
            names.get(containerId) ??
            event.payload.containerName ??
            containerId,
        at: metrics.at,
        cpu: metrics.cpu,
        memory: metrics.memory,
        networkRxKb: metrics.networkRxKb,
        networkTxKb: metrics.networkTxKb,
        ioReadKb: metrics.ioReadKb,
        ioWriteKb: metrics.ioWriteKb,
    }
}

/** The sample fields alone, for a container's slot in the metrics payload. */
export function toSample(
    sample: ServiceObservabilityMetricSample
): ServiceObservabilitySample {
    return {
        at: sample.at,
        cpu: sample.cpu,
        memory: sample.memory,
        networkRxKb: sample.networkRxKb,
        networkTxKb: sample.networkTxKb,
        ioReadKb: sample.ioReadKb,
        ioWriteKb: sample.ioWriteKb,
    }
}

/**
 * The screen's one-number view of the current window: CPU and throughput summed across
 * containers, memory as the mean share (summing per-container percentages would exceed 100 %
 * for reasons that have nothing to do with the service). `null` when nothing was sampled.
 */
export function aggregateSamples(
    samples: Iterable<ServiceObservabilitySample>
): ServiceObservabilitySample | null {
    let count = 0
    let cpu = 0
    let memory = 0
    let networkRxKb = 0
    let networkTxKb = 0
    let ioReadKb = 0
    let ioWriteKb = 0
    let at = ''

    for (const sample of samples) {
        count += 1
        cpu += sample.cpu
        memory += sample.memory
        networkRxKb += sample.networkRxKb
        networkTxKb += sample.networkTxKb
        ioReadKb += sample.ioReadKb
        ioWriteKb += sample.ioWriteKb
        if (sample.at > at) at = sample.at
    }

    if (count === 0) return null
    return {
        at,
        cpu,
        memory: memory / count,
        networkRxKb,
        networkTxKb,
        ioReadKb,
        ioWriteKb,
    }
}

/** A refusal is a different answer from an unavailable source, so the two lists stay apart. */
export function isDenial(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) {
        return false
    }
    const code = (error as { readonly code?: unknown }).code
    return code === 'FORBIDDEN' || code === 'UNAUTHORIZED'
}
