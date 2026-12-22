import { eventIterator, oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'
import {
    runtimeFlagEvaluateBatchInputSchema,
    runtimeFlagEvaluateBatchOutputSchema,
    runtimeFlagEvaluateInputSchema,
    runtimeFlagEvaluationSchema,
    runtimeFlagHistoryPageSchema,
    runtimeFlagHistoryQuerySchema,
    runtimeFlagSnapshotSchema,
    runtimeFlagWatchEventSchema,
    runtimeFlagWatchPollQuerySchema,
    runtimeFlagWatchPollResponseSchema,
    runtimeFlagWatchQuerySchema,
} from './schemas'

export * from './registry'
export * from './domain'
export * from './schemas'

export const runtimeFlagsSnapshotContract = standard
    .zod(runtimeFlagSnapshotSchema, 'runtimeFlagSnapshot')
    .read()
    .path('/v1/flags')
    .input(z.object({}))
    .output(runtimeFlagSnapshotSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeFlagsEvaluateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/flags/evaluate',
})
    .input((b) => b.body(runtimeFlagEvaluateInputSchema))
    .output(runtimeFlagEvaluationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeFlagsWatchContract = standard
    .zod(runtimeFlagWatchEventSchema, 'runtimeFlagWatchEvent')
    .list()
    .path('/v1/flags/watch')
    .input((b) => b.query(runtimeFlagWatchQuerySchema))
    .output(eventIterator(runtimeFlagWatchEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeFlagsHistoryContract = standard
    .zod(runtimeFlagHistoryPageSchema, 'runtimeFlagHistoryPage')
    .list()
    .path('/v1/flags/history')
    .input((b) => b.query(runtimeFlagHistoryQuerySchema))
    .output(runtimeFlagHistoryPageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeFlagsWatchPollContract = standard
    .zod(runtimeFlagWatchPollResponseSchema, 'runtimeFlagWatchPollResponse')
    .list()
    .path('/v1/flags/watch/poll')
    .input((b) => b.query(runtimeFlagWatchPollQuerySchema))
    .output(runtimeFlagWatchPollResponseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeFlagsEvaluateBatchContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/flags/evaluate-batch',
})
    .input((b) => b.body(runtimeFlagEvaluateBatchInputSchema))
    .output(runtimeFlagEvaluateBatchOutputSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeFlagsContract = oc.router({
    snapshot: runtimeFlagsSnapshotContract,
    evaluate: runtimeFlagsEvaluateContract,
    watch: runtimeFlagsWatchContract,
    history: runtimeFlagsHistoryContract,
    watchPoll: runtimeFlagsWatchPollContract,
    evaluateBatch: runtimeFlagsEvaluateBatchContract,
})

export type RuntimeFlagsContract = typeof runtimeFlagsContract
