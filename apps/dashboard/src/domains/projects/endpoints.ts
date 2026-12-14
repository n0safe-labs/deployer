'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for every E02 project-lifecycle procedure the panels call:
 * the project read, members, copy-link invitations, the ownership-transfer
 * offer flow, and archive/restore. The names keep the flattened leaves from
 * colliding with plain project reads.
 */
export const projectsEndpoints = {
    get: orpc.projects.get,
    membersList: orpc.projects.members.list,
    invitationsCreate: orpc.projects.invitations.create,
    invitationsList: orpc.projects.invitations.list,
    invitationsRevoke: orpc.projects.invitations.revoke,
    invitationsPreview: orpc.projects.invitations.preview,
    invitationsAccept: orpc.projects.invitations.accept,
    ownershipPreview: orpc.projects.ownership.preview,
    ownershipOffer: orpc.projects.ownership.offer,
    ownershipGet: orpc.projects.ownership.get,
    ownershipAccept: orpc.projects.ownership.accept,
    ownershipDecline: orpc.projects.ownership.decline,
    ownershipCancel: orpc.projects.ownership.cancel,
    archive: orpc.projects.archive,
    restore: orpc.projects.restore,
} as const

export type ProjectsEndpoints = typeof projectsEndpoints
