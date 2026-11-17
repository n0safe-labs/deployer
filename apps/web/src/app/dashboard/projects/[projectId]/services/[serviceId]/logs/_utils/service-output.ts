export interface ServiceContainerLite {
    id: string
    name: string
    status: string
    updatedAt: string
}

export interface ServiceDeploymentLite {
    id: string
    status: string
    updatedAt: string
}

export type ServiceOutputState =
    | 'not-started'
    | 'deployment-only'
    | 'node-unreachable'
    | 'previous-container'
    | 'live'

/**
 * Which honest state the output pane is in.
 *
 * - `not-started`: neither a container nor a deployment exists for this service.
 * - `deployment-only`: a deployment exists but no container was created — only
 *   its build/deploy log can be read.
 * - `node-unreachable`: the Docker list failed, so silence is not "no output".
 * - `previous-container`: containers exist but none runs; the snapshot is history.
 * - `live`: at least one replica is running and can be streamed.
 */
export function serviceOutputState(input: {
    containerCount: number
    runningCount: number
    hasDeployment: boolean
    listFailed: boolean
}): ServiceOutputState {
    if (input.listFailed) return 'node-unreachable'
    if (input.containerCount === 0)
        return input.hasDeployment ? 'deployment-only' : 'not-started'
    if (input.runningCount === 0) return 'previous-container'
    return 'live'
}

/** The newest container, preferring a running one; ties break by name. */
export function preferredContainer<T extends ServiceContainerLite>(
    containers: readonly T[]
): T | null {
    return (
        [...containers].sort((left, right) => {
            const leftRunning = left.status === 'running' ? 1 : 0
            const rightRunning = right.status === 'running' ? 1 : 0
            if (leftRunning !== rightRunning) return rightRunning - leftRunning
            return (
                new Date(right.updatedAt).getTime() -
                new Date(left.updatedAt).getTime()
            )
        })[0] ?? null
    )
}

/** The newest deployment (the one whose build/deploy output is relevant). */
export function latestDeployment<T extends ServiceDeploymentLite>(
    deployments: readonly T[]
): T | null {
    return (
        [...deployments].sort(
            (left, right) =>
                new Date(right.updatedAt).getTime() -
                new Date(left.updatedAt).getTime()
        )[0] ?? null
    )
}
