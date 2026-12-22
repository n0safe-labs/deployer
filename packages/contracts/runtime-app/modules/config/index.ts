import { eventIterator, oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'
import {
    runtimeConfigHistoryPageSchema,
    runtimeConfigHistoryQuerySchema,
    runtimeConfigSnapshotSchema,
    runtimeConfigWatchEventSchema,
    runtimeConfigWatchPollQuerySchema,
    runtimeConfigWatchPollResponseSchema,
    runtimeConfigWatchQuerySchema,
} from './schemas'

export * from './conditional'
export * from './domain'
export * from './registry'
export * from './schemas'

export const runtimeConfigGetContract = standard
    .zod(runtimeConfigSnapshotSchema, 'runtimeConfigSnapshot')
    .read()
    .path('/v1/config')
    .input(z.object({}))
    .output(runtimeConfigSnapshotSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeConfigWatchContract = standard
    .zod(runtimeConfigWatchEventSchema, 'runtimeConfigWatchEvent')
    .list()
    .path('/v1/config/watch')
    .input((b) => b.query(runtimeConfigWatchQuerySchema))
    .output(eventIterator(runtimeConfigWatchEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeConfigHistoryContract = standard
    .zod(runtimeConfigHistoryPageSchema, 'runtimeConfigHistoryPage')
    .list()
    .path('/v1/config/history')
    .input((b) => b.query(runtimeConfigHistoryQuerySchema))
    .output(runtimeConfigHistoryPageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeConfigWatchPollContract = standard
    .zod(runtimeConfigWatchPollResponseSchema, 'runtimeConfigWatchPollResponse')
    .list()
    .path('/v1/config/watch/poll')
    .input((b) => b.query(runtimeConfigWatchPollQuerySchema))
    .output(runtimeConfigWatchPollResponseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeConfigContract = oc.router({
    get: runtimeConfigGetContract,
    watch: runtimeConfigWatchContract,
    history: runtimeConfigHistoryContract,
    watchPoll: runtimeConfigWatchPollContract,
})

export type RuntimeConfigContract = typeof runtimeConfigContract
