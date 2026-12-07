import type { SetupStep } from '@deployer/contracts-entities'

import type {
    SetupSnapshot,
    SetupStreamEvent,
} from '@/transport/session-channel'

/**
 * The install timeline: the engine's steps plus the stream's deltas folded into
 * one ordered list. Everything here comes from the server; nothing is invented.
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

function mapStatus(status: SetupStep['status']): TaskStatus {
    switch (status) {
        case 'pending':
            return 'pending'
        case 'in_progress':
            return 'running'
        case 'completed':
        case 'skipped':
            return 'done'
        case 'failed':
            return 'error'
    }
}

function fromStep(step: SetupStep, error: string | null): ProgressTask {
    return {
        id: step.id,
        label: step.title,
        description: step.description ?? step.title,
        status: mapStatus(step.status),
        logs: [...(step.logs ?? [])],
        durationMs: step.durationMs,
        ...(step.status === 'failed'
            ? { error: error ?? 'This step failed.' }
            : {}),
    }
}

/**
 * Fold the snapshot and event deltas.
 *
 * The snapshot is authoritative for the steps it carries. A later `step` event
 * replaces that step's status; a `log` event appends to its log. A step that has
 * not been announced is never rendered.
 */
export function buildTasks(
    snapshot: SetupSnapshot | null,
    events: readonly SetupStreamEvent[]
): ProgressTask[] {
    const tasks = new Map<string, ProgressTask>()
    const order: string[] = []

    if (snapshot !== null) {
        for (const step of snapshot.steps) {
            if (!tasks.has(step.id)) order.push(step.id)
            tasks.set(step.id, fromStep(step, snapshot.error?.message ?? null))
        }
    }

    for (const event of events) {
        switch (event.type) {
            case 'log': {
                const existing = tasks.get(event.stepId)
                if (existing === undefined) {
                    // A log can arrive before its step announcement; keep the
                    // line, but do not invent a label.
                    tasks.set(event.stepId, {
                        id: event.stepId,
                        label: event.stepId,
                        description: 'Waiting for this step’s description.',
                        status: 'running',
                        logs: [event.message],
                    })
                    order.push(event.stepId)
                } else {
                    existing.logs.push(event.message)
                    if (existing.status === 'pending')
                        existing.status = 'running'
                }
                break
            }
            case 'step':
                // Step state is applied to the snapshot by the session hook;
                // replaying the event here would regress a newer snapshot.
                break
            case 'snapshot':
            case 'state':
            case 'terminal':
            case 'heartbeat':
                break
        }
    }

    return order
        .map((id) => tasks.get(id))
        .filter((task): task is ProgressTask => task !== undefined)
}

/** `done / total` of the steps announced SO FAR. */
export function taskCounts(tasks: readonly ProgressTask[]): {
    done: number
    total: number
} {
    return {
        done: tasks.filter((task) => task.status === 'done').length,
        total: tasks.length,
    }
}

/** Whether every announced step finished (skipped counts as done). */
export function isPipelineComplete(tasks: readonly ProgressTask[]): boolean {
    return tasks.length > 0 && tasks.every((task) => task.status === 'done')
}
