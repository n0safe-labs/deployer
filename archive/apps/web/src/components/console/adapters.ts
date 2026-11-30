/**
 * Producers → `LogLine` adapters.
 *
 * Three mounts feed this console: a container stream, a deployment run's paged
 * history + stream, and a service-scoped replica (a container the service owns).
 * Activity events are NOT logs: they are discrete records with severity, status
 * and object refs, and they render in `EventTable`, never here.
 *
 * These are pure mappers. Memoise them at the mount (`useMemo`) so line objects
 * stay stable across renders and the console's `WeakMap` parse memo hits.
 */
import type {
    DeploymentLog,
    DockerContainerLogEntry,
} from '@deployer/contracts-entities'

import { levelFrom, type LogLine } from './log-line'

export interface ContainerScope {
    containerId: string
}

export interface ServiceReplicaScope extends ContainerScope {
    serviceId: string
}

/** Container stream (`docker.containers.streams.logs`). */
export function toContainerLogLines(
    entries: readonly DockerContainerLogEntry[],
    scope: ContainerScope
): LogLine[] {
    return entries.map((entry) => ({
        id: `${scope.containerId}:${entry.id}`,
        at: entry.timestamp,
        level: levelFrom(entry.level),
        message: entry.message,
        stream: entry.stream,
        raw: entry.message,
    }))
}

/**
 * Service Logs tab: the same container stream, scoped by service so two replicas
 * of the same image never share ids when the tab switches between them.
 */
export function toServiceReplicaLogLines(
    entries: readonly DockerContainerLogEntry[],
    scope: ServiceReplicaScope
): LogLine[] {
    return entries.map((entry) => ({
        id: `${scope.serviceId}:${scope.containerId}:${entry.id}`,
        at: entry.timestamp,
        level: levelFrom(entry.level),
        message: entry.message,
        stream: entry.stream,
        raw: entry.message,
    }))
}

/**
 * Deployment run output (`deployment.getLogs` + `deployment.stream`). The run DTO
 * carries a phase and no stream; the phase is prefixed so a finished run still
 * reads correctly when its history is copied out of the console.
 */
export function toDeploymentLogLines(
    logs: readonly DeploymentLog[]
): LogLine[] {
    return logs.map((log) => ({
        id: log.id,
        at: log.timestamp,
        level: levelFrom(log.level),
        message: log.phase ? `[${log.phase}] ${log.message}` : log.message,
        raw: log.message,
    }))
}
