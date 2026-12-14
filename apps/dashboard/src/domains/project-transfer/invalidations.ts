'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { projectTransferEndpoints } from './endpoints'

/**
 * A successful import, clone or move changes the project list, the group
 * tree and the services index, so each write invalidates those three
 * router scopes (all cross-domain, hence the explicit `orpc` keys).
 * The read-like `transferExport` (a download) and `transferPreviewImport`
 * (a dry preview) invalidated nothing and have no entry here.
 */
export const projectTransferInvalidations = defineInvalidations(
    projectTransferEndpoints,
    {
        transferImport: () => [
            orpc.projects.key(),
            orpc.groups.key(),
            orpc.services.key(),
        ],
        transferClone: () => [
            orpc.projects.key(),
            orpc.groups.key(),
            orpc.services.key(),
        ],
        transferMoveService: () => [
            orpc.projects.key(),
            orpc.groups.key(),
            orpc.services.key(),
        ],
        transferMoveGroup: () => [
            orpc.projects.key(),
            orpc.groups.key(),
            orpc.services.key(),
        ],
    }
)
