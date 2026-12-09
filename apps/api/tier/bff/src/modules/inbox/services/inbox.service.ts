import { Context, Effect } from 'effect'

import type {
    InboxApprovalDecision,
    InboxApprovalList,
    InboxFilter,
    InboxList,
    InboxNotCheckedDetail,
    InboxSource,
} from '@deployer/bff-contracts'
import { approvalContract } from '@deployer/identity-contracts'

import { AttentionClientsPort } from '../../attention/attention.ports'
import { AttentionService } from '../../attention/services/attention.service'
import {
    optional,
    type Section,
} from '../../shared/services/screen-read.service'
import { failedSources, toInboxItem } from '../inbox-items'

/** Every pending request an approver could act on; one page is wider than a queue should be. */
const APPROVAL_PAGE = 100

const INBOX_SOURCES = [
    'approvals',
    'admissions',
    'services',
    'deployments',
    'nodes',
    'ingress',
] as const satisfies readonly InboxSource[]

const KNOWN_SOURCES: ReadonlySet<string> = new Set(INBOX_SOURCES)

/**
 * The whole fan-out may take this long before the inbox answers with an empty queue.
 *
 * ── WHY A SCREEN BUDGET, NOT THE SOURCE BUDGET ──────────────────────────────
 * Each source already has its own short read budget, but six sources that each answer
 * just under it can still hold the screen far longer than a person will wait. The
 * aggregation deadline is the promise the inbox makes; past it, the answer says
 * "not checked" instead of leaving the page spinning.
 */
export const DEFAULT_INBOX_TIMEOUT_MS = 3_500

const iso = (value: string | Date): string => new Date(value).toISOString()

/** True for the source names the inbox contract can name. */
function isInboxSource(name: string): name is InboxSource {
    return KNOWN_SOURCES.has(name)
}

/** The failed sections the contract can name, with the reason they did not answer. */
function failedSourceDetails(
    sections: readonly Section[]
): InboxNotCheckedDetail[] {
    return sections.flatMap((section) => {
        if (section.ok || !isInboxSource(section.name)) return []
        return [
            {
                source: section.name,
                reason: section.reason ?? 'source did not answer',
                ...(section.latencyMs === undefined
                    ? {}
                    : { latencyMs: section.latencyMs }),
                ...(section.timedOut === true ? { timedOut: true } : {}),
            },
        ]
    })
}

/**
 * The Inbox screen's reads and writes.
 *
 * ── WHY THIS IS THIN ────────────────────────────────────────────────────────
 * The derivation of the rows, the per-user seen / snooze / dismiss state and the refusal to hide
 * a blocking row all live in `AttentionService` (read-only for this module). This service only
 * shapes its answer for the screen: the dashboard route each row leads to, which row opens an
 * approval, and which rows may be quieted.
 *
 * ── WHY APPROVAL DECISIONS ARE FORWARDED, NOT DECIDED ───────────────────────
 * Identity owns the rules: the caller needs `approval:approve` and a fresh proof of presence,
 * cannot decide their own request, and cannot reopen one that expired or was decided. The BFF
 * forwards the caller's credentials, reshapes the answer, and lets identity's refusal reach the
 * person unchanged.
 */
class InboxServiceImpl {
    /**
     * The queue for one user, filtered by the view they asked for.
     *
     * ── WHY THE WHOLE READ HAS A DEADLINE ───────────────────────────────────
     * The attention fan-out already tolerates one dead source, but a BFF that is wedged
     * behind all six still never answers. The dashboard proxy bounds the wait at its own
     * layer; this budget makes the BFF answer HONESTLY first, naming every source it did
     * not check instead of returning a gateway error with no payload.
     */
    list(
        userId: string,
        filter: InboxFilter,
        options: { timeoutMs?: number } = {}
    ) {
        const timeoutMs = options.timeoutMs ?? DEFAULT_INBOX_TIMEOUT_MS
        return Effect.gen(function* () {
            const attention = yield* AttentionService
            const view = yield* attention.list(userId, filter).pipe(
                Effect.timeoutOrElse({
                    duration: timeoutMs,
                    orElse: () => Effect.succeed(null),
                })
            )
            if (view === null) {
                const reason = `inbox aggregation timed out after ${String(timeoutMs)}ms`
                const timedOut: InboxList = {
                    items: [],
                    notChecked: [...INBOX_SOURCES],
                    notCheckedDetails: INBOX_SOURCES.map((source) => ({
                        source,
                        reason,
                        timedOut: true,
                    })),
                    generatedAt: new Date().toISOString(),
                }
                return timedOut
            }
            const list: InboxList = {
                items: view.items.map(toInboxItem),
                notChecked: failedSources(view.sections, INBOX_SOURCES),
                notCheckedDetails: failedSourceDetails(view.sections),
                generatedAt: view.generatedAt,
            }
            return list
        })
    }

    /** One watermark for the whole queue. */
    markSeen(userId: string) {
        return Effect.gen(function* () {
            const attention = yield* AttentionService
            const seenAt = yield* attention.markSeen(userId)
            return { seenAt }
        })
    }

    /** Quiet one non-blocking row until `until` (the attention service caps it at a day). */
    snooze(userId: string, fingerprint: string, until: string) {
        return Effect.gen(function* () {
            const attention = yield* AttentionService
            yield* attention.snooze(userId, fingerprint, until)
            return { ok: true }
        })
    }

    /** Dismiss one non-blocking row until its evidence changes. */
    dismiss(userId: string, fingerprint: string) {
        return Effect.gen(function* () {
            const attention = yield* AttentionService
            yield* attention.dismiss(userId, fingerprint)
            return { ok: true }
        })
    }

    /** Undo a snooze or a dismissal: the row is back in the open queue. */
    restore(userId: string, fingerprint: string) {
        return Effect.gen(function* () {
            const attention = yield* AttentionService
            yield* attention.restore(userId, fingerprint)
            return { ok: true }
        })
    }

    /** The pending approval requests, with the caller's own marked. */
    listApprovals(userId: string) {
        return Effect.gen(function* () {
            const clients = yield* AttentionClientsPort
            const approval = clients.effectFor('identity', approvalContract)
            const sections: Section[] = []
            const page = yield* optional(
                sections,
                'approvals',
                approval.list({
                    query: { status: 'pending', limit: APPROVAL_PAGE },
                })
            )
            const list: InboxApprovalList = {
                items: (page?.data ?? []).map((request) => ({
                    id: request.id,
                    permission: request.permission,
                    requesterName: request.requesterName,
                    isOwn: request.requesterId === userId,
                    reason: request.reason,
                    scope: request.scope,
                    actionHash: request.actionHash,
                    approvals: request.approvals,
                    requiredApprovals: request.requiredApprovals,
                    createdAt: iso(request.createdAt),
                    expiresAt: iso(request.expiresAt),
                })),
                notChecked: failedSources(sections, ['approvals'] as const),
                generatedAt: new Date().toISOString(),
            }
            return list
        })
    }

    /** Approve or deny one request; identity enforces everything and its refusal is not masked. */
    decideApproval(
        id: string,
        decision: 'approve' | 'deny',
        reason: string | undefined
    ) {
        return Effect.gen(function* () {
            const clients = yield* AttentionClientsPort
            const approval = clients.effectFor('identity', approvalContract)
            const decided = yield* approval.decide({
                params: { id },
                body:
                    reason === undefined ? { decision } : { decision, reason },
            })
            const result: InboxApprovalDecision = {
                id: decided.id,
                status: decided.status,
                approvals: decided.approvals,
                requiredApprovals: decided.requiredApprovals,
            }
            return result
        })
    }
}

export type InboxServiceShape = InboxServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class InboxService extends Context.Service<
    InboxService,
    InboxServiceShape
>()('bff/InboxService') {
    static readonly live = InboxServiceImpl
}
