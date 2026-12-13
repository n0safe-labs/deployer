import type {
    FleetContainerAction,
    FleetNodeAction,
    FleetPresence,
    FleetScheduling,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The words the Fleet screens use, in one place: the button, the dialog and the toast say the same
 * verb. Pure, so the vocabulary has a spec.
 */

export const NODE_ACTION_COPY: Record<
    FleetNodeAction,
    { button: string; done: string; destructive: boolean }
> = {
    drain: { button: 'Drain node', done: 'Node drained', destructive: false },
    pause: {
        button: 'Pause scheduling',
        done: 'Scheduling paused',
        destructive: false,
    },
    activate: {
        button: 'Activate node',
        done: 'Node activated',
        destructive: false,
    },
    promote: {
        button: 'Promote to manager',
        done: 'Node promoted',
        destructive: false,
    },
    demote: {
        button: 'Demote to worker',
        done: 'Node demoted',
        destructive: false,
    },
    remove: { button: 'Delete node', done: 'Node deleted', destructive: true },
}

export function nodeActionConsequence(
    action: FleetNodeAction,
    name: string,
    movingTasks: number | null
): string {
    const tasks =
        movingTasks === null
            ? 'Its running tasks were not checked.'
            : movingTasks === 0
              ? 'No running task is scheduled here.'
              : `${String(movingTasks)} running ${movingTasks === 1 ? 'task' : 'tasks'} will move to other nodes.`
    switch (action) {
        case 'drain':
            return `${name} stops receiving new tasks and its current tasks are rescheduled. It keeps its place in the cluster. ${tasks}`
        case 'pause':
            return `${name} keeps its running tasks but receives no new ones until you activate it.`
        case 'activate':
            return `${name} accepts new tasks again.`
        case 'promote':
            return `${name} joins the manager quorum and holds cluster state.`
        case 'demote':
            return `${name} stops taking part in the control plane. If it is the controlling master, a new master is elected.`
        case 'remove':
            return `${name} is drained, demoted when needed, and deleted from the swarm. This cannot be undone. ${tasks}`
    }
}

export const CONTAINER_ACTION_COPY: Record<
    FleetContainerAction,
    { button: string; done: string; destructive: boolean }
> = {
    start: {
        button: 'Start container',
        done: 'Container started',
        destructive: false,
    },
    stop: {
        button: 'Stop container',
        done: 'Container stopped',
        destructive: false,
    },
    restart: {
        button: 'Restart container',
        done: 'Container restarted',
        destructive: false,
    },
    pause: {
        button: 'Pause container',
        done: 'Container paused',
        destructive: false,
    },
    unpause: {
        button: 'Resume container',
        done: 'Container resumed',
        destructive: false,
    },
    kill: {
        button: 'Kill container',
        done: 'Container killed',
        destructive: true,
    },
    remove: {
        button: 'Remove container',
        done: 'Container removed',
        destructive: true,
    },
}

/**
 * This console's own node is still reachable, so its presence is Online like any other node.
 * The fact that it is local is a separate label (`LOCAL_BADGE`), never a presence state.
 */
export function presenceMark(presence: FleetPresence): {
    tone: Tone
    word: string
} {
    switch (presence) {
        case 'this-node':
            return { tone: 'live', word: 'Online' }
        case 'online':
            return { tone: 'live', word: 'Online' }
        case 'stale':
            return { tone: 'idle', word: 'Stale' }
        case 'offline':
            return { tone: 'fault', word: 'Offline' }
    }
}

/** Whether the node is the one this console runs on; presence alone says nothing about that. */
export function isLocalPresence(presence: FleetPresence): boolean {
    return presence === 'this-node'
}

export const LOCAL_BADGE = 'Local'

export function schedulingMark(scheduling: FleetScheduling | null): {
    tone: Tone
    word: string
} {
    switch (scheduling) {
        case 'schedulable':
            return { tone: 'live', word: 'Accepts tasks' }
        case 'paused':
            return { tone: 'idle', word: 'Paused' }
        case 'drained':
            return { tone: 'idle', word: 'Drained' }
        case null:
            return { tone: 'idle', word: 'Not checked' }
    }
}

export function containerMark(
    status: string,
    health: string
): { tone: Tone; word: string } {
    if (health === 'unhealthy') return { tone: 'fault', word: 'Unhealthy' }
    switch (status) {
        case 'running':
            return {
                tone: 'live',
                word: health === 'starting' ? 'Starting' : 'Running',
            }
        case 'restarting':
            return { tone: 'motion', word: 'Restarting' }
        case 'paused':
            return { tone: 'idle', word: 'Paused' }
        case 'created':
            return { tone: 'idle', word: 'Created' }
        case 'exited':
            return { tone: 'idle', word: 'Exited' }
        case 'dead':
            return { tone: 'fault', word: 'Dead' }
        default:
            return { tone: 'idle', word: 'Unknown' }
    }
}

/** A 0 to 1 fraction as a percentage for a meter; null stays null (no sample is not 0%). */
export function toPercent(fraction: number | null): number | null {
    return fraction === null
        ? null
        : Math.round(Math.min(1, Math.max(0, fraction)) * 100)
}

/** `2000` becomes `2 vCPU`; null is an em dash. */
export function formatCpu(millicores: number | null): string {
    if (millicores === null) return '—'
    return `${String(Math.round((millicores / 1000) * 10) / 10)} vCPU`
}

/** `8192` becomes `8 GiB`; null is an em dash. */
export function formatMemoryMb(mb: number | null): string {
    if (mb === null) return '—'
    return mb >= 1024
        ? `${String(Math.round((mb / 1024) * 10) / 10)} GiB`
        : `${String(mb)} MiB`
}
