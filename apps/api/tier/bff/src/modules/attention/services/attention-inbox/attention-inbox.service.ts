import { Context, Effect } from 'effect'

import type {
    InboxAttentionKind,
    InboxAttentionList,
    InboxAttentionSource,
    InboxBell,
    InboxFilter,
} from '@deployer/bff-contracts'
import type { IdentityAttentionItemSourceType as AttentionItemSourceType } from '@deployer/identity-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClients } from '@deployer/shared/server'

import {
    groupIncidents,
    incidentIdOf,
    incidentSeverityOf,
    incidentTitleOf,
    parseResourceKey,
    type IncidentRowView,
} from '../../../inbox/incident-read-model/incident-read-model'
import { IncidentRepository } from '../../../inbox/repositories/incident.repository'
import {
    optional,
    type Section,
} from '../../../../shared/screen-read/services/screen-read.service'
import {
    selectAttentionRows,
    type AttentionQueueFilter,
} from '../../attention-queue/attention-queue'
import { failedAttentionSources } from '../../attention-sources'
import {
    DELIVERY_FAILURE_WINDOW_MS,
    mergeAttentionItems,
    type IncidentAttentionSignal,
} from '../../merge-attention-items/merge-attention-items'
import { AttentionItemRepository } from '../../repositories/attention-item.repository'

import {
    ATTENTION_AGGREGATE_BUDGET_MS,
    AttentionService,
} from '../attention/attention.service'

import type {
    AttentionRow,
    AttentionSeverity,
    AttentionSharedWrite,
} from '../../attention-item.model'
import type { AttentionClientsPort } from '../../attention.clients.port'

/** Incidents older than a month are history; the inbox is about what is open now. */
const INCIDENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

export type AttentionInboxFilter = {
    readonly state: InboxFilter
    readonly kind?: InboxAttentionKind | undefined
    readonly source?: InboxAttentionSource | undefined
    readonly severity?: AttentionSeverity | undefined
    readonly limit?: number | undefined
    readonly offset?: number | undefined
}

/** The open incidents the inbox shows, already shaped for the merge. */
function incidentSignals(
    rows: readonly IncidentRowView[]
): IncidentAttentionSignal[] {
    return groupIncidents(rows).flatMap((generation) => {
        if (generation.state !== 'open') return []
        const id = incidentIdOf(generation.resourceKey, generation.openedAt)
        const resource = parseResourceKey(generation.resourceKey)
        const channels =
            generation.channelCount === 1
                ? '1 notification channel'
                : `${String(generation.channelCount)} notification channels`
        const notifications =
            generation.notifyCount === 1
                ? '1 notification'
                : `${String(generation.notifyCount)} notifications`
        return [
            {
                id,
                title: incidentTitleOf(
                    generation.eventType,
                    resource.id ?? generation.resourceKey
                ),
                detail: `${channels} · ${notifications}`,
                severity: incidentSeverityOf(generation.eventType),
                href: `/inbox/incidents/${encodeURIComponent(id)}`,
                sourceId: generation.resourceKey,
                serviceId: resource.type === 'service' ? resource.id : null,
                firstSeenAt: generation.openedAt,
            },
        ]
    })
}

const fallbackRow = (row: AttentionSharedWrite): AttentionRow => ({
    ...row,
    userId: null,
    seenAt: null,
    snoozedUntil: null,
    dismissedAt: null,
})

const describe = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

/**
 * The persisted attention inbox.
 *
 * ── WHY THE READ SYNCS AND THEN READS THE TABLE ────────────────────────────
 * Four of the ten families are derived from live sources; the event consumer adds
 * durable rows of its own. Persisting the derived ones on each read is what gives
 * every row a durable age, a per-user override and one bounded query for the bell,
 * while resolution stays automatic: the next sync resolves whatever the source no
 * longer reports. A dead source is named in `notChecked` and never resolves the
 * rows it used to own, so an outage cannot silently empty the queue.
 *
 * ── WHY EVERY LEG IS OPTIONAL ──────────────────────────────────────────────
 * Six reads and two store queries make total success unlikely on a bad day. A
 * failure is recorded per source and the answer still carries the rows that did
 * arrive; the alternative is an error page that tells the operator nothing.
 */
class AttentionInboxServiceImpl {
    /** Fold every source family and persist the shared conditions. */
    private sync(now: Date): Effect.Effect<
        {
            readonly sections: Section[]
            readonly fallback: AttentionSharedWrite[]
        },
        never,
        | AttentionService
        | AttentionClientsPort
        | IncidentRepository
        | AttentionItemRepository
        | ServiceClients | PlatformSecret
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const attention = yield* AttentionService
            const repository = yield* AttentionItemRepository
            const incidents = yield* IncidentRepository
            const sections: Section[] = []

            const [conditions, incidentPage, reviews, deliveries] =
                yield* Effect.all(
                    [
                        // Aggregate budget > the 2 s per-leg budget so the outer
                        // deadline cannot race the inner leg deadlines.
                        optional(
                            sections,
                            'attention',
                            attention.conditions(),
                            { timeoutMs: ATTENTION_AGGREGATE_BUDGET_MS }
                        ),
                        optional(
                            sections,
                            'incidents',
                            incidents.listRows({
                                since: new Date(
                                    now.getTime() - INCIDENT_WINDOW_MS
                                ).toISOString(),
                            })
                        ),
                        optional(
                            sections,
                            'access_reviews',
                            repository.listAccessReviewSignals(now)
                        ),
                        optional(
                            sections,
                            'deliveries',
                            repository.listFailedDeliveries(
                                new Date(
                                    now.getTime() - DELIVERY_FAILURE_WINDOW_MS
                                )
                            )
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

            // The six derived legs recorded their own failures; keep them beside
            // the three new ones so `notChecked` names exactly what is missing.
            if (conditions !== null) sections.push(...conditions.sections)

            const merged = mergeAttentionItems(
                {
                    derived: conditions?.items ?? [],
                    incidents: incidentSignals(incidentPage?.rows ?? []),
                    accessReviews: reviews ?? [],
                    deliveries: deliveries ?? [],
                },
                now
            )

            const stored = yield* repository
                .upsertShared(merged, { reopen: true })
                .pipe(
                    Effect.as(true),
                    Effect.catch((cause: unknown) =>
                        Effect.logWarning(
                            `attention sync could not persist: ${describe(cause)}`
                        ).pipe(Effect.as(false))
                    )
                )

            // Only a family whose source ANSWERED may be resolved. A dead source
            // must not clear the rows it used to own; that is the one failure a
            // "not checked" label cannot repair after the fact.
            const resolvedTypes: AttentionItemSourceType[] = []
            if (conditions !== null) {
                const answered = new Set(
                    conditions.sections
                        .filter((section) => section.ok)
                        .map((section) => section.name)
                )
                const sourceTypesBySection: Record<
                    string,
                    readonly AttentionItemSourceType[]
                > = {
                    approvals: ['approval'],
                    admissions: ['admission'],
                    deployments: ['deployment'],
                    nodes: ['node'],
                    ingress: ['edge', 'mesh'],
                }
                for (const [section, types] of Object.entries(
                    sourceTypesBySection
                )) {
                    if (answered.has(section)) resolvedTypes.push(...types)
                }
            }
            if (incidentPage !== null) resolvedTypes.push('incident')
            if (reviews !== null) resolvedTypes.push('access_review')
            if (deliveries !== null) resolvedTypes.push('delivery_failure')

            if (stored && resolvedTypes.length > 0) {
                yield* repository
                    .resolveAbsent(
                        merged.map((row) => row.fingerprint),
                        resolvedTypes,
                        now
                    )
                    .pipe(
                        Effect.catch((cause: unknown) =>
                            Effect.logWarning(
                                `attention sync could not resolve stale rows: ${describe(cause)}`
                            )
                        )
                    )
            } else if (!stored) {
                sections.push({
                    name: 'attention',
                    ok: false,
                    reason: 'the attention store refused the sync',
                })
            }

            return { sections, fallback: merged }
        })
    }

    /** The shared rows and this person's overrides, or null when unreadable. */
    private load(userId: string): Effect.Effect<
        {
            readonly shared: AttentionRow[]
            readonly userRows: AttentionRow[]
        } | null,
        never,
        AttentionItemRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AttentionItemRepository
            return yield* Effect.all(
                [repository.listShared(), repository.listUserRows(userId)],
                { concurrency: 'unbounded' }
            ).pipe(
                Effect.map(([shared, userRows]) => ({ shared, userRows })),
                Effect.catch((cause: unknown) =>
                    Effect.logWarning(
                        `attention store could not be read: ${describe(cause)}`
                    ).pipe(Effect.as(null))
                )
            )
        })
    }

    /** One page of the queue, filtered by state/kind/source/severity. */
    list(
        userId: string,
        filter: AttentionInboxFilter
    ): Effect.Effect<
        InboxAttentionList,
        never,
        | AttentionService
        | AttentionClientsPort
        | IncidentRepository
        | AttentionItemRepository
        | ServiceClients | PlatformSecret
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const now = new Date()
            const synced = yield* this.sync(now)
            const loaded = yield* this.load(userId)
            const sections = [...synced.sections]
            if (loaded === null) {
                sections.push({
                    name: 'attention',
                    ok: false,
                    reason: 'the attention store could not be read',
                })
            }

            const query: AttentionQueueFilter = {
                state: filter.state,
                ...(filter.kind === undefined ? {} : { kind: filter.kind }),
                ...(filter.source === undefined
                    ? {}
                    : { source: filter.source }),
                ...(filter.severity === undefined
                    ? {}
                    : { severity: filter.severity }),
            }
            const selected = selectAttentionRows(
                loaded ?? {
                    shared: synced.fallback.map(fallbackRow),
                    userRows: [],
                },
                query,
                now
            )
            const limit = filter.limit ?? 50
            const offset = filter.offset ?? 0
            const items = selected.slice(offset, offset + limit)

            return {
                items,
                meta: {
                    total: selected.length,
                    limit,
                    offset,
                    hasMore: offset + items.length < selected.length,
                },
                notChecked: failedAttentionSources(sections),
                generatedAt: now.toISOString(),
            }
        })
    }

    /**
     * The bell's counts.
     *
     * ── WHY IT SYNCS TOO ──────────────────────────────────────────────────────
     * A bell that read only what a previous screen had synced would show zero on
     * the first visit after a restart — a false success. Running the same sync
     * makes the count mean the same thing as the queue, and `notChecked` keeps a
     * failed source from rendering as "nothing needs you".
     */
    bell(
        userId: string
    ): Effect.Effect<
        InboxBell,
        never,
        | AttentionService
        | AttentionClientsPort
        | IncidentRepository
        | AttentionItemRepository
        | ServiceClients | PlatformSecret
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const now = new Date()
            const synced = yield* this.sync(now)
            const loaded = yield* this.load(userId)
            const sections = [...synced.sections]
            if (loaded === null) {
                sections.push({
                    name: 'attention',
                    ok: false,
                    reason: 'the attention store could not be read',
                })
            }

            const open = selectAttentionRows(
                loaded ?? {
                    shared: synced.fallback.map(fallbackRow),
                    userRows: [],
                },
                { state: 'open' },
                now
            )

            const byKind: Record<string, number> = {}
            let unseen = 0
            let blocking = 0
            let action = 0
            for (const item of open) {
                // Per-row seen stamp: a new evidence generation has no override, so
                // it is unseen. A re-observation of the same generation is not new.
                if (item.seenAt === null) unseen += 1
                if (item.severity === 'blocking') blocking += 1
                else action += 1
                byKind[item.kind] = (byKind[item.kind] ?? 0) + 1
            }

            return {
                unseen,
                blocking,
                action,
                byKind,
                generatedAt: now.toISOString(),
                notChecked: failedAttentionSources(sections),
            }
        })
    }
}

export type AttentionInboxServiceShape = AttentionInboxServiceImpl

export class AttentionInboxService extends Context.Service<
    AttentionInboxService,
    AttentionInboxServiceShape
>()('bff/AttentionInboxService') {
    static readonly live = AttentionInboxServiceImpl
}
