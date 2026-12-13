'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for the transfer procedures under `projects.transfer.*`.
 * The `transfer` prefix keeps the flattened names from colliding with
 * plain project reads and names the actual operation of each alias.
 */
export const projectTransferEndpoints = {
    transferExport: orpc.projects.transfer.export,
    transferPreviewImport: orpc.projects.transfer.previewImport,
    transferImport: orpc.projects.transfer.import,
    transferClone: orpc.projects.transfer.clone,
    transferMoveService: orpc.projects.transfer.moveService,
    transferMoveGroup: orpc.projects.transfer.moveGroup,
} as const

export type ProjectTransferEndpoints = typeof projectTransferEndpoints
