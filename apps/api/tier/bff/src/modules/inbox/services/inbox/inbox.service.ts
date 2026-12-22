import { Context, Effect } from 'effect'

import type {
    InboxApprovalAction,
    InboxApprovalActionInput,
    InboxApprovalDecision,
    InboxApprovalList,
    InboxApprovalRequireAction,
    InboxApprovalRequireActionInput,
    InboxFilter,
    InboxList,
} from '@deployer/bff-contracts'
import { approvalContract } from '@deployer/identity-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { signSystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { ServiceClient } from '@deployer/shared/server'

import {
    optional,
    type Section,
} from '../../../../shared/screen-read/services/screen-read.service'
import { ATTENTION_SOURCES } from '../../../attention/attention-sources'
import { AttentionClientsPort } from '../../../attention/attention.clients.port'
import { AttentionService } from '../../../attention/services/attention/attention.service'
import {
    AttentionInboxService,
    type AttentionInboxFilter,
} from '../../../attention/services/attention-inbox/attention-inbox.service'
import { failedSources, toInboxItem } from '../../inbox-items/inbox-items'
import { InboxApprovalRefusedError } from '../../inbox.errors'

/** Every pending request an approver could act on; one page is wider than a queue should be. */
const APPROVAL_PAGE = 100

const INBOX_SOURCES = ATTENTION_SOURCES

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

const approvalLink = (id: string): string =>
    `/inbox?approval=${encodeURIComponent(id)}`

const isApprovalExpired = (
    status: string,
    expiresAt: string | Date,
    nowMs: number = Date.now()
): boolean =>
    status === 'expired' ||
    ((status === 'pending' || status === 'approved') &&
        new Date(expiresAt).getTime() <= nowMs)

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
            const attention = yield* AttentionInboxService
            // One wide page: this screen searches locally and paginates its own
            // slice, and the queue is a page of open conditions, not a ledger.
            const view = yield* attention
                .list(userId, { state: filter, limit: 100, offset: 0 })
                .pipe(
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
                notChecked: view.notChecked,
                generatedAt: view.generatedAt,
            }
            return list
        })
    }

    /**
     * The v2 attention page: the queue with its filters and its own pagination.
     *
     * `list` above stays the Board-compatible shape (one wide page mapped to
     * `InboxItem`); this answers the contract the inbox screen's filters use.
     */
    attention(userId: string, query: AttentionInboxFilter) {
        return Effect.gen(function* () {
            const attention = yield* AttentionInboxService
            return yield* attention.list(userId, query)
        })
    }

    /** The bell's unseen/blocking/action counts. */
    bell(userId: string) {
        return Effect.gen(function* () {
            const attention = yield* AttentionInboxService
            return yield* attention.bell(userId)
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
            const now = Date.now()
            const list: InboxApprovalList = {
                items: (page?.data ?? []).map((request) => ({
                    id: request.id,
                    permission: request.permission,
                    requesterName: request.requesterName,
                    isOwn: request.requesterId === userId,
                    reason: request.reason,
                    scope: request.scope,
                    actionHash: request.actionHash,
                    actionType: request.actionType ?? null,
                    actionId: request.actionId ?? null,
                    resourceHash: request.resourceHash ?? null,
                    status: request.status,
                    expired: isApprovalExpired(
                        request.status,
                        request.expiresAt,
                        now
                    ),
                    consumedAt:
                        request.consumedAt === null
                            ? null
                            : iso(request.consumedAt),
                    to: approvalLink(request.id),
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
                actionType: decided.actionType ?? null,
                actionId: decided.actionId ?? null,
                resourceHash: decided.resourceHash ?? null,
                expired: isApprovalExpired(decided.status, decided.expiresAt),
                expiresAt: iso(decided.expiresAt),
                consumedAt:
                    decided.consumedAt === null
                        ? null
                        : iso(decided.consumedAt),
                to: approvalLink(decided.id),
                approvals: decided.approvals,
                requiredApprovals: decided.requiredApprovals,
            }
            return result
        })
    }

    /** Create an action-bound approval request for the signed-in caller. */
    requestApprovalAction(userId: string, input: InboxApprovalActionInput) {
        return Effect.gen(function* () {
            const clients = yield* AttentionClientsPort
            const approval = clients.effectFor('identity', approvalContract)
            const requested = yield* approval.requestAction({
                body: {
                    actionType: input.actionType,
                    actionId: input.actionId,
                    resourceHash: input.resourceHash,
                    ...(input.permission === undefined
                        ? {}
                        : { permission: input.permission }),
                    scope: input.scope ?? {},
                    reason: input.reason,
                    ...(input.ttlSec === undefined
                        ? {}
                        : { ttlSec: input.ttlSec }),
                    ...(input.requiredApprovals === undefined
                        ? {}
                        : { requiredApprovals: input.requiredApprovals }),
                },
            })
            const result: InboxApprovalAction = {
                id: requested.id,
                permission: requested.permission,
                requesterId: requested.requesterId,
                requesterName: requested.requesterName,
                via: requested.via,
                scope: requested.scope,
                actionHash: requested.actionHash,
                actionType: requested.actionType ?? null,
                actionId: requested.actionId ?? null,
                resourceHash: requested.resourceHash ?? null,
                reason: requested.reason,
                requiredApprovals: requested.requiredApprovals,
                status: requested.status,
                ttlSec: requested.ttlSec,
                expiresAt: iso(requested.expiresAt),
                consumedAt:
                    requested.consumedAt === null
                        ? null
                        : iso(requested.consumedAt),
                createdAt: iso(requested.createdAt),
                approvals: requested.approvals,
            }
            // Identity binds the request to the forwarded caller; userId is
            // the BFF's authenticated subject and must agree with the row.
            if (result.requesterId !== userId) {
                return yield* Effect.fail(
                    new InboxApprovalRefusedError({
                        reason: 'approval_requester_mismatch: identity bound the request to a different caller',
                    })
                )
            }
            return result
        })
    }

    /**
     * Consume the exact action-bound approval for the signed-in caller.
     *
     * Identity's peer guard requires a system-actor claim whose subject is the
     * requester; the BFF signs it with the platform secret, never trusting a
     * requester id from the request body.
     */
    requireApprovalAction(
        userId: string,
        input: InboxApprovalRequireActionInput
    ) {
        return Effect.gen(function* () {
            const secrets = yield* PlatformSecret
            const secret = yield* secrets.get()
            if (secret === null || secret === '') {
                return yield* Effect.fail(
                    new InboxApprovalRefusedError({
                        reason: 'approval_unavailable: the platform secret is not configured',
                    })
                )
            }
            const token = yield* Effect.try({
                try: () =>
                    signSystemActorClaim(
                        {
                            source: 'bff-mcp-approval',
                            subject: userId,
                            aud: 'identity',
                        },
                        secret
                    ),
                catch: (cause) =>
                    new InboxApprovalRefusedError({
                        reason: `approval_unavailable: ${cause instanceof Error ? cause.message : String(cause)}`,
                    }),
            })
            const client = new ServiceClient.live().systemActorClientFor(
                'identity',
                approvalContract,
                token
            )
            const result = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const allowed = await client.requireAction({
                        requesterId: userId,
                        actionType: input.actionType,
                        actionId: input.actionId,
                        resourceHash: input.resourceHash,
                        ...(input.permission === undefined
                            ? {}
                            : { permission: input.permission }),
                    })
                    signal.throwIfAborted()
                    return allowed
                },
                catch: (cause) =>
                    new InboxApprovalRefusedError({
                        reason:
                            cause instanceof Error
                                ? cause.message
                                : String(cause),
                    }),
            })
            const response: InboxApprovalRequireAction = { allowed: true }
            return result.allowed === true
                ? response
                : yield* Effect.fail(
                      new InboxApprovalRefusedError({
                          reason: 'approval_required: the exact action was not approved',
                      })
                  )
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
