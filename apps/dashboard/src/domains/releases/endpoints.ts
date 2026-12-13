'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for every `releases.*` procedure the overview, detail,
 * approvals, queue, dead-letter and release-set screens call. The live
 * log stream (`liveOrpc.releases.logStream`) and the cross-domain
 * containers metrics subscription in `hooks.ts` are manual observable
 * subscriptions, not query/mutation procedures, so they stay out of
 * this map and keep their existing call sites.
 */
export const releasesEndpoints = {
    list: orpc.releases.list,
    get: orpc.releases.get,
    logs: orpc.releases.logs,
    passport: orpc.releases.passport,
    diagnose: orpc.releases.diagnose,
    approvals: orpc.releases.approvals,
    queueSnapshot: orpc.releases.queueSnapshot,
    previews: orpc.releases.previews,
    insights: orpc.releases.insights,
    trigger: orpc.releases.trigger,
    dryRun: orpc.releases.dryRun,
    canary: orpc.releases.canary,
    cancel: orpc.releases.cancel,
    retry: orpc.releases.retry,
    rollback: orpc.releases.rollback,
    replay: orpc.releases.replay,
    approve: orpc.releases.approve,
    reject: orpc.releases.reject,
    breakGlass: orpc.releases.breakGlass,
    probe: orpc.releases.probe,
    logsDownload: orpc.releases.logsDownload,
    previewExtend: orpc.releases.previewExtend,
    previewDestroy: orpc.releases.previewDestroy,
    queueDeadLetters: orpc.releases.queueDeadLetters,
    queueReplayDeadLetter: orpc.releases.queueReplayDeadLetter,
    listSets: orpc.releases.listSets,
    getSet: orpc.releases.getSet,
    createSet: orpc.releases.createSet,
    rollbackSet: orpc.releases.rollbackSet,
} as const

export type ReleasesEndpoints = typeof releasesEndpoints
