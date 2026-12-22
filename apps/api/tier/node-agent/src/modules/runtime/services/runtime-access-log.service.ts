import { Context, Effect } from 'effect'

import type {
    AccessLogQuery,
    AccessLogResponse,
    AccessLogSourcesResponse,
} from '@deployer/runtime-app-contracts'

import {
    RuntimePeerGateway,
    RuntimePeerGatewayError,
    type RuntimePeerCall,
} from './runtime-peer-gateway.service'

import type { NodeState } from '../../node/services/node-state/node-state.service'

export type RuntimeAccessLogServiceShape = {
    readonly query: (
        call: RuntimePeerCall,
        query: AccessLogQuery
    ) => Effect.Effect<
        AccessLogResponse,
        RuntimePeerGatewayError,
        RuntimePeerGateway | NodeState
    >
    readonly sources: (
        call: RuntimePeerCall
    ) => Effect.Effect<
        AccessLogSourcesResponse,
        RuntimePeerGatewayError,
        RuntimePeerGateway | NodeState
    >
}

/** Node-agent own access-log query: delegates to runtime-tier with signed delegation. */
export class RuntimeAccessLogService extends Context.Service<
    RuntimeAccessLogService,
    RuntimeAccessLogServiceShape
>()('node-agent/RuntimeAccessLogService') {
    static readonly live = class RuntimeAccessLogServiceImpl implements RuntimeAccessLogServiceShape {
        query(
            call: RuntimePeerCall,
            query: AccessLogQuery
        ): ReturnType<RuntimeAccessLogServiceShape['query']> {
            return Effect.gen(function* () {
                const gateway = yield* RuntimePeerGateway
                return yield* gateway.queryAccessLog(call, query)
            })
        }

        sources(
            call: RuntimePeerCall
        ): ReturnType<RuntimeAccessLogServiceShape['sources']> {
            return Effect.gen(function* () {
                const gateway = yield* RuntimePeerGateway
                if (typeof gateway.queryAccessLogSources !== 'function') {
                    return yield* Effect.fail(
                        new RuntimePeerGatewayError(
                            'UNAVAILABLE',
                            503,
                            'access_log_sources_unavailable',
                            'Access-log sources endpoint is unavailable'
                        )
                    )
                }
                return yield* gateway.queryAccessLogSources(call)
            })
        }
    }
}
