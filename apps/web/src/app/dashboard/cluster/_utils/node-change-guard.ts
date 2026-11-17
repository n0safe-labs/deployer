/**
 * Which node edits need a confirmation, and what to tell the operator.
 * Pure so the quorum arithmetic is tested.
 */

export interface GuardNode {
    nodeId: string
    hostname: string
    swarmRole: string
    platformRole: string
    isMaster: boolean
    isIngress: boolean
}

export type NodeChange =
    | { kind: 'platformRole'; role: 'both' | 'control' | 'worker' }
    | { kind: 'ingress'; ingress: boolean }

/** Swarm (Raft) needs a majority of managers reachable to accept any change. */
export function quorumInfo(managers: number): {
    majority: number
    tolerated: number
} {
    if (managers <= 0) return { majority: 0, tolerated: 0 }
    const majority = Math.floor(managers / 2) + 1
    return { majority, tolerated: managers - majority }
}

export interface Confirmation {
    title: string
    consequence: string
    confirmLabel: string
    /** The change is refused: it would leave the cluster unable to accept any future change. */
    blocked?: boolean
    /** Destructive styling; non-destructive lifecycle actions keep the default button. */
    variant?: 'default' | 'destructive'
}

export type NodeLifecycleAction =
    | 'drain'
    | 'activate'
    | 'pause'
    | 'promote'
    | 'demote'

/** The task fields the confirmation needs to name what moves. */
export interface GuardTask {
    serviceName: string
    nodeId: string | null
    slot: number | null
    state: string
}

function taskLabel(task: GuardTask): string {
    const service = task.serviceName || 'task'
    return task.slot === null ? service : `${service}.${String(task.slot)}`
}

/** Tasks still expecting to run: completed work does not move. */
function liveTasksOn(nodeId: string, tasks: readonly GuardTask[]): GuardTask[] {
    return tasks.filter(
        (task) => task.nodeId === nodeId && task.state !== 'complete'
    )
}

function taskSentence(tasks: readonly GuardTask[]): string {
    if (tasks.length === 0) return 'No tasks are assigned to it right now.'
    const named = tasks.slice(0, 5).map(taskLabel).join(', ')
    const more = tasks.length > 5 ? ` and ${String(tasks.length - 5)} more` : ''
    return `${String(tasks.length)} task${tasks.length === 1 ? '' : 's'}: ${named}${more}.`
}

/**
 * Consequence of a lifecycle action, naming the node and the tasks it affects.
 * Every action is confirmed because each one changes scheduling or quorum.
 */
export function lifecycleConfirmationFor(
    node: GuardNode,
    action: NodeLifecycleAction,
    tasks: readonly GuardTask[],
    all: GuardNode[]
): Confirmation {
    const name = node.hostname || node.nodeId.slice(0, 12)
    const onNode = liveTasksOn(node.nodeId, tasks)
    const managers = all.filter((n) => n.swarmRole === 'manager').length

    if (action === 'drain') {
        return {
            title: `Drain ${name}?`,
            consequence:
                onNode.length === 0
                    ? `${name} stops receiving new tasks. ${taskSentence(onNode)} Its engine stays up and it keeps its role.`
                    : `${name} stops receiving new tasks and its tasks are rescheduled onto other nodes. ${taskSentence(onNode)} Its engine stays up and it keeps its role.`,
            confirmLabel: 'Drain node',
            variant: 'destructive',
        }
    }

    if (action === 'activate') {
        return {
            title: `Activate ${name}?`,
            consequence: `${name} returns to scheduling, so new tasks may be placed there. ${taskSentence(onNode)}`,
            confirmLabel: 'Activate node',
            variant: 'default',
        }
    }

    if (action === 'pause') {
        return {
            title: `Pause ${name}?`,
            consequence: `No new tasks will be scheduled on ${name}. Tasks already there stay put and are not moved. ${taskSentence(onNode)}`,
            confirmLabel: 'Pause node',
            variant: 'destructive',
        }
    }

    if (action === 'promote') {
        const after = managers + 1
        const next = quorumInfo(after)
        return {
            title: `Promote ${name} to manager?`,
            consequence: `${name} joins the control plane. Managers go from ${String(managers)} to ${String(after)}; ${String(after)} managers tolerate ${String(next.tolerated)} failure${next.tolerated === 1 ? '' : 's'}. Its tasks keep running. ${taskSentence(onNode)}`,
            confirmLabel: 'Promote to manager',
            variant: 'default',
        }
    }

    const after = managers - 1
    const next = quorumInfo(after)
    const lines = [
        `${name} leaves the control plane. Managers go from ${String(managers)} to ${String(after)}; ${String(after)} managers tolerate ${String(next.tolerated)} failure${next.tolerated === 1 ? '' : 's'}. Its tasks keep running. ${taskSentence(onNode)}`,
    ]
    if (after === 0)
        lines.push(
            'This is the last manager: nothing could change the cluster afterwards.'
        )
    if (node.isMaster)
        lines.push('It is the controlling master, so a new master will be elected.')
    return {
        title: `Demote ${name} to worker?`,
        consequence: lines.join(' '),
        confirmLabel: 'Demote to worker',
        variant: 'destructive',
        ...(next.majority === 0 ? { blocked: true } : {}),
    }
}

export function confirmationFor(
    node: GuardNode,
    change: NodeChange,
    all: GuardNode[]
): Confirmation | null {
    const name = node.hostname || node.nodeId.slice(0, 12)
    if (change.kind === 'platformRole') {
        if (
            change.role === 'worker' &&
            node.swarmRole === 'manager' &&
            node.platformRole !== 'worker'
        ) {
            const managers = all.filter((n) => n.swarmRole === 'manager').length
            const after = managers - 1
            const before = quorumInfo(managers)
            const next = quorumInfo(after)
            const lines = [
                `${name} stops taking part in the control plane.`,
                `Managers go from ${String(managers)} to ${String(after)}. A majority of managers must stay reachable to change the cluster: ${String(managers)} managers tolerate ${String(before.tolerated)} failure${before.tolerated === 1 ? '' : 's'}, ${String(after)} tolerate ${String(next.tolerated)}.`,
            ]
            if (after === 0)
                lines.push(
                    'This is the last manager: nothing could change the cluster afterwards.'
                )
            if (node.isMaster)
                lines.push(
                    'It is the controlling master, so a new master will be elected.'
                )
            return {
                title: `Make ${name} a worker only?`,
                consequence: lines.join(' '),
                confirmLabel: 'Make worker only',
                ...(next.majority === 0 ? { blocked: true } : {}),
            }
        }
        return null
    }
    if (
        !change.ingress &&
        node.isIngress &&
        all.filter((n) => n.isIngress).length === 1
    ) {
        return {
            title: `Remove the only ingress node?`,
            consequence: `${name} is the only node labelled for ingress. Without one, workloads that ask to avoid ingress nodes have no restriction, and nothing is marked to receive public traffic.`,
            confirmLabel: 'Remove ingress label',
        }
    }
    return null
}
