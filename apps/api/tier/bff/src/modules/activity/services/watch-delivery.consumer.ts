import { Context, Effect } from 'effect'
import * as z from 'zod/v4'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    DEFAULT_NOTIFICATION_PREFERENCES,
    NotificationControlRepository,
    preferenceSettingsOf,
} from '@deployer/shared/core/modules/notifications/index'

import { AttentionItemRepository } from '../../attention/repositories/attention-item.repository'

import type { AttentionUserWrite } from '../../attention/attention-item.model'

/** The name the outbox reports a stuck watch-delivery consumer under. */
export const WATCH_DELIVERY_CONSUMER_NAME = 'activity.watch'

/**
 * The fan-out event the project tier writes transactionally with every
 * activity row (see `modules/activity/domain/activity-event.ts` there).
 *
 * ── WHY THE PAYLOAD SHAPE IS RESTATED HERE ──────────────────────────────────
 * The BFF cannot import the project tier's module, so the consumer owns a
 * local copy of the payload schema. The two must stay in sync: the writer
 * validates with its contract before enqueueing, and this schema is the
 * reader's side of the same agreement. `metadata` is deliberately not part
 * of it — the writer never puts it on the envelope.
 */
export const PROJECT_ACTIVITY_RECORDED_EVENT_TYPE =
    'project.activity.recorded' as const

export const projectActivityRecordedPayloadSchema = z.object({
    activityId: z.string(),
    projectId: z.string(),
    kind: z.string(),
    actorId: z.string().nullable(),
    actorKind: z.string(),
    resourceKind: z.string(),
    resourceId: z.string(),
    resourceLabel: z.string().nullable(),
    href: z.string(),
    detail: z.string().nullable(),
    createdAt: z.string(),
    recipientUserIds: z.array(z.string()),
    mentionUserIds: z.array(z.string()),
})
export type ProjectActivityRecordedPayload = z.output<
    typeof projectActivityRecordedPayloadSchema
>

/**
 * One watch recipient's attention row.
 *
 * ── WHY `kind: 'watch'` CASTS ───────────────────────────────────────────────
 * The persisted attention vocabulary (`attentionItemKinds` /
 * `inboxAttentionKindSchema`) has no watch family yet — those enums live in
 * the schema and BFF contracts this module does not own. The D05 report
 * carries the exact primary-side additions (`'watch'` in both unions and in
 * `SOURCE_OF_KIND`); until they land the row persists (the DB column is open
 * text) under this family name instead of mislabelling a comment as a
 * service outage. The cast is the one deliberate lie to the type system, and
 * it is removed the moment the enums grow the family.
 */
export const WATCH_ATTENTION_KIND = 'watch' as const

export function watchFingerprint(activityId: string, userId: string): string {
    return `watch:${activityId}:${userId}`
}

export function toWatchUserRow(
    payload: ProjectActivityRecordedPayload,
    userId: string
): AttentionUserWrite {
    return {
        userId,
        conditionId: `project-activity:${payload.activityId}`,
        fingerprint: watchFingerprint(payload.activityId, userId),
        // See the class-level note: the 'watch' family is not in the
        // persisted vocabulary yet; the primary adds it (D05 report).
        kind: WATCH_ATTENTION_KIND as AttentionUserWrite['kind'],
        sourceType: WATCH_ATTENTION_KIND as AttentionUserWrite['sourceType'],
        sourceId: payload.activityId,
        projectId: payload.projectId,
        serviceId:
            payload.resourceKind === 'service' ? payload.resourceId : null,
        severity: 'action',
        title:
            payload.resourceLabel === null
                ? payload.kind
                : `${payload.resourceLabel} — ${payload.kind}`,
        detail: payload.detail ?? payload.kind,
        href: payload.href,
        ownerCapability: 'project:read',
        firstSeenAt: payload.createdAt,
        lastSeenAt: payload.createdAt,
        resolvedAt: null,
        seenAt: null,
        snoozedUntil: null,
        dismissedAt: null,
    }
}

/**
 * Parses one envelope into a watch delivery, or null when the event is not
 * ours or its payload does not match the writer's contract. A malformed OWN
 * event answers null (skip), not a retry loop: the writer validates before
 * enqueueing, so a mismatch is a version skew to surface in logs, and the
 * outbox catch-up would dead-letter it after its budget anyway.
 */
export function parseWatchDelivery(
    event: CoreDomainEventEnvelope
): ProjectActivityRecordedPayload | null {
    if (event.eventType !== PROJECT_ACTIVITY_RECORDED_EVENT_TYPE) return null
    const parsed = projectActivityRecordedPayloadSchema.safeParse(event.payload)
    return parsed.success ? parsed.data : null
}

/**
 * Watch delivery (`activity.watch`): `project.activity.recorded` → one
 * per-user attention row per recipient.
 *
 * ── WHY PER-USER ROWS AND NOT A SHARED ROW ──────────────────────────────────
 * A shared attention row is visible to EVERY operator; a watch is a personal
 * subscription. Each recipient gets their own override row
 * (`upsertUserRows`) under a fingerprint that names the activity AND the
 * person, so redelivery upserts the same row instead of duplicating it, and
 * one person's dismiss/snooze never hides another's delivery.
 *
 * ── PREFERENCES: MASTER SWITCH ONLY, BY THE EXISTING INBOX'S RULE ──────────
 * A recipient whose notification preferences are master-off (`enabled:
 * false`, or the defaults when they never saved any) gets no row. Quiet
 * hours are NOT applied here, deliberately: quiet hours govern push
 * channels in the shared dispatcher's delivery planner; an in-app attention
 * row is pull, not push — it waits in the inbox until the person opens it,
 * exactly as the existing attention consumer creates rows without consulting
 * quiet hours. Inventing a second quiet-hours interpretation for inbox rows
 * would fork the preference semantics.
 *
 * ── KNOWN READ-PATH LIMITATION (documented, not hidden) ────────────────────
 * The open inbox queue is built from SHARED rows plus per-user overrides of
 * those fingerprints (`selectAttentionRows`), so a per-user-only watch row
 * surfaces in the dismissed view today, not the open queue. Closing that is
 * an attention-module change this bundle must not make (forbidden paths);
 * the D05 report carries the exact snippet for the primary. The rows are
 * written correctly either way — delivery does not depend on the read path
 * catching up.
 */
class WatchDeliveryConsumerImpl {
    handle(event: CoreDomainEventEnvelope) {
        const payload = parseWatchDelivery(event)
        if (payload === null) return Effect.void

        return Effect.gen({ self: this }, function* () {
            const repository = yield* AttentionItemRepository
            const control = yield* NotificationControlRepository

            // The writer already excludes the actor; re-excluding here keeps
            // the consumer correct against a hand-written or replayed event.
            const recipients = payload.recipientUserIds.filter(
                (userId) => userId !== payload.actorId
            )

            const rows: AttentionUserWrite[] = []
            for (const userId of recipients) {
                const preferenceRow = yield* control.getPreferences(userId)
                const enabled =
                    preferenceRow === null
                        ? DEFAULT_NOTIFICATION_PREFERENCES.enabled
                        : preferenceSettingsOf(preferenceRow).enabled
                if (!enabled) continue
                rows.push(toWatchUserRow(payload, userId))
            }

            yield* repository.upsertUserRows(rows, {})
        })
    }
}

export type WatchDeliveryConsumerShape = {
    readonly handle: (
        event: CoreDomainEventEnvelope
    ) => Effect.Effect<
        void,
        unknown,
        AttentionItemRepository | NotificationControlRepository | DatabasePort
    >
}

export class WatchDeliveryConsumer extends Context.Service<
    WatchDeliveryConsumer,
    WatchDeliveryConsumerShape
>()('bff/WatchDeliveryConsumer') {
    static readonly live = WatchDeliveryConsumerImpl
}
