import type {
    SetupStreamEvent,
    SetupStreamStepState,
} from '@deployer/contracts-entities'

/**
 * The install timeline: the stream's events folded into one ordered list of steps.
 *
 * Everything here comes from the stream. Nothing is invented: a step the producers have not
 * announced is not in the list, and a step's status is the status its producer reported.
 */

export type TaskStatus = 'pending' | 'running' | 'done' | 'error'

export interface ProgressTask {
    id: string
    label: string
    description: string
    status: TaskStatus
    logs: string[]
    durationMs?: number | undefined
    error?: string | undefined
}

/**
 * Steps the SETUP service owns, which the API's stream cannot report on.
 *
 * Setup reports the steps it performs, then EXITS. The API's stream takes over the same URL
 * afterwards and knows nothing about them (its own pipeline starts at `provision_database`). On a
 * reconnect a setup-owned step keeps whatever status it last had, and when the drop happens
 * mid-step that is `in_progress` for ever. Once the API speaks they are retired (see
 * `apiTookOver`).
 */
const SETUP_OWNED_STEP_IDS: readonly string[] = [
    'initialize_swarm',
    'start_api',
    'await_api_boot',
    'promote_ingress',
]

/**
 * Whether the API's stream has taken over the timeline.
 *
 * Any step the API owns is proof that setup handed over and exited: the API only answers on this
 * URL once the handover repointed it. That retires setup's own steps, but it is NOT evidence that
 * the platform is usable: that is the final verification's job.
 */
function apiTookOver(events: readonly SetupStreamEvent[]): boolean {
    return events.some((event) => {
        if (event.type === 'step_detail' || event.type === 'log') {
            return !SETUP_OWNED_STEP_IDS.includes(event.stepId)
        }
        if (event.type === 'snapshot') {
            return event.steps.some(
                (step) => !SETUP_OWNED_STEP_IDS.includes(step.id)
            )
        }
        return false
    })
}

/**
 * The order steps are RENDERED in, independent of who announced them first.
 *
 * Two processes write one timeline and each announces its steps when IT starts, so insertion order
 * would put the ingress swap in the middle of the pipeline while it is the LAST thing that
 * happens. Anything not listed sorts AFTER the known steps, keeping its relative order.
 */
const CANONICAL_STEP_ORDER: readonly string[] = [
    'choose_strategy',
    'reachability_check',
    'configure_account',
    'agent_join',
    'version_check',
    'initialize_swarm',
    'start_api',
    'await_api_boot',
    'provision_database',
    'ensure_empty',
    'run_migrations',
    'seed_initial_data',
    'mesh_handshake',
    'register_node',
    'finalize',
    'promote_ingress',
]

function stepRank(id: string): number {
    const index = CANONICAL_STEP_ORDER.indexOf(id)
    return index === -1 ? CANONICAL_STEP_ORDER.length : index
}

function mapStatus(status: SetupStreamStepState['status']): TaskStatus {
    switch (status) {
        case 'pending':
            return 'pending'
        case 'in_progress':
            return 'running'
        case 'completed':
            return 'done'
        case 'failed':
            return 'error'
        case 'skipped':
            // Nothing was left to do (the database was already migrated, say), which is DONE. Reading
            // it as pending left the step on "Waiting" and the run on "8 of 9" for ever, so it never
            // reached the sign-in and the hand-off.
            return 'done'
    }
}

/**
 * Fold events into tasks.
 *
 * A snapshot is authoritative FOR THE STEPS IT CARRIES and leaves the others alone: two producers
 * share the timeline and each snapshot carries only its own steps, so replacing the list would
 * erase the first producer's steps when the second one starts. A step that already exists keeps
 * its accumulated logs when a snapshot arrives without any.
 */
export function buildTasksFromEvents(
    events: readonly SetupStreamEvent[]
): ProgressTask[] {
    const tasksById = new Map<string, ProgressTask>()
    const orderedIds: string[] = []

    for (const event of events) {
        switch (event.type) {
            case 'snapshot': {
                for (const step of event.steps) {
                    const existing = tasksById.get(step.id)
                    const task: ProgressTask = {
                        id: step.id,
                        label: step.title,
                        description: step.description ?? step.title,
                        status: mapStatus(step.status),
                        logs:
                            step.logs.length > 0
                                ? [...step.logs]
                                : (existing?.logs ?? []),
                        durationMs: step.durationMs,
                        error: step.error,
                    }
                    if (!tasksById.has(step.id)) orderedIds.push(step.id)
                    tasksById.set(step.id, task)
                }
                break
            }
            case 'log': {
                let task = tasksById.get(event.stepId)
                if (!task) {
                    task = {
                        id: event.stepId,
                        label: event.stepId,
                        description: event.stepId,
                        status: 'running',
                        logs: [],
                    }
                    orderedIds.push(event.stepId)
                    tasksById.set(event.stepId, task)
                }
                task.logs.push(event.line)
                if (task.status === 'pending') task.status = 'running'
                break
            }
            case 'step_detail': {
                if (!tasksById.has(event.stepId)) {
                    tasksById.set(event.stepId, {
                        id: event.stepId,
                        label: event.title,
                        description: event.description,
                        status: 'pending',
                        logs: [],
                    })
                    orderedIds.push(event.stepId)
                }
                break
            }
            case 'completed':
            case 'error':
            case 'heartbeat':
                // No per-step state. `heartbeat` only proves the socket is alive; rendering it
                // would invent a step that does not exist.
                break
        }
    }

    if (apiTookOver(events)) {
        for (const id of SETUP_OWNED_STEP_IDS) {
            const task = tasksById.get(id)
            if (
                task !== undefined &&
                task.status !== 'done' &&
                task.status !== 'error'
            ) {
                tasksById.set(id, { ...task, status: 'done' })
            }
        }
    }

    return orderedIds
        .map((id) => tasksById.get(id))
        .filter((task): task is ProgressTask => task !== undefined)
        .sort((a, b) => stepRank(a.id) - stepRank(b.id))
}

/**
 * Whether the pipeline has finished EVERY step it announced.
 *
 * The API emits `completed` when PROVISIONING succeeds, which is before the ingress has been
 * switched. A step still `pending` counts as unfinished: it has been announced but not reported.
 */
export function isPipelineComplete(tasks: readonly ProgressTask[]): boolean {
    return tasks.length > 0 && tasks.every((task) => task.status === 'done')
}

/**
 * Whether the stream is FINISHED: there is nothing left to wait for, so a closed connection is the
 * end and not an interruption to retry.
 *
 * Finished means the run FAILED (`error`), or it completed AND every announced step is done. The
 * first `completed` is not enough: it arrives BEFORE the ingress swap that tears the connection
 * down, and treating it as the end froze the timeline on "switching the ingress". Searched over
 * the whole timeline because two producers append and the later one can append after a terminal.
 */
export function isSetupRunFinished(
    events: readonly SetupStreamEvent[]
): boolean {
    if (events.some((event) => event.type === 'error')) return true
    if (!events.some((event) => event.type === 'completed')) return false
    return isPipelineComplete(buildTasksFromEvents(events))
}

/** `done / total` of the steps announced SO FAR, for a label that says exactly that. */
export function taskCounts(tasks: readonly ProgressTask[]): {
    done: number
    total: number
} {
    return {
        done: tasks.filter((task) => task.status === 'done').length,
        total: tasks.length,
    }
}
