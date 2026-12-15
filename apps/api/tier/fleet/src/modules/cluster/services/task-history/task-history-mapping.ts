import { createHash } from 'node:crypto'

import type { SwarmTaskRuntime } from '@deployer/contracts-entities'
import type { NewDockerTaskHistoryRow } from '@deployer/schema/global/runtime/docker-runtime-activity'

/** Minimal previous-observation snapshot kept in memory between polls. */
export type TaskHistorySnapshot = {
    readonly fingerprint: string
    readonly state: string
    readonly desiredState: string | null
    readonly error: string | null
    readonly containerId: string | null
}

export type TaskHistoryBuildResult = {
    readonly rows: NewDockerTaskHistoryRow[]
    readonly nextPrevious: Map<string, TaskHistorySnapshot>
}

type TaskForFingerprint = Pick<
    SwarmTaskRuntime,
    'id' | 'state' | 'desiredState' | 'error' | 'containerId' | 'updatedAt'
>

/** Stable fingerprint over the fields that make one task observation distinct. */
export function taskHistoryFingerprint(task: TaskForFingerprint): string {
    const payload = [
        task.id,
        task.state ?? '',
        task.desiredState ?? '',
        task.error ?? '',
        task.containerId ?? '',
        task.updatedAt ?? '',
    ].join('|')
    return createHash('sha1').update(payload).digest('hex')
}

const sameObservation = (
    previous: TaskHistorySnapshot,
    task: SwarmTaskRuntime
): boolean =>
    previous.state === task.state &&
    (previous.desiredState ?? null) === (task.desiredState ?? null) &&
    (previous.error ?? null) === (task.error ?? null) &&
    (previous.containerId ?? null) === (task.containerId ?? null)

/**
 * Diff the current task list against the previous in-memory observation.
 *
 * Unchanged tasks (same fingerprint) emit no row; a semantic change emits a
 * `state-change` row with `previousState`; a first observation (or a change
 * limited to `updatedAt`) is an `observed` row.
 */
export function buildTaskHistoryRows(
    tasks: readonly SwarmTaskRuntime[],
    servicesById: ReadonlyMap<string, { readonly name?: string }>,
    previousByTaskId: ReadonlyMap<string, TaskHistorySnapshot>,
    now: Date
): TaskHistoryBuildResult {
    const rows: NewDockerTaskHistoryRow[] = []
    const nextPrevious = new Map<string, TaskHistorySnapshot>()

    for (const task of tasks) {
        const fingerprint = taskHistoryFingerprint(task)
        const previous = previousByTaskId.get(task.id)
        const snapshot: TaskHistorySnapshot = {
            fingerprint,
            state: task.state,
            desiredState: task.desiredState ?? null,
            error: task.error ?? null,
            containerId: task.containerId ?? null,
        }

        if (previous !== undefined && previous.fingerprint === fingerprint) {
            nextPrevious.set(task.id, previous)
            continue
        }

        const changed =
            previous !== undefined && !sameObservation(previous, task)
        const trimmedNode = task.nodeId?.trim() ?? ''
        const nodeId = trimmedNode === '' ? null : trimmedNode
        const parsed = Date.parse(task.updatedAt)
        const occurredAt = Number.isNaN(parsed) ? now : new Date(parsed)
        const serviceName = servicesById.get(task.serviceId)?.name ?? null

        rows.push({
            fingerprint,
            taskId: task.id,
            serviceId: task.serviceId || null,
            serviceName,
            nodeId,
            slot: task.slot,
            state: task.state,
            desiredState: task.desiredState ?? null,
            previousState: previous?.state ?? null,
            eventKind:
                previous !== undefined && changed ? 'state-change' : 'observed',
            error: task.error ?? null,
            image: null,
            containerId: task.containerId ?? null,
            occurredAt,
            observedAt: now,
        })
        nextPrevious.set(task.id, snapshot)
    }

    return { rows, nextPrevious }
}
