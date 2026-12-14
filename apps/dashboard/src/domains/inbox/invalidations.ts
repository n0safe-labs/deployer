'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { inboxEndpoints } from './endpoints'

/**
 * Every inbox write refetches the whole inbox scope (rows, approvals,
 * incidents) and the Board, whose "needs you" panel shows the same rows.
 * The Board is cross-domain: its namespace key is imported explicitly
 * (`orpc.board.key()`) because the board domain owns no endpoint record here.
 */
export const inboxInvalidations = defineInvalidations(inboxEndpoints, {
    markSeen: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    snooze: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    attentionAssign: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    attentionSnooze: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    dismiss: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    restore: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    approvalDecide: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    incidentAck: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    incidentNote: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    incidentClose: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    incidentVerify: ({ keys }) => [
        keys.list(),
        keys.attentionList(),
        keys.bell(),
        keys.approvalList(),
        keys.incidentList(),
        keys.incidentGet(),
        orpc.board.key(),
    ],
    incidentPostmortemCreate: () => [orpc.inbox.key()],
    incidentPostmortemUpdate: () => [orpc.inbox.key()],
    incidentPostmortemApprove: () => [orpc.inbox.key()],
    incidentPostmortemPublish: () => [orpc.inbox.key()],
    incidentPostmortemActionCreate: () => [orpc.inbox.key()],
    incidentPostmortemActionUpdate: () => [orpc.inbox.key()],
    incidentPostmortemActionDelete: () => [orpc.inbox.key()],
})
