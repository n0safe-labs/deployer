import { Context, Effect } from 'effect'

import type { AttentionItem } from '@deployer/bff-contracts'
import { nodesContract, reachabilityContract } from '@deployer/fleet-contracts'
import { approvalContract } from '@deployer/identity-contracts'
import { serviceContract } from '@deployer/project-contracts'
import { deploymentContract } from '@deployer/runtime-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import {
    DEFAULT_SOURCE_TIMEOUT_MS,
    SLOW_SOURCE_THRESHOLD_MS,
    optional,
    type Section,
} from '../../../../shared/screen-read/services/screen-read.service'
import { AttentionRowBlockingError } from '../../attention.errors'
import { AttentionClientsPort } from '../../attention.clients.port'
import { deriveAttentionItems } from '../../derive-attention-items/derive-attention-items'
import {
    AttentionItemRepository,
    type AttentionItemRepositoryShape,
} from '../../repositories/attention-item.repository'

import {
    AttentionStateService,
    type AttentionState,
} from '../attention-state/attention-state.service'

/** The queue as a screen reads it: the rows plus which source failed to answer. */
export type AttentionListView = {
    items: AttentionItem[]
    sections: Section[]
    generatedAt: string
}

export type AttentionFilter = 'open' | 'snoozed' | 'dismissed'

/** A snooze may never outlive the day: an outage must resurface (32:151-153). */
const MAX_SNOOZE_MS = 24 * 60 * 60 * 1000

/**
 * Outer budget for the whole attention fan-out (`attention` in the inbox,
 * `needsYou` on the Board).
 *
 * Each leg is bounded by `DEFAULT_SOURCE_TIMEOUT_MS` (2 s) and the six run
 * concurrently, so the reply is due right around 2 s. An outer 2 s deadline would
 * race the inner 2 s leg deadlines and kill a response whose sections were about
 * to resolve. 2.5 s gives one leg budget plus headroom for the user-state read and
 * scheduling, while still bounding a wedged aggregate. Keep this strictly greater
 * than `DEFAULT_SOURCE_TIMEOUT_MS`.
 */
export const ATTENTION_AGGREGATE_BUDGET_MS = DEFAULT_SOURCE_TIMEOUT_MS + 500

/** One-line per-leg breakdown for the aggregate fan-out log. */
function formatAttentionBreakdown(sections: readonly Section[]): string {
    return sections
        .map((section) => {
            const fields = [
                `leg=${section.name}`,
                `latencyMs=${String(section.latencyMs ?? 0)}`,
                `timedOut=${String(section.timedOut === true)}`,
                `ok=${String(section.ok)}`,
            ]
            if (section.budgetMs !== undefined) {
                fields.push(`budgetMs=${String(section.budgetMs)}`)
            }
            if (section.denied === true) fields.push('denied=true')
            return `{${fields.join(' ')}}`
        })
        .join(' ')
}

/**
 * Log once when the fan-out was slow or incomplete, with every leg's timing.
 *
 * A single aggregate line per derivation (plus `optional`'s existing per-source
 * failure warning) keeps the operator from having to correlate six unrelated log
 * lines to see which leg held the screen.
 */
function logAttentionBreakdownIfSlow(
    sections: readonly Section[],
    totalLatencyMs: number
): Effect.Effect<void> {
    const slowOrIncomplete =
        totalLatencyMs >= SLOW_SOURCE_THRESHOLD_MS ||
        sections.some(
            (section) =>
                !section.ok ||
                section.timedOut === true ||
                (section.latencyMs ?? 0) >= SLOW_SOURCE_THRESHOLD_MS
        )
    if (!slowOrIncomplete) return Effect.void
    return Effect.logWarning(
        `Attention fan-out slow or incomplete: totalLatencyMs=${String(totalLatencyMs)} legs=[${formatAttentionBreakdown(sections)}]`
    )
}

/** Stamp a row with the user's watermark and its active snooze, if any. */
function toViewItem(
    item: AttentionItem,
    state: AttentionState,
    now: number
): AttentionItem {
    const until = state.snoozed[item.fingerprint]
    return {
        ...item,
        seenAt:
            state.seenAt !== null &&
            Date.parse(item.createdAt) <= Date.parse(state.seenAt)
                ? state.seenAt
                : null,
        snoozedUntil:
            until !== undefined && Date.parse(until) > now ? until : null,
    }
}

/**
 * The operations inbox: derive every open condition, then apply one user's state.
 *
 * ── WHY DERIVATION LIVES HERE AND NOT IN THE FRONT ──────────────────────────
 * The front already makes four reads to build the same rows (46:129), which means
 * the dashboard, the inbox and the bell each decide what "needs you" means — the
 * duplication 32 exists to delete. One derivation answers all three from one
 * procedure, and a resolved source stops producing a row without any write.
 *
 * ── WHY EVERY SOURCE IS OPTIONAL ────────────────────────────────────────────
 * A dead runtime must not blank the inbox while four sources still have rows. Each
 * leg is folded under `optional`, so the payload names the source that did not
 * answer instead of turning a partial failure into a total one.
 */
class AttentionServiceImpl {
    /**
     * First-seen stamps for rows whose source carries no timestamp (edge, mesh).
     *
     * In memory on purpose: persisting them needs `attention_items`, which the
     * inbox owns. The v2 sync writes the durable row; the Board's read keeps this
     * map so it does not need the store to render an age. The ceiling is "age
     * resets on Board restart"; the inbox is authoritative once it has synced.
     */
    constructor(
        private readonly observed = new Map<string, string>(),
        /**
         * Reads a persisted row when the six derived families do not contain the
         * fingerprint. The v2 families (incident, access review, failed delivery,
         * service event) are only in the table, and the blocking-refusal rule must
         * apply to them too. A stateless default keeps `BoardModule` unchanged.
         */
        private readonly repository: AttentionItemRepositoryShape = new AttentionItemRepository.live()
    ) {}

    private firstSeenAt(baseFingerprint: string): string {
        const known = this.observed.get(baseFingerprint)
        if (known !== undefined) return known
        const now = new Date().toISOString()
        this.observed.set(baseFingerprint, now)
        return now
    }

    /**
     * Forget generations of conditions that are no longer present.
     *
     * Runs after every derivation: a dismissed edge or mesh row comes back when the
     * condition clears and returns, because the return gets a fresh generation token
     * (and therefore a different fingerprint). Without this, the in-memory map would
     * keep the first token forever and a new outage would stay hidden.
     */
    private forgetAbsent(active: ReadonlySet<string>): void {
        for (const key of this.observed.keys()) {
            if (!active.has(key)) this.observed.delete(key)
        }
    }

    /** Every currently-open condition, before any user's state is applied. */
    private derive(): Effect.Effect<
        { items: AttentionItem[]; sections: Section[] },
        never,
        AttentionClientsPort
    > {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* AttentionClientsPort

            // Namespace contracts, not each service's combined router: the combined
            // one declares `list`/`findById` on two namespaces at once, and the
            // documented client form binds one namespace per call.
            const approval = clients.bindEffect('identity', approvalContract)
            const nodes = clients.bindEffect('fleet', nodesContract)
            const reachability = clients.bindEffect(
                'fleet',
                reachabilityContract
            )
            // Bound at the ROOT router and narrowed to `crud`, never `serviceCrudContract` alone: the `/services` prefix
            // lives on `serviceContract`, so a client built from the nested router calls `GET /` and the service
            // answers 404 (`Cannot GET /`).
            const services = clients.bindEffect('project', serviceContract).crud
            const deployments = clients.bindEffect('runtime', deploymentContract)

            // One sections array per leg, merged in fixed order below: the legs
            // run concurrently, so a shared array would order rows by completion
            // time instead of source order.
            const legSections = {
                approvals: [] as Section[],
                admissions: [] as Section[],
                services: [] as Section[],
                deployments: [] as Section[],
                nodes: [] as Section[],
                ingress: [] as Section[],
            }
            const startedAt = Date.now()

            const [
                approvals,
                admissions,
                servicePage,
                deploymentPage,
                nodePage,
                ingress,
            ] = yield* Effect.all(
                [
                    optional(
                        legSections.approvals,
                        'approvals',
                        approval.list({
                            query: { status: 'pending', limit: 100 },
                        })
                    ),
                    optional(
                        legSections.admissions,
                        'admissions',
                        nodes.listAdmissionRequests({
                            query: { status: 'pending' },
                        })
                    ),
                    optional(
                        legSections.services,
                        'services',
                        services.list({ query: { limit: 100, offset: 0 } })
                    ),
                    optional(
                        legSections.deployments,
                        'deployments',
                        deployments.list({
                            query: { limit: 100, offset: 0 },
                        })
                    ),
                    // A node that stops answering is an inbox row, not only a fleet
                    // page fact (35 §5.2): the same registry the dashboard reads.
                    optional(
                        legSections.nodes,
                        'nodes',
                        nodes.listServers({})
                    ),
                    optional(
                        legSections.ingress,
                        'ingress',
                        reachability.getIngress({})
                    ),
                ] as const,
                // Independent reads: run them together so six slow sources cost
                // one 2 s leg budget instead of six sequential ones.
                { concurrency: 'unbounded' }
            )
            const sections: Section[] = [
                ...legSections.approvals,
                ...legSections.admissions,
                ...legSections.services,
                ...legSections.deployments,
                ...legSections.nodes,
                ...legSections.ingress,
            ]
            const totalLatencyMs = Date.now() - startedAt
            yield* logAttentionBreakdownIfSlow(sections, totalLatencyMs)

            return {
                items: this.deriveItems({
                    approvals: approvals?.data ?? [],
                    admissions: admissions?.items ?? [],
                    services: servicePage?.data ?? [],
                    deployments: deploymentPage?.data ?? [],
                    nodes: nodePage?.items ?? [],
                    ingress: ingress ?? null,
                }),
                sections,
            }
        })
    }

    /** Fold the sources and drop the generation tokens of conditions that are gone. */
    private deriveItems(
        sources: Parameters<typeof deriveAttentionItems>[0]
    ): AttentionItem[] {
        const active = new Set<string>()
        const items = deriveAttentionItems(sources, (baseFingerprint) => {
            active.add(baseFingerprint)
            return this.firstSeenAt(baseFingerprint)
        })
        this.forgetAbsent(active)
        return items
    }

    /**
     * Every currently-open condition before any user's state is applied.
     *
     * ── WHY THIS IS PUBLIC ─────────────────────────────────────────────────────
     * The v2 inbox persists these six families as shared rows, and it must derive
     * them exactly as the Board does. Exposing the one projection keeps the two
     * screens from growing a second fan-out that can disagree about what a row is.
     */
    conditions(): Effect.Effect<
        { items: AttentionItem[]; sections: Section[] },
        never,
        AttentionClientsPort
    > {
        return this.derive()
    }

    /** The queue for one user, filtered by the view they asked for. */
    list(
        userId: string,
        filter: AttentionFilter = 'open'
    ): Effect.Effect<
        AttentionListView,
        never,
        AttentionClientsPort | AttentionStateService | ServiceClients | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const stateService = yield* AttentionStateService
            // The user's state read is independent of the source fan-out; run
            // them together so the aggregate stays within the outer budget.
            const [derived, state] = yield* Effect.all(
                [this.derive(), stateService.load(userId)] as const,
                { concurrency: 'unbounded' }
            )
            const now = Date.now()
            const dismissed = new Set(state.dismissed)

            const items = derived.items
                .map((item) => toViewItem(item, state, now))
                .filter((item) => {
                    if (filter === 'dismissed') {
                        return dismissed.has(item.fingerprint)
                    }
                    if (filter === 'snoozed')
                        return (
                            item.snoozedUntil !== null &&
                            !dismissed.has(item.fingerprint)
                        )
                    return (
                        item.snoozedUntil === null &&
                        !dismissed.has(item.fingerprint)
                    )
                })

            return {
                items,
                sections: derived.sections,
                generatedAt: new Date().toISOString(),
            }
        })
    }

    /** One write for the whole queue's watermark. */
    markSeen(userId: string) {
        return Effect.gen(function* () {
            const stateService = yield* AttentionStateService
            return yield* stateService.markSeen(userId)
        })
    }

    /** Quiet one non-blocking row until `until` (capped at a day). */
    snooze(
        userId: string,
        fingerprint: string,
        until: string
    ): Effect.Effect<
        void,
        AttentionRowBlockingError | StorageFailure,
        AttentionClientsPort | AttentionStateService | ServiceClients | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertQuietable(fingerprint)
            const stateService = yield* AttentionStateService
            const capped = new Date(
                Math.min(Date.parse(until), Date.now() + MAX_SNOOZE_MS)
            ).toISOString()
            yield* stateService.snooze(userId, fingerprint, capped)
        })
    }

    /** Dismiss one non-blocking row until its evidence changes. */
    dismiss(
        userId: string,
        fingerprint: string
    ): Effect.Effect<
        void,
        AttentionRowBlockingError | StorageFailure,
        AttentionClientsPort | AttentionStateService | ServiceClients | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertQuietable(fingerprint)
            const stateService = yield* AttentionStateService
            yield* stateService.dismiss(userId, fingerprint)
        })
    }

    /** Undo a snooze or a dismissal; a blocking row is never restored into hiding. */
    restore(
        userId: string,
        fingerprint: string
    ): Effect.Effect<
        void,
        StorageFailure,
        AttentionStateService | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const stateService = yield* AttentionStateService
            yield* stateService.restore(userId, fingerprint)
        })
    }

    /**
     * Refuse to hide a blocking row.
     *
     * Checked against the CURRENT derivation first, then against the persisted
     * shared row for the families the Board does not derive (incidents, access
     * reviews, failed deliveries, service events). A stale fingerprint that matches
     * neither is inert: the stored entry keys on evidence, so it can never hide a
     * different row.
     */
    private assertQuietable(
        fingerprint: string
    ): Effect.Effect<
        void,
        AttentionRowBlockingError | StorageFailure,
        AttentionClientsPort | ServiceClients | PlatformSecret
    > {
        return Effect.gen({ self: this }, function* () {
            const derived = yield* this.derive()
            const target = derived.items.find(
                (item) => item.fingerprint === fingerprint
            )
            const persisted =
                target === undefined
                    ? yield* this.repository.findShared(fingerprint)
                    : null
            const severity = target?.severity ?? persisted?.severity
            if (severity === 'blocking') {
                return yield* Effect.fail(
                    new AttentionRowBlockingError({ fingerprint })
                )
            }
        })
    }
}

/** The queue shape is the implementation's own, so a spec can instantiate `.live`. */
export type AttentionServiceShape = AttentionServiceImpl

export class AttentionService extends Context.Service<
    AttentionService,
    AttentionServiceShape
>()('bff/AttentionService') {
    static readonly live = AttentionServiceImpl
}
