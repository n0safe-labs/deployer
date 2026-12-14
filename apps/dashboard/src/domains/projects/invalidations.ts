'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { projectsEndpoints } from './endpoints'

/**
 * Every successful E02 write refreshes the projects scope: an invite moves
 * the member list and the pending invitations, an offer/accept/decline/cancel
 * moves the pending-transfer read, and archive/restore move the project
 * itself. Where the tree changes too — archive, restore, an accepted
 * ownership transfer, and an accepted invitation (the invitee's project
 * list) — the groups scope is invalidated as well so the tree re-reads.
 */
export const projectsInvalidations = defineInvalidations(projectsEndpoints, {
    invitationsCreate: () => [orpc.projects.key()],
    invitationsRevoke: () => [orpc.projects.key()],
    invitationsAccept: () => [orpc.projects.key(), orpc.groups.key()],
    ownershipOffer: () => [orpc.projects.key()],
    ownershipAccept: () => [orpc.projects.key(), orpc.groups.key()],
    ownershipDecline: () => [orpc.projects.key()],
    ownershipCancel: () => [orpc.projects.key()],
    archive: () => [orpc.projects.key(), orpc.groups.key()],
    restore: () => [orpc.projects.key(), orpc.groups.key()],
})
