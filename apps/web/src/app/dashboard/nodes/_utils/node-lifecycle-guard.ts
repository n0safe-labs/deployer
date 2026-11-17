/**
 * What a node lifecycle action does to the manager count, and when it must be
 * refused. Pure so the quorum arithmetic is tested.
 */

/** Swarm (Raft) needs a majority of managers reachable to accept any change. */
export function quorumInfo(managers: number): {
    majority: number
    tolerated: number
} {
    if (managers <= 0) return { majority: 0, tolerated: 0 }
    const majority = Math.floor(managers / 2) + 1
    return { majority, tolerated: managers - majority }
}

export type NodeLifecycleAction =
    | 'drain'
    | 'pause'
    | 'activate'
    | 'promote'
    | 'demote'
    | 'remove'

export interface LifecycleNode {
    nodeId: string
    hostname: string
    swarmRole: 'manager' | 'worker' | 'none'
    availability: 'active' | 'pause' | 'drain'
    isMaster: boolean
}

const TERMINAL_TASK_STATES = new Set([
    'complete',
    'failed',
    'shutdown',
    'rejected',
    'remove',
    'orphaned',
])

/**
 * Tasks that would have to move off a node. A task the engine has already
 * finished is not affected by draining or removing the node.
 */
export function movingTaskCount(
    tasks: readonly { state: string; desiredState?: string }[]
): number {
    return tasks.filter(
        (task) =>
            !TERMINAL_TASK_STATES.has(task.state) &&
            (task.desiredState === undefined || task.desiredState === 'running')
    ).length
}

export interface ManagerImpact {
    before: number
    after: number
    majorityBefore: number
    majorityAfter: number
}

export function managerImpact(
    action: NodeLifecycleAction,
    node: LifecycleNode,
    all: readonly LifecycleNode[]
): ManagerImpact {
    const before = all.filter((n) => n.swarmRole === 'manager').length
    const delta =
        action === 'promote' && node.swarmRole === 'worker'
            ? 1
            : (action === 'demote' || action === 'remove') &&
                node.swarmRole === 'manager'
              ? -1
              : 0
    const after = before + delta
    return {
        before,
        after,
        majorityBefore: quorumInfo(before).majority,
        majorityAfter: quorumInfo(after).majority,
    }
}

export interface LifecycleConfirmation {
    title: string
    consequence: string
    confirmLabel: string
    /** Refused in the UI: the action would leave the cluster without a manager. */
    blocked: boolean
    /** Removing a node requires the operator to type its name. */
    requiresTypedName: boolean
}

function nodeName(node: LifecycleNode): string {
    return node.hostname || node.nodeId.slice(0, 12)
}

export function lifecycleConfirmation(
    action: NodeLifecycleAction,
    node: LifecycleNode,
    all: readonly LifecycleNode[],
    movingTasks: number
): LifecycleConfirmation {
    const name = nodeName(node)
    const impact = managerImpact(action, node, all)
    const managers = `Managers ${String(impact.before)} → ${String(impact.after)}; a majority (${String(impact.majorityAfter)}) must stay reachable to change the cluster.`
    const tasks =
        movingTasks === 0
            ? 'No running task is scheduled here.'
            : `${String(movingTasks)} running ${movingTasks === 1 ? 'task' : 'tasks'} will move to another node.`
    const base = { blocked: false, requiresTypedName: false }

    switch (action) {
        case 'drain':
            return {
                ...base,
                title: `Drain ${name}?`,
                consequence: `The node stops receiving new tasks and its current tasks are rescheduled. It keeps its place in the cluster. ${tasks} ${managers}`,
                confirmLabel: 'Drain node',
            }
        case 'pause':
            return {
                ...base,
                title: `Pause ${name}?`,
                consequence: `Existing tasks stay where they are; new tasks are not scheduled on this node until it is activated. ${managers}`,
                confirmLabel: 'Pause scheduling',
            }
        case 'activate':
            return {
                ...base,
                title: `Activate ${name}?`,
                consequence: `The node accepts new tasks again. ${managers}`,
                confirmLabel: 'Activate node',
            }
        case 'promote':
            return {
                ...base,
                title: `Promote ${name} to manager?`,
                consequence: `The node joins the Raft quorum and holds cluster state. ${managers}`,
                confirmLabel: 'Promote to manager',
            }
        case 'demote':
            return {
                ...base,
                title: `Demote ${name} to worker?`,
                consequence: `The node stops taking part in the control plane. ${managers}${node.isMaster ? ' It is the controlling master, so a new master will be elected.' : ''}`,
                confirmLabel: 'Demote to worker',
                blocked: impact.after < 1,
            }
        case 'remove':
            return {
                ...base,
                title: `Remove ${name} from the cluster?`,
                consequence: `The API drains the node, demotes it when needed, then removes it from the Swarm. ${tasks} ${managers}`,
                confirmLabel: 'Remove node',
                requiresTypedName: true,
                blocked: impact.after < 1 || movingTasks > 0,
            }
        default: {
            const neverAction: never = action
            throw new Error(`Unhandled node action: ${String(neverAction)}`)
        }
    }
}

/** The sentence shown when the dialog refuses rather than asking. */
export function refusalReason(
    action: NodeLifecycleAction,
    confirmation: LifecycleConfirmation,
    node: LifecycleNode,
    movingTasks: number
): string | null {
    if (!confirmation.blocked) return null
    if (
        (action === 'demote' || action === 'remove') &&
        node.swarmRole === 'manager'
    )
        return 'This is the last manager. Demoting or removing it would leave the cluster unable to accept any change.'
    if (action === 'remove' && movingTasks > 0)
        return `This node still hosts ${String(movingTasks)} running ${movingTasks === 1 ? 'task' : 'tasks'}. Drain it and wait for the tasks to move before removing it.`
    return 'This action is refused by the quorum guard.'
}
