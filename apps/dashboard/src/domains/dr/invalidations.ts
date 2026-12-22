'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { drEndpoints } from './endpoints'

/**
 * Every failover write refreshes the whole failoverExecution scope: execution
 * lists, one execution's detail, drill lists and one drill's detail all read
 * from the same persisted state. The namespace key covers every declared read.
 */
const refreshFailover = () => [orpc.failoverExecution.key()]

export const drInvalidations = defineInvalidations(drEndpoints, {
    create: refreshFailover,
    start: refreshFailover,
    resume: refreshFailover,
    rollback: refreshFailover,
    createDrill: refreshFailover,
    runDrill: refreshFailover,
})
