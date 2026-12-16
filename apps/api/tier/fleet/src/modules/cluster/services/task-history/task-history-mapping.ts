import { createHash } from 'node:crypto'

import type { SwarmTaskRuntime } from '@deployer/contracts-entities'
import type { DockerEvent } from '@deployer/docker'
import type { NewDockerTaskHistoryRow } from '@deployer/schema/global/runtime/docker-runtime-activity'

/** Minimal previous-observation snapshot kept in memory between polls/events. */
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
        task.state,
        task.desiredState,
        task.error ?? '',
        task.containerId ?? '',
        task.updatedAt,
    ].join('|')
    return createHash('sha1').update(payload).digest('hex')
}

const sameObservation = (
    previous: TaskHistorySnapshot,
    task: SwarmTaskRuntime
): boolean =>
    previous.state === task.state &&
    (previous.desiredState ?? null) === task.desiredState &&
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
            desiredState: task.desiredState,
            error: task.error ?? null,
            containerId: task.containerId ?? null,
        }

        if (previous?.fingerprint === fingerprint) {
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
        const image = task.image.trim()

        rows.push({
            fingerprint,
            taskId: task.id,
            serviceId: task.serviceId || null,
            serviceName,
            nodeId,
            slot: task.slot,
            state: task.state,
            desiredState: task.desiredState,
            previousState: previous?.state ?? null,
            eventKind:
                previous !== undefined && changed ? 'state-change' : 'observed',
            source: 'poll',
            error: task.error ?? null,
            image: image === '' ? null : image,
            containerId: task.containerId ?? null,
            occurredAt,
            observedAt: now,
        })
        nextPrevious.set(task.id, snapshot)
    }

    return { rows, nextPrevious }
}

// ─── Live Docker event observation ──────────────────────────────────────────

const SWARM_TASK_LABEL = 'com.docker.swarm.task.id'
const SWARM_SERVICE_ID_LABEL = 'com.docker.swarm.service.id'
const SWARM_SERVICE_NAME_LABEL = 'com.docker.swarm.service.name'
const SWARM_SLOT_LABEL = 'com.docker.swarm.task.slot'
const SWARM_NODE_LABEL = 'com.docker.swarm.node.id'

function attr(
    attrs: Readonly<Record<string, string>>,
    key: string
): string | null {
    const value = attrs[key]
    if (value === undefined) return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

function nonEmpty(value: string | undefined): string | null {
    if (value === undefined) return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

/** Docker event `time` in epoch seconds, or null when the event carries none. */
export function dockerEventTimeSeconds(event: DockerEvent): number | null {
    const raw = (event as { readonly time?: unknown }).time
    const parsed =
        typeof raw === 'number'
            ? raw
            : typeof raw === 'string' && raw.trim() !== ''
              ? Number(raw)
              : Number.NaN
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/** Docker event timestamp in ms; the caller supplies `now` when absent/unparseable. */
export function dockerEventOccurredAt(event: DockerEvent, now: Date): Date {
    const seconds = dockerEventTimeSeconds(event)
    return seconds === null ? now : new Date(seconds * 1000)
}

/**
 * How a Docker container/task action maps onto a swarm task state.
 *
 * Container events are the reliable carrier of transient task labels: a task can be
 * created and die between two `listTasks` polls, but its container `create`/`start`/`die`
 * events still carry `com.docker.swarm.task.id`. Unknown actions keep the last known
 * state so an observation is still recorded without inventing a transition.
 */
export function taskStateForDockerEvent(
    action: string,
    attrs: Readonly<Record<string, string>>,
    previous: TaskHistorySnapshot | undefined
): string {
    const verb = (action.split(':')[0] ?? action).trim().toLowerCase()
    switch (verb) {
        case 'create':
            return 'new'
        case 'start':
            return 'running'
        case 'restart':
            return 'starting'
        case 'pause':
            return 'paused'
        case 'unpause':
            return 'running'
        case 'die': {
            const exitCode = attr(attrs, 'exitCode')
            return exitCode !== null && exitCode !== '0' ? 'failed' : 'shutdown'
        }
        case 'kill':
        case 'oom':
            return 'failed'
        case 'destroy':
            return 'shutdown'
        case 'remove':
            return 'remove'
        case 'update':
            return previous?.state ?? 'running'
        default:
            return previous?.state ?? (verb === '' ? 'unknown' : verb)
    }
}

export type TaskHistoryEventBuildResult = {
    readonly row: NewDockerTaskHistoryRow | null
    readonly nextPrevious: Map<string, TaskHistorySnapshot>
}

/**
 * Turn one Docker engine event into a persisted task-history row.
 *
 * Only events whose actor carries a swarm task id are task observations; everything else
 * returns no row and the previous map unchanged. The row keeps the event's action-mapped
 * state, the previous state from memory, the container id and the image the event reports.
 */
export function buildTaskHistoryEventRow(input: {
    readonly event: DockerEvent
    readonly servicesById: ReadonlyMap<string, { readonly name?: string }>
    readonly previousByTaskId: ReadonlyMap<string, TaskHistorySnapshot>
    readonly now: Date
}): TaskHistoryEventBuildResult {
    const { event, servicesById, previousByTaskId, now } = input
    const attrs = event.Actor?.Attributes ?? {}
    const taskId = attr(attrs, SWARM_TASK_LABEL)
    if (taskId === null) {
        return {
            row: null,
            nextPrevious: new Map(previousByTaskId),
        }
    }

    const previous = previousByTaskId.get(taskId)
    const action = (event.Action ?? 'unknown').trim() || 'unknown'
    const state = taskStateForDockerEvent(action, attrs, previous)
    const serviceId = attr(attrs, SWARM_SERVICE_ID_LABEL)
    const serviceName =
        attr(attrs, SWARM_SERVICE_NAME_LABEL) ??
        (serviceId === null
            ? null
            : (servicesById.get(serviceId)?.name ?? null))
    const nodeId = attr(attrs, SWARM_NODE_LABEL)
    const containerId =
        event.Type === 'container'
            ? nonEmpty(event.Actor?.ID)
            : attr(attrs, 'com.docker.swarm.container.id')
    const image =
        attr(attrs, 'image') ??
        (typeof (event as { readonly from?: unknown }).from === 'string'
            ? nonEmpty((event as { readonly from?: string }).from)
            : null)
    const slotRaw = attr(attrs, SWARM_SLOT_LABEL)
    const slotParsed =
        slotRaw === null ? Number.NaN : Number.parseInt(slotRaw, 10)
    const slot =
        Number.isFinite(slotParsed) && slotParsed >= 0 ? slotParsed : null
    const exitCode = attr(attrs, 'exitCode')
    const error =
        attr(attrs, 'error') ??
        (state === 'failed' && exitCode !== null
            ? `exit code ${exitCode}`
            : null)
    const desiredState =
        attr(attrs, 'com.docker.swarm.desired-state') ??
        previous?.desiredState ??
        null
    const occurredAt = dockerEventOccurredAt(event, now)
    const eventId =
        typeof (event as { readonly id?: unknown }).id === 'string'
            ? ((event as { readonly id?: string }).id ?? '').trim()
            : ''
    const fingerprint = createHash('sha1')
        .update(
            [
                taskId,
                action,
                state,
                containerId ?? '',
                image ?? '',
                occurredAt.toISOString(),
                eventId,
                event.Actor?.ID ?? '',
            ].join('|')
        )
        .digest('hex')
    const snapshot: TaskHistorySnapshot = {
        fingerprint,
        state,
        desiredState,
        error,
        containerId,
    }
    const nextPrevious = new Map(previousByTaskId)
    nextPrevious.set(taskId, snapshot)

    return {
        row: {
            fingerprint,
            taskId,
            serviceId,
            serviceName,
            nodeId,
            slot,
            state,
            desiredState,
            previousState: previous?.state ?? null,
            eventKind:
                previous !== undefined && previous.state !== state
                    ? 'state-change'
                    : 'observed',
            source: 'docker-event',
            error,
            image,
            containerId,
            occurredAt,
            observedAt: now,
        },
        nextPrevious,
    }
}
