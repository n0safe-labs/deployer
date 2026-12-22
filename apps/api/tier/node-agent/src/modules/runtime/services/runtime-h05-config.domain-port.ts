import { Context, Effect } from 'effect'

import type {
    RuntimeConfigHistoryPage,
    RuntimeConfigWatchPollResponse,
    RuntimeFlagEvaluateBatchInput,
    RuntimeFlagEvaluateBatchOutput,
    RuntimeFlagHistoryPage,
    RuntimeFlagWatchPollResponse,
} from '@deployer/runtime-app-contracts'

import type {
    RuntimeDomainCall,
    RuntimeDomainError,
} from './runtime-domain-gateway.service'
import type { NodeState } from '../../node/services/node-state/node-state.service'

export type RuntimeH05ConfigHistoryQuery = {
    readonly after?: string
    readonly limit?: number
}

export type RuntimeH05ConfigWatchPollQuery = {
    readonly after?: string
    readonly waitMs?: number
    readonly ifNoneMatch?: string
    readonly ifModifiedSince?: string
}

export type RuntimeH05FlagsHistoryQuery = {
    readonly after?: string
    readonly limit?: number
    readonly subjectId?: string
}

export type RuntimeH05FlagsWatchPollQuery = {
    readonly after?: string
    readonly waitMs?: number
    readonly subjectId?: string
    readonly ifNoneMatch?: string
    readonly ifModifiedSince?: string
}

/**
 * Node-agent port for the H05 runtime-domain config/flags routes. The live
 * implementation is bound to `RuntimeDomainGateway` during integration;
 * service tests provide a fake port.
 */
export type RuntimeH05ConfigDomainPortShape = {
    readonly configHistory: (
        call: RuntimeDomainCall,
        query: RuntimeH05ConfigHistoryQuery
    ) => Effect.Effect<RuntimeConfigHistoryPage, RuntimeDomainError, NodeState>
    readonly configWatchPoll: (
        call: RuntimeDomainCall,
        query: RuntimeH05ConfigWatchPollQuery
    ) => Effect.Effect<
        RuntimeConfigWatchPollResponse,
        RuntimeDomainError,
        NodeState
    >
    readonly flagsHistory: (
        call: RuntimeDomainCall,
        query: RuntimeH05FlagsHistoryQuery
    ) => Effect.Effect<RuntimeFlagHistoryPage, RuntimeDomainError, NodeState>
    readonly flagsWatchPoll: (
        call: RuntimeDomainCall,
        query: RuntimeH05FlagsWatchPollQuery
    ) => Effect.Effect<
        RuntimeFlagWatchPollResponse,
        RuntimeDomainError,
        NodeState
    >
    readonly flagsEvaluateBatch: (
        call: RuntimeDomainCall,
        input: RuntimeFlagEvaluateBatchInput
    ) => Effect.Effect<
        RuntimeFlagEvaluateBatchOutput,
        RuntimeDomainError,
        NodeState
    >
}

export class RuntimeH05ConfigDomainPort extends Context.Service<
    RuntimeH05ConfigDomainPort,
    RuntimeH05ConfigDomainPortShape
>()('node-agent/RuntimeH05ConfigDomainPort') {}
