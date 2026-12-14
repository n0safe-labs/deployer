'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat alias record for every operation the inbox hooks call. `serviceCatalog`
 * is a cross-domain read (`services.catalog`) used only by the incident
 * filter picker; it is never invalidated by an inbox write.
 */
export const inboxEndpoints = {
    list: orpc.inbox.list,
    attentionList: orpc.inbox.attentionList,
    bell: orpc.inbox.bell,
    markSeen: orpc.inbox.markSeen,
    snooze: orpc.inbox.snooze,
    attentionAssign: orpc.inbox.attentionAssign,
    attentionSnooze: orpc.inbox.attentionSnooze,
    dismiss: orpc.inbox.dismiss,
    restore: orpc.inbox.restore,
    approvalList: orpc.inbox.approvalList,
    approvalDecide: orpc.inbox.approvalDecide,
    incidentList: orpc.inbox.incidentList,
    incidentGet: orpc.inbox.incidentGet,
    incidentAck: orpc.inbox.incidentAck,
    incidentNote: orpc.inbox.incidentNote,
    incidentClose: orpc.inbox.incidentClose,
    incidentVerify: orpc.inbox.incidentVerify,
    incidentPostmortemGet: orpc.inbox.incidentPostmortemGet,
    incidentPostmortemCreate: orpc.inbox.incidentPostmortemCreate,
    incidentPostmortemUpdate: orpc.inbox.incidentPostmortemUpdate,
    incidentPostmortemApprove: orpc.inbox.incidentPostmortemApprove,
    incidentPostmortemPublish: orpc.inbox.incidentPostmortemPublish,
    incidentPostmortemActionCreate: orpc.inbox.incidentPostmortemActionCreate,
    incidentPostmortemActionUpdate: orpc.inbox.incidentPostmortemActionUpdate,
    incidentPostmortemActionDelete: orpc.inbox.incidentPostmortemActionDelete,
    serviceCatalog: orpc.services.catalog,
} as const

export type InboxEndpoints = typeof inboxEndpoints
