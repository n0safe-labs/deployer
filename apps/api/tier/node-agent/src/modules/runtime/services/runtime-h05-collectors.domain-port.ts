import { Context, Effect } from 'effect'

import type { RuntimeScope } from '@deployer/runtime-app-contracts'
import {
    runtimeMetricCollectorRunResultSchema,
    runtimeMetricCollectorsSchema,
    type RuntimeMetricCollectorRunInput,
    type RuntimeMetricCollectorRunResult,
    type RuntimeMetricCollectors,
} from '@deployer/runtime-app-contracts/modules/collectors/index'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'

export type RuntimeH05CollectorsDomainPortRequirements =
    RuntimeDomainGateway | NodeState

export type RuntimeH05CollectorsDomainPortShape = {
    readonly list: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeMetricCollectors,
        RuntimeDomainError,
        RuntimeH05CollectorsDomainPortRequirements
    >
    readonly run: (
        call: RuntimeDomainCall,
        collectorId: string,
        input: RuntimeMetricCollectorRunInput
    ) => Effect.Effect<
        RuntimeMetricCollectorRunResult,
        RuntimeDomainError,
        RuntimeH05CollectorsDomainPortRequirements
    >
}

const WRITE_SCOPES = ['metrics.write'] as unknown as readonly RuntimeScope[]

/**
 * Node-agent domain port for H05 collector procedures. Live implementation
 * delegates to the runtime domain gateway with short-lived workload assertions
 * carrying `metrics.read` / `metrics.write`; specs replace this tag with a fake.
 */
export class RuntimeH05CollectorsDomainPort extends Context.Service<
    RuntimeH05CollectorsDomainPort,
    RuntimeH05CollectorsDomainPortShape
>()('node-agent/RuntimeH05CollectorsDomainPort') {
    static readonly live = class RuntimeH05CollectorsDomainPortImpl implements RuntimeH05CollectorsDomainPortShape {
        list(
            call: RuntimeDomainCall
        ): ReturnType<RuntimeH05CollectorsDomainPortShape['list']> {
            return Effect.gen(function* () {
                const gateway = yield* RuntimeDomainGateway
                return yield* gateway.requestDomainJson(call, 'runtime', {
                    path: '/app/v1/runtime/metrics/collectors',
                    method: 'GET',
                    scopes: ['metrics.read'],
                    schema: runtimeMetricCollectorsSchema,
                })
            })
        }

        run(
            call: RuntimeDomainCall,
            collectorId: string,
            input: RuntimeMetricCollectorRunInput
        ): ReturnType<RuntimeH05CollectorsDomainPortShape['run']> {
            return Effect.gen(function* () {
                const gateway = yield* RuntimeDomainGateway
                return yield* gateway.requestDomainJson(call, 'runtime', {
                    path: `/app/v1/runtime/metrics/collectors/${encodeURIComponent(collectorId)}/run`,
                    method: 'POST',
                    scopes: WRITE_SCOPES,
                    schema: runtimeMetricCollectorRunResultSchema,
                    body: input,
                })
            })
        }
    }
}
