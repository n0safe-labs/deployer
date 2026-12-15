'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { previewsEndpoints } from './endpoints'

/**
 * Every preview write refreshes both lists: a preview names its git
 * connection, and the previous `AFTER_WRITE` / `ALL` sets were the
 * `previews.connections` and `previews` router keys. Those broad router
 * keys are kept verbatim (cross-references within this domain); the
 * per-procedure `keys.*` entries name the affected lists explicitly.
 */
export const previewsInvalidations = defineInvalidations(previewsEndpoints, {
    connectionsCreate: ({ keys }) => [
        keys.connectionsList(),
        keys.list(),
        orpc.previews.connections.key(),
        orpc.previews.key(),
    ],
    connectionsUpdate: ({ keys }) => [
        keys.connectionsList(),
        keys.list(),
        orpc.previews.connections.key(),
        orpc.previews.key(),
    ],
    connectionsProbe: ({ keys }) => [
        keys.connectionsList(),
        keys.list(),
        orpc.previews.connections.key(),
        orpc.previews.key(),
    ],
    connectionsRemove: ({ keys }) => [
        keys.connectionsList(),
        keys.list(),
        orpc.previews.connections.key(),
        orpc.previews.key(),
    ],
    connectionsRegisterWebhook: ({ keys }) => [
        keys.connectionsList(),
        keys.list(),
        orpc.previews.connections.key(),
        orpc.previews.key(),
    ],
    remove: ({ keys }) => [keys.list(), orpc.previews.key()],
    extend: ({ keys }) => [keys.list(), orpc.previews.key()],
    retry: ({ keys }) => [keys.list(), orpc.previews.key()],
    redeploy: ({ keys }) => [keys.list(), orpc.previews.key()],
    trigger: ({ keys }) => [keys.list(), orpc.previews.key()],
    approve: ({ keys }) => [keys.list(), orpc.previews.key()],
    reject: ({ keys }) => [keys.list(), orpc.previews.key()],
    upsertSecretBinding: ({ keys }) => [keys.list(), orpc.previews.key()],
    removeSecretBinding: ({ keys }) => [keys.list(), orpc.previews.key()],
    upsertDependencyBinding: ({ keys }) => [keys.list(), orpc.previews.key()],
    removeDependencyBinding: ({ keys }) => [keys.list(), orpc.previews.key()],
})
