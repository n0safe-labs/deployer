/**
 * Endpoint-backed replay handlers for the three allowlisted safe actions.
 *
 * ── LIMITATION (honest, not hidden) ────────────────────────────────────────
 * The current BFF contracts (`comments.create`, `inbox.approvalDecide`,
 * `inbox.incidentAck`) accept no `Idempotency-Key` header or field. These
 * handlers receive the whole `OutboxItem` (with its stable `idempotencyKey`)
 * so a future contract can forward it, but today they invent no server
 * support. Duplicate safety is the fresh read in `revalidate` plus the fact
 * that `execute` only runs after it and success is only recorded when the
 * mutation resolves.
 */

import { commentsEndpoints } from '@/domains/comments/endpoints'
import { inboxEndpoints } from '@/domains/inbox/endpoints'
import { isForbiddenError, isNotFound } from '@/lib/errors/http-errors'
import type {
    OutboxItem,
    OutboxReplayHandlers,
    OutboxRevalidateResult,
} from '@/lib/offline/outbox'

import {
    approvalTargetConflict,
    commentTargetConflict,
    incidentTargetConflict,
} from '../model'

function isTerminalReadError(error: unknown): boolean {
    return isForbiddenError(error) || isNotFound(error)
}

async function revalidateItem(
    item: OutboxItem
): Promise<OutboxRevalidateResult> {
    if (item.kind === 'comment.create') {
        const payload = item.payload
        try {
            const page = await commentsEndpoints.list.call({
                query: {
                    ...(payload.projectId === undefined ||
                    payload.projectId === null
                        ? {}
                        : { projectId: payload.projectId }),
                    resourceKind: payload.resourceKind,
                    resourceId: payload.resourceId,
                    page: 1,
                    pageSize: 100,
                },
            })
            const conflict = commentTargetConflict(payload, page)
            return conflict === null
                ? { ok: true }
                : { ok: false, reason: conflict }
        } catch (error) {
            if (isTerminalReadError(error)) {
                return {
                    ok: false,
                    reason: 'The target thread is no longer readable, so the comment was not posted.',
                }
            }
            throw error
        }
    }
    if (item.kind === 'approval.decide') {
        const payload = item.payload
        try {
            const list = await inboxEndpoints.approvalList.call({})
            const target = list.items.find(
                (entry) => entry.id === payload.approvalId
            )
            const conflict = approvalTargetConflict(target, Date.now())
            return conflict === null
                ? { ok: true }
                : { ok: false, reason: conflict }
        } catch (error) {
            if (isTerminalReadError(error)) {
                return {
                    ok: false,
                    reason: 'The approval list is no longer readable, so the decision was not sent.',
                }
            }
            throw error
        }
    }
    const payload = item.payload
    try {
        const detail = await inboxEndpoints.incidentGet.call({
            params: { incidentId: payload.incidentId },
        })
        const conflict = incidentTargetConflict(detail.incident)
        return conflict === null
            ? { ok: true }
            : { ok: false, reason: conflict }
    } catch (error) {
        if (isTerminalReadError(error)) {
            return {
                ok: false,
                reason: 'The incident is no longer readable, so the acknowledgement was not sent.',
            }
        }
        throw error
    }
}

async function executeItem(item: OutboxItem): Promise<void> {
    if (item.kind === 'comment.create') {
        const payload = item.payload
        await commentsEndpoints.create.call({
            ...(payload.projectId === undefined || payload.projectId === null
                ? {}
                : { projectId: payload.projectId }),
            resourceKind: payload.resourceKind,
            resourceId: payload.resourceId,
            body: payload.body,
            ...(payload.mentionUserIds === undefined
                ? {}
                : { mentionUserIds: [...payload.mentionUserIds] }),
        })
        return
    }
    if (item.kind === 'approval.decide') {
        const payload = item.payload
        await inboxEndpoints.approvalDecide.call({
            params: { id: payload.approvalId },
            body: {
                decision: payload.decision,
                ...(payload.reason === undefined
                    ? {}
                    : { reason: payload.reason }),
            },
        })
        return
    }
    await inboxEndpoints.incidentAck.call({
        params: { incidentId: item.payload.incidentId },
    })
}

export const offlineOutboxHandlers: OutboxReplayHandlers = {
    revalidate: revalidateItem,
    execute: executeItem,
}
