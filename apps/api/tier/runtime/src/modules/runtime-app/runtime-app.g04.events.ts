import type { RuntimeLifecycleEvent } from '@deployer/runtime-app-contracts'

import { deepRedact } from './runtime-app.model'
import { redactLogFields } from './runtime-app.observability'

import type { RuntimeAppG04RepositoryShape } from './runtime-app.g04.repository'
import type {
    RuntimeAppEventRecord,
    RuntimeEventScope,
} from './runtime-app.g04.rules'

export type InternalEventInput = {
    readonly eventId?: string
    readonly type: string
    readonly category: RuntimeAppEventRecord['category']
    readonly source: RuntimeAppEventRecord['source']
    readonly payload?: Record<string, unknown>
    readonly publishedAt?: Date
}

export function redactEventPayload(
    payload: Record<string, unknown>
): Record<string, unknown> {
    const redacted = deepRedact(payload).value
    const sanitized = redactLogFields(redacted)
    return typeof sanitized === 'object' &&
        sanitized !== null &&
        !Array.isArray(sanitized)
        ? (sanitized as Record<string, unknown>)
        : {}
}

/**
 * Emit an internal transition event after the durable state change. Best
 * effort: an event-log hiccup never fails the already-applied action.
 */
export async function emitInternalEvent(
    repository: Pick<RuntimeAppG04RepositoryShape, 'insertEvent'>,
    scope: RuntimeEventScope,
    input: InternalEventInput
): Promise<RuntimeAppEventRecord | null> {
    const publishedAt = input.publishedAt ?? new Date()
    try {
        const result = await repository.insertEvent({
            scope,
            eventId:
                input.eventId ??
                `${input.type}:${String(publishedAt.getTime())}:${Math.random()
                    .toString(36)
                    .slice(2, 10)}`,
            type: input.type,
            category: input.category,
            source: input.source,
            payload: redactEventPayload(input.payload ?? {}),
            publishedAt,
        })
        return result.row
    } catch {
        return null
    }
}

export function toLifecycleEvent(
    row: RuntimeAppEventRecord
): RuntimeLifecycleEvent {
    return {
        eventId: row.eventId,
        sequence: String(row.sequence),
        type: row.type,
        category: row.category,
        source: row.source,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        payload: redactEventPayload(row.payload),
        publishedAt: row.publishedAt.toISOString(),
    }
}
