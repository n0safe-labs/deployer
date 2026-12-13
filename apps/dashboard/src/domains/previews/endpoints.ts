'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for every preview procedure the previews screens call:
 * the PR-preview reads/removal (`previews.*`) and the nested git-connection
 * procedures (`previews.connections.*`, flattened with a `connections`
 * prefix). `use-preview-writer.ts` calls no procedure itself — it writes
 * through the tree domain's `applyPersisted` callback — so it contributes
 * no aliases here.
 */
export const previewsEndpoints = {
    list: orpc.previews.list,
    get: orpc.previews.get,
    remove: orpc.previews.remove,
    connectionsList: orpc.previews.connections.list,
    connectionsGet: orpc.previews.connections.get,
    connectionsRepositories: orpc.previews.connections.repositories,
    connectionsBranches: orpc.previews.connections.branches,
    connectionsCreate: orpc.previews.connections.create,
    connectionsUpdate: orpc.previews.connections.update,
    connectionsProbe: orpc.previews.connections.probe,
    connectionsRemove: orpc.previews.connections.remove,
    connectionsRegisterWebhook: orpc.previews.connections.registerWebhook,
} as const

export type PreviewsEndpoints = typeof previewsEndpoints
