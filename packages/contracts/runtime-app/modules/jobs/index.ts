import { oc } from '@orpc/contract'

import {
    runtimeJobsEnqueueContract,
    runtimeJobsGetContract,
    runtimeJobsListContract,
    runtimeJobsListRunsContract,
} from './jobs'

export const runtimeJobsContract = oc.router({
    list: runtimeJobsListContract,
    listRuns: runtimeJobsListRunsContract,
    enqueue: runtimeJobsEnqueueContract,
    get: runtimeJobsGetContract,
})

export type RuntimeJobsContract = typeof runtimeJobsContract

export * from './jobs'
