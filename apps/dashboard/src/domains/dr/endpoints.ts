'use client'

import { orpc } from '@/lib/orpc'

/** Flat aliases for every `failoverExecution.*` procedure the DR screen calls. */
export const drEndpoints = {
    list: orpc.failoverExecution.list,
    get: orpc.failoverExecution.get,
    create: orpc.failoverExecution.create,
    start: orpc.failoverExecution.start,
    resume: orpc.failoverExecution.resume,
    rollback: orpc.failoverExecution.rollback,
    listDrills: orpc.failoverExecution.listDrills,
    getDrill: orpc.failoverExecution.getDrill,
    createDrill: orpc.failoverExecution.createDrill,
    runDrill: orpc.failoverExecution.runDrill,
} as const

export type DrEndpoints = typeof drEndpoints
