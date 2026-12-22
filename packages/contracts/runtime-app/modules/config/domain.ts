import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'
import {
    runtimeConfigHistoryPageSchema,
    runtimeConfigHistoryQuerySchema,
    runtimeConfigWatchPollQuerySchema,
    runtimeConfigWatchPollResponseSchema,
} from './schemas'

export const domainAppConfigHistoryContract = standard
    .zod(runtimeConfigHistoryPageSchema, 'domainAppConfigHistoryPage')
    .list()
    .path('/app/v1/runtime/config/history')
    .input((b) => b.query(runtimeConfigHistoryQuerySchema))
    .output(runtimeConfigHistoryPageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppConfigWatchPollContract = standard
    .zod(
        runtimeConfigWatchPollResponseSchema,
        'domainAppConfigWatchPollResponse'
    )
    .list()
    .path('/app/v1/runtime/config/watch/poll')
    .input((b) => b.query(runtimeConfigWatchPollQuerySchema))
    .output(runtimeConfigWatchPollResponseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppConfigHistoryContract =
    domainAppConfigHistoryContract
export const runtimeDomainAppConfigWatchPollContract =
    domainAppConfigWatchPollContract
