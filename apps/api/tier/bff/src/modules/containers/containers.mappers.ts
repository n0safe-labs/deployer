import type {
    ContainerConfig,
    ContainerMetricSample,
    ContainerTerminalEvent,
} from '@deployer/bff-contracts'
import type {
    DockerContainerInspectDetail,
    DockerRuntimeEvent,
} from '@deployer/contracts-entities'

/**
 * Pure projections from the runtime's payloads to the container screen's shapes. The clock is
 * never read here: every instant comes from the runtime payload, so a sample is stamped when the
 * engine took it, not when the browser happened to receive it.
 */

export function toContainerConfig(
    detail: DockerContainerInspectDetail
): ContainerConfig {
    return {
        command: detail.runtimeConfig.command,
        entrypoint: detail.runtimeConfig.entrypoint,
        user: detail.runtimeConfig.user,
        workingDir: detail.runtimeConfig.workingDir,
        restartPolicy: detail.runtimeConfig.restartPolicy,
        privileged: detail.runtimeConfig.privileged,
        readOnlyRootFs: detail.runtimeConfig.readOnlyRootFs,
        networks: detail.networkConfig.map((network) => ({
            name: network.name,
            ipv4: network.ipv4,
            ipv6: network.ipv6,
            gateway: network.gateway,
            aliases: network.aliases,
        })),
        mounts: detail.mounts.map((mount) => ({
            type: mount.type,
            source: mount.source,
            target: mount.target,
            readOnly: mount.readOnly,
            mode: mount.mode,
        })),
        labels: detail.composeConfig?.labels ?? {},
    }
}

/** One `container/metrics` runtime event, or `null` for every other event on the stream. */
export function toMetricSample(
    event: DockerRuntimeEvent
): ContainerMetricSample | null {
    if (event.source !== 'container' || event.action !== 'metrics') {
        return null
    }
    const metrics = event.payload.metrics
    if (metrics === undefined || metrics === null) {
        return null
    }
    return {
        at: metrics.at,
        cpu: metrics.cpu,
        memory: metrics.memory,
        networkRxKb: metrics.networkRxKb,
        networkTxKb: metrics.networkTxKb,
        ioReadKb: metrics.ioReadKb,
        ioWriteKb: metrics.ioWriteKb,
    }
}

export function toTerminalEvent(event: {
    readonly sessionId: string
    readonly timestamp: Date
    readonly type: 'output' | 'status' | 'error'
    readonly data: string
}): ContainerTerminalEvent {
    return {
        sessionId: event.sessionId,
        at: new Date(event.timestamp).toISOString(),
        type: event.type,
        data: event.data,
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
