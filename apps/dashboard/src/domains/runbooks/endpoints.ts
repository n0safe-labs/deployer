'use client'

import { orpc } from '@/lib/orpc'

/**
 * The runbook procedures: flat by operation over the BFF's `runbooks` namespace.
 *
 * `runbooks` is mounted by the BFF contract barrel; the screens call
 * `orpc.runbooks.*` so the contract and client cannot drift.
 */
export const runbooksEndpoints = {
    list: orpc.runbooks.list,
    get: orpc.runbooks.get,
    create: orpc.runbooks.create,
    update: orpc.runbooks.update,
    delete: orpc.runbooks.delete,
    listActions: orpc.runbooks.listActions,
    replaceActions: orpc.runbooks.replaceActions,
    trigger: orpc.runbooks.trigger,
    approve: orpc.runbooks.approve,
    reject: orpc.runbooks.reject,
    listRuns: orpc.runbooks.listRuns,
    getRun: orpc.runbooks.getRun,
    cancel: orpc.runbooks.cancel,
} as const

export type RunbooksEndpoints = typeof runbooksEndpoints
