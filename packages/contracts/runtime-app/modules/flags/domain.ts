import { RouteBuilder, standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'
import {
    runtimeFlagEvaluateBatchInputSchema,
    runtimeFlagEvaluateBatchOutputSchema,
    runtimeFlagHistoryPageSchema,
    runtimeFlagHistoryQuerySchema,
    runtimeFlagWatchPollQuerySchema,
    runtimeFlagWatchPollResponseSchema,
} from './schemas'

export const domainAppFlagsHistoryContract = standard
    .zod(runtimeFlagHistoryPageSchema, 'domainAppFlagsHistoryPage')
    .list()
    .path('/app/v1/runtime/flags/history')
    .input((b) => b.query(runtimeFlagHistoryQuerySchema))
    .output(runtimeFlagHistoryPageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppFlagsWatchPollContract = standard
    .zod(runtimeFlagWatchPollResponseSchema, 'domainAppFlagsWatchPollResponse')
    .list()
    .path('/app/v1/runtime/flags/watch/poll')
    .input((b) => b.query(runtimeFlagWatchPollQuerySchema))
    .output(runtimeFlagWatchPollResponseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppFlagsEvaluateBatchContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/flags/evaluate-batch',
})
    .input((b) => b.body(runtimeFlagEvaluateBatchInputSchema))
    .output(runtimeFlagEvaluateBatchOutputSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppFlagsHistoryContract =
    domainAppFlagsHistoryContract
export const runtimeDomainAppFlagsWatchPollContract =
    domainAppFlagsWatchPollContract
export const runtimeDomainAppFlagsEvaluateBatchContract =
    domainAppFlagsEvaluateBatchContract
