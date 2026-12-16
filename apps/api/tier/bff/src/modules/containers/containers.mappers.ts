import type {
    ContainerConfig,
    ContainerMetricSample,
    ContainerTerminalEvent,
    ContainerTerminalHistory,
    ContainerTerminalHistoryEvent,
    ContainerTerminalStoredSession,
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

/** Runtime metric-history sample (Date instant) as the screen shape (ISO string). */
export function toMetricHistorySample(sample: {
    readonly at: Date | string
    readonly cpu: number
    readonly memory: number
    readonly networkRxKb: number
    readonly networkTxKb: number
    readonly ioReadKb: number
    readonly ioWriteKb: number
}): ContainerMetricSample {
    return {
        at: new Date(sample.at).toISOString(),
        cpu: sample.cpu,
        memory: sample.memory,
        networkRxKb: sample.networkRxKb,
        networkTxKb: sample.networkTxKb,
        ioReadKb: sample.ioReadKb,
        ioWriteKb: sample.ioWriteKb,
    }
}

/** BFF file-write body -> runtime filesystem write body (encoding passed through). */
export function toRuntimeFileWriteInput(input: {
    readonly containerId: string
    readonly path: string
    readonly content: string
    readonly createParents?: boolean | undefined
    readonly encoding?: 'utf8' | 'base64' | undefined
}) {
    return {
        containerId: input.containerId,
        path: input.path,
        content: input.content,
        ...(input.createParents === undefined
            ? {}
            : { createParents: input.createParents }),
        ...(input.encoding === undefined ? {} : { encoding: input.encoding }),
    }
}

export function toTerminalStoredSession(session: {
    readonly sessionId: string
    readonly containerId: string
    readonly nodeId: string | null
    readonly shell: string
    readonly user: string
    readonly workingDir: string
    readonly openedByUserId: string | null
    readonly openedAt: Date | string
    readonly closedAt: Date | string | null
    readonly closeReason: string | null
    readonly status: 'open' | 'closed'
    readonly latestSequence: number
}): ContainerTerminalStoredSession {
    return {
        sessionId: session.sessionId,
        containerId: session.containerId,
        nodeId: session.nodeId,
        shell: session.shell,
        user: session.user,
        workingDir: session.workingDir,
        openedByUserId: session.openedByUserId,
        openedAt: new Date(session.openedAt).toISOString(),
        closedAt:
            session.closedAt === null
                ? null
                : new Date(session.closedAt).toISOString(),
        closeReason: session.closeReason,
        status: session.status,
        latestSequence: session.latestSequence,
    }
}

export function toTerminalHistoryEvent(event: {
    readonly sequence: number
    readonly sessionId: string
    readonly timestamp: Date | string
    readonly type: 'output' | 'status' | 'error' | 'input' | 'exit'
    readonly data: string
    readonly truncated: boolean
    readonly exitCode: number | null
    readonly redacted: boolean
}): ContainerTerminalHistoryEvent {
    return {
        sequence: event.sequence,
        sessionId: event.sessionId,
        at: new Date(event.timestamp).toISOString(),
        type: event.type,
        data: event.data,
        truncated: event.truncated,
        exitCode: event.exitCode,
        redacted: event.redacted,
    }
}

export function toTerminalHistory(snapshot: {
    readonly sessionId: string
    readonly generatedAt: Date | string
    readonly closed: boolean
    readonly latestSequence: number
    readonly events: readonly Parameters<typeof toTerminalHistoryEvent>[0][]
}): ContainerTerminalHistory {
    return {
        sessionId: snapshot.sessionId,
        generatedAt: new Date(snapshot.generatedAt).toISOString(),
        closed: snapshot.closed,
        latestSequence: snapshot.latestSequence,
        events: snapshot.events.map(toTerminalHistoryEvent),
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
