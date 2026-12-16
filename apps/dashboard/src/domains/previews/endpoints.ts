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
    extend: orpc.previews.extend,
    retry: orpc.previews.retry,
    redeploy: orpc.previews.redeploy,
    trigger: orpc.previews.trigger,
    approvals: orpc.previews.approvals,
    approve: orpc.previews.approve,
    reject: orpc.previews.reject,
    access: orpc.previews.access,
    secretBindings: orpc.previews.secretBindings,
    upsertSecretBinding: orpc.previews.upsertSecretBinding,
    removeSecretBinding: orpc.previews.removeSecretBinding,
    dependencyBindings: orpc.previews.dependencyBindings,
    upsertDependencyBinding: orpc.previews.upsertDependencyBinding,
    removeDependencyBinding: orpc.previews.removeDependencyBinding,
    protectionBindings: orpc.previews.protectionBindings,
    upsertProtectionBinding: orpc.previews.upsertProtectionBinding,
    removeProtectionBinding: orpc.previews.removeProtectionBinding,
    actions: orpc.previews.actions,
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
