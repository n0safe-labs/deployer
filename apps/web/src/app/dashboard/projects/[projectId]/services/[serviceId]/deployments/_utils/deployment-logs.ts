import type { DeploymentLog } from '@deployer/contracts-entities'

/**
 * Merge the REST history with the streamed `logAppended` events.
 *
 * The stream replays recent events on subscribe, so the same log id can arrive
 * twice. Deduplicate by id and order by timestamp — a stream event that lands
 * before the history response must still render in time order.
 */
export function mergeDeploymentLogs(
    history: readonly DeploymentLog[],
    streamed: readonly DeploymentLog[]
): DeploymentLog[] {
    const byId = new Map<string, DeploymentLog>()
    for (const log of history) byId.set(log.id, log)
    for (const log of streamed) byId.set(log.id, log)
    return [...byId.values()].sort(
        (left, right) =>
            new Date(left.timestamp).getTime() -
            new Date(right.timestamp).getTime()
    )
}

/** The log lines carried by `logAppended` events, in arrival order. */
export function streamedLogs(
    events: readonly { type: string; log?: DeploymentLog }[]
): DeploymentLog[] {
    return events.flatMap((event) =>
        event.type === 'logAppended' && event.log ? [event.log] : []
    )
}

/** The newest `statusChanged` status, or the last one the page already knew. */
export function streamedStatus(
    events: readonly { type: string; status?: string }[],
    fallback: string
): string {
    let status = fallback
    for (const event of events) {
        if (event.type === 'statusChanged' && event.status) {
            status = event.status
        }
    }
    return status
}
