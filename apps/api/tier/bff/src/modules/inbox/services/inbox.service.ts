import { Context, Effect } from 'effect'

import type {
    InboxApprovalDecision,
    InboxApprovalList,
    InboxFilter,
    InboxList,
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
] as const

const iso = (value: string | Date): string => new Date(value).toISOString()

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
    /** The queue for one user, filtered by the view they asked for. */
    list(userId: string, filter: InboxFilter) {
        return Effect.gen(function* () {
            const attention = yield* AttentionService
            const view = yield* attention.list(userId, filter)
            const list: InboxList = {
                items: view.items.map(toInboxItem),
                notChecked: failedSources(view.sections, INBOX_SOURCES),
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
