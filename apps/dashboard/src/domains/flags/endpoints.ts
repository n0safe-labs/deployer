'use client'

import { flagsOrpc } from './client'

/**
 * The feature-flag oRPC procedures, flat by operation.
 *
 * `flagsOrpc` is created from the subpath `flagsContract` client, so every
 * procedure — reads and writes alike — already exists as a TanStack Query
 * util (`queryOptions`/`mutationOptions`/`key`/`call`); this record only
 * aliases them under the domain's own names.
 */
export const flagsEndpoints = {
    list: flagsOrpc.list,
    get: flagsOrpc.get,
    create: flagsOrpc.create,
    update: flagsOrpc.update,
    delete: flagsOrpc.delete,
    evaluate: flagsOrpc.evaluate,
    events: flagsOrpc.events,
    schedule: flagsOrpc.schedule,
    schedules: flagsOrpc.schedules,
    approve: flagsOrpc.approve,
    reject: flagsOrpc.reject,
    cancel: flagsOrpc.cancel,
    listDue: flagsOrpc.listDue,
    listDelegations: flagsOrpc.listDelegations,
    createDelegation: flagsOrpc.createDelegation,
    revokeDelegation: flagsOrpc.revokeDelegation,
} as const

export type FlagsEndpoints = typeof flagsEndpoints
