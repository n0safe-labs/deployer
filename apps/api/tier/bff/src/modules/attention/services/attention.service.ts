import { Context, Effect } from 'effect'

import type { AttentionItem } from '@deployer/bff-contracts'
import { nodesContract, reachabilityContract } from '@deployer/fleet-contracts'
import { approvalContract } from '@deployer/identity-contracts'
import { serviceContract } from '@deployer/project-contracts'
import { deploymentContract } from '@deployer/runtime-contracts'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import {
    optional,
    type Section,
} from '../../shared/services/screen-read.service'
import { AttentionRowBlockingError } from '../attention.errors'
import { AttentionClientsPort } from '../attention.ports'
import { deriveAttentionItems } from '../derive-attention-items'

import {
    AttentionStateService,
    type AttentionState,
} from './attention-state.service'

/** The queue as a screen reads it: the rows plus which source failed to answer. */
export type AttentionListView = {
    items: AttentionItem[]
    sections: Section[]
    generatedAt: string
}

export type AttentionFilter = 'open' | 'snoozed' | 'dismissed'

/** A snooze may never outlive the day: an outage must resurface (32:151-153). */
const MAX_SNOOZE_MS = 24 * 60 * 60 * 1000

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
     * In memory on purpose: persisting them needs the table this change may not
     * add. The ceiling is "age resets on restart"; the upgrade path is the
     * `attention_user_state` table named in the state service.
     */
    constructor(private readonly observed = new Map<string, string>()) {}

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
            const approval = clients.effectFor('identity', approvalContract)
            const nodes = clients.effectFor('fleet', nodesContract)
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            // Bound at the ROOT router and narrowed to `crud`, never `serviceCrudContract` alone: the `/services` prefix
            // lives on `serviceContract`, so a client built from the nested router calls `GET /` and the service
            // answers 404 (`Cannot GET /`).
            const services = clients.effectFor('project', serviceContract).crud
            const deployments = clients.effectFor('runtime', deploymentContract)

            const sections: Section[] = []

            const [
                approvals,
                admissions,
                servicePage,
                deploymentPage,
                nodePage,
                ingress,
            ] = yield* Effect.all([
                optional(
                    sections,
                    'approvals',
                    approval.list({
                        query: { status: 'pending', limit: 100 },
                    })
                ),
                optional(
                    sections,
                    'admissions',
                    nodes.listAdmissionRequests({
                        query: { status: 'pending' },
                    })
                ),
                optional(
                    sections,
                    'services',
                    services.list({ query: { limit: 100, offset: 0 } })
                ),
                optional(
                    sections,
                    'deployments',
                    deployments.list({
                        query: { limit: 100, offset: 0 },
                    })
                ),
                // A node that stops answering is an inbox row, not only a fleet
                // page fact (35 §5.2): the same registry the dashboard reads.
                optional(sections, 'nodes', nodes.listServers({})),
                optional(sections, 'ingress', reachability.getIngress({})),
            ] as const)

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

    /** The queue for one user, filtered by the view they asked for. */
    list(
        userId: string,
        filter: AttentionFilter = 'open'
    ): Effect.Effect<
        AttentionListView,
        never,
        AttentionClientsPort | AttentionStateService | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const stateService = yield* AttentionStateService
            const derived = yield* this.derive()
            const state = yield* stateService.load(userId)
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
        AttentionClientsPort | AttentionStateService | DatabasePort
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
        AttentionClientsPort | AttentionStateService | DatabasePort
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
        AttentionStateService | DatabasePort
    > {
        return Effect.gen(function* () {
            const stateService = yield* AttentionStateService
            yield* stateService.restore(userId, fingerprint)
        })
    }

    /**
     * Refuse to hide a blocking row.
     *
     * Checked against the CURRENT derivation, not the caller's payload: a stale
     * fingerprint that no longer matches a blocking row is inert (the stored entry
     * keys on evidence), and a fresh one is refused.
     */
    private assertQuietable(
        fingerprint: string
    ): Effect.Effect<void, AttentionRowBlockingError, AttentionClientsPort> {
        return Effect.gen({ self: this }, function* () {
            const derived = yield* this.derive()
            const target = derived.items.find(
                (item) => item.fingerprint === fingerprint
            )
            if (target?.severity === 'blocking') {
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
