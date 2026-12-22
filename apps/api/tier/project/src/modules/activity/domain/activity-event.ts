import { randomUUID } from 'crypto'

import * as z from 'zod/v4'

import { contractBuilder } from '@deployer/events'

/**
 * The `project.activity.recorded` domain event (D05).
 *
 * ── WHY THIS CONTRACT LIVES HERE, INSIDE THE ACTIVITY MODULE ────────────────
 * `ProjectEventService` (`modules/project/services/project-event.service.ts`)
 * is the project namespace's in-process journal service: its contracts are
 * fixed there (projectCreated, groupGrantCreated, …) and adding one is an edit
 * to a file this module does not own. The activity fan-out is a different
 * delivery problem anyway (next paragraph), so the contract is defined with
 * the module that writes it, using the same `@deployer/events`
 * `contractBuilder` shape those neighbours use: an `input` naming the
 * aggregate the event is about and an `output` naming everything a consumer
 * needs in one envelope.
 *
 * ── WHY DELIVERY RIDES THE TRANSACTIONAL OUTBOX, NOT `emitEffect` ──────────
 * A `BasePooledEventService.emitEffect` publishes to the CALLING PROCESS's
 * journal/PubSub. The watch-delivery consumer lives in the BFF process, so an
 * in-process emit would never reach it — it would be a fake event. The
 * cross-tier path neighbours actually use is the `local_event_outbox` row
 * written in the SAME transaction as the change (the runtime tier writes
 * `deployment.status.updated` this way in
 * `deployment.repository.updateStatus`, and the project tier writes
 * `project.created` the same way in `ProjectStore.create`): the writer's own
 * dispatcher claims the row, and a consumer in another process catches up
 * from the durable outbox (`OutboxConsumerCatchUp.listAfter` has no state
 * filter). `ActivityStore.recordWithOutbox` therefore inserts the activity
 * row and this envelope in one `ProjectDb` transaction, after validating the
 * payload against `projectActivityRecordedPayloadSchema` below — the contract
 * is the validator, the outbox row is the delivery.
 *
 * ── WHY RECIPIENTS ARE COMPUTED AT WRITE TIME ───────────────────────────────
 * A person who watches tomorrow must not receive yesterday's entries, and a
 * person who unwatches must stop FUTURE delivery without rewriting history.
 * Computing `recipientUserIds` when the row is written (watchers of the exact
 * resource UNION mentioned users for `comment_posted`, MINUS the actor)
 * freezes that decision in the envelope: the consumer never re-derives it
 * from live subscriptions, which may have changed by redelivery time.
 */

/** The outbox topic / envelope `eventType` every consumer matches on. */
export const PROJECT_ACTIVITY_RECORDED_EVENT_TYPE =
    'project.activity.recorded' as const

/** `version` stamped on every envelope this module writes (envelope schema). */
export const PROJECT_ACTIVITY_RECORDED_EVENT_VERSION = '1' as const

/**
 * What a watch-delivery consumer receives, in the envelope `payload`.
 * `metadata` is deliberately absent: it is the writer's private facts, the
 * feed read does not return it, and the fan-out must not become a second way
 * to leak it.
 */
export const projectActivityRecordedPayloadSchema = z.object({
    /** The written `project_activity_events` row. The consumer's idempotency key. */
    activityId: z.uuid(),
    projectId: z.uuid(),
    kind: z.string(),
    actorId: z.string().nullable(),
    actorKind: z.enum(['user', 'system']),
    resourceKind: z.enum([
        'project',
        'service',
        'release',
        'incident',
        'deployment',
        'environment',
    ]),
    resourceId: z.string(),
    resourceLabel: z.string().nullable(),
    href: z.string(),
    detail: z.string().nullable(),
    createdAt: z.string(),
    /** Watchers ∪ mentioned users, computed at write time, actor excluded. */
    recipientUserIds: z.array(z.string()),
    /** The mention subset of the recipients (empty for non-comment kinds). */
    mentionUserIds: z.array(z.string()),
})
export type ProjectActivityRecordedPayload = z.output<
    typeof projectActivityRecordedPayloadSchema
>

/**
 * The `@deployer/events` contract for the fan-out, in the neighbours' builder
 * shape. The `input` is the aggregate selector a journal subscriber would
 * key on (`projectId`, mirroring `projectCreated`'s `{ ownerId }` style).
 */
export const projectActivityEventContracts = {
    activityRecorded: contractBuilder()
        .input(z.object({ projectId: z.string() }))
        .output(projectActivityRecordedPayloadSchema)
        .build(),
} as const

export type ProjectActivityEventContracts = typeof projectActivityEventContracts

/**
 * The outbox envelope for one recorded activity. The shape is
 * `coreDomainEventEnvelopeSchema`'s (eventId/aggregateType/aggregateId/
 * eventType/version/occurredAt/payload), exactly as the runtime and project
 * repositories build theirs, so the outbox dispatcher's envelope parse
 * accepts it unchanged.
 */
export function projectActivityRecordedEnvelope(
    payload: ProjectActivityRecordedPayload,
    occurredAt: Date = new Date()
): Record<string, unknown> {
    // Validate before anything is enqueued: a payload the consumer cannot
    // parse must die here, at the writer, not as a BFF dead letter.
    const validated = projectActivityRecordedPayloadSchema.parse(payload)
    return {
        eventId: randomUUID(),
        aggregateType: 'project',
        aggregateId: validated.projectId,
        eventType: PROJECT_ACTIVITY_RECORDED_EVENT_TYPE,
        version: PROJECT_ACTIVITY_RECORDED_EVENT_VERSION,
        occurredAt: occurredAt.toISOString(),
        payload: validated,
        metadata: { source: 'project.activity' },
    }
}

/** The outbox row `topic`: the dispatcher's claim key and the catch-up filter. */
export const projectActivityRecordedTopic = PROJECT_ACTIVITY_RECORDED_EVENT_TYPE
