import { isRecord } from '@n0safe-labs/type-guards'

import type { DockerRuntimeActivityEntity } from '@deployer/contracts-entities'

/** Best human name for the resource an event is about. */
export function resolveResourceName(
    activity: DockerRuntimeActivityEntity
): string {
    const payload = isRecord(activity.payload) ? activity.payload : {}
    const candidates = [
        payload.containerName,
        payload.imageName,
        payload.repository,
        payload.networkName,
        payload.volumeName,
        payload.serviceName,
        payload.daemonName,
        payload.builderName,
        activity.actorId,
    ]
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim().length > 0)
            return candidate
    }
    return activity.source
}

/**
 * The reason an operator needs when a swarm workload will not come up. Swarm
 * events carry no state themselves; the server attaches the task error, and it
 * leads the row because it is the only actionable line.
 */
export function resolveSwarmTaskErrors(
    activity: DockerRuntimeActivityEntity
): string[] {
    return activity.swarmTasks
        .map((task) => task.error)
        .filter(
            (error): error is string =>
                typeof error === 'string' && error.trim().length > 0
        )
}

/** "2 of 3 tasks running" — the scale context a swarm event never carries. */
export function resolveSwarmSummary(
    activity: DockerRuntimeActivityEntity
): string | null {
    const service = activity.swarmService
    if (!service) return null
    return `${String(service.runningTasks)} of ${String(service.desiredTasks)} tasks running`
}
