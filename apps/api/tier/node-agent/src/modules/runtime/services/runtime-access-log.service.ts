import { Context, Effect } from 'effect'

import type {
    AccessLogQuery,
    AccessLogResponse,
} from '@deployer/runtime-app-contracts'

import {
    RuntimePeerGateway,
    type RuntimePeerCall,
    type RuntimePeerGatewayError,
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
    }
}
