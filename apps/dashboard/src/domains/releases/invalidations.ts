'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { releasesEndpoints } from './endpoints'

/**
 * Every release write refreshes the whole releases scope (the ledger, a
 * release, its logs and the queue answer from the one router key, kept
 * verbatim below alongside the ledger list's own key). Starting a new
 * release also moves the Board's rows and counts (cross-domain
 * `board` key). The read-like `diagnose`, `dryRun` and `scalePreview`
 * mutations and the `logsDownload` file hand-off invalidated nothing and
 * have no entry. `actionCentre` is a read: the writes above refresh it via
 * the releases router key.
 */
export const releasesInvalidations = defineInvalidations(releasesEndpoints, {
    trigger: ({ keys }) => [keys.list(), orpc.releases.key(), orpc.board.key()],
    canary: ({ keys }) => [keys.list(), orpc.releases.key()],
    cancel: ({ keys }) => [keys.list(), orpc.releases.key()],
    retry: ({ keys }) => [keys.list(), orpc.releases.key()],
    rollback: ({ keys }) => [keys.list(), orpc.releases.key()],
    replay: ({ keys }) => [keys.list(), orpc.releases.key()],
    redeploy: ({ keys }) => [keys.list(), orpc.releases.key()],
    approve: ({ keys }) => [keys.list(), orpc.releases.key()],
    reject: ({ keys }) => [keys.list(), orpc.releases.key()],
    breakGlass: ({ keys }) => [keys.list(), orpc.releases.key()],
    probe: ({ keys }) => [keys.list(), orpc.releases.key()],
    previewExtend: ({ keys }) => [keys.list(), orpc.releases.key()],
    previewDestroy: ({ keys }) => [keys.list(), orpc.releases.key()],
    queueReplayDeadLetter: ({ keys }) => [keys.list(), orpc.releases.key()],
    queueUpdateRetryPolicy: ({ keys }) => [keys.list(), orpc.releases.key()],
    createSet: ({ keys }) => [keys.list(), orpc.releases.key()],
    rollbackSet: ({ keys }) => [keys.list(), orpc.releases.key()],
    scaleApply: ({ keys }) => [keys.list(), orpc.releases.key()],
})
