import { Context, Effect } from 'effect'

import type {
    RuntimeMetricCollectorRunInput,
    RuntimeMetricCollectorRunResult,
    RuntimeMetricCollectors,
} from '@deployer/runtime-app-contracts/modules/collectors/index'

import {
    RuntimeH05CollectorsDomainPort,
    type RuntimeH05CollectorsDomainPortRequirements,
} from './runtime-h05-collectors.domain-port'

import type {
    RuntimeDomainCall,
    RuntimeDomainError,
} from './runtime-domain-gateway.service'

export type RuntimeH05CollectorsServiceRequirements =
    RuntimeH05CollectorsDomainPort | RuntimeH05CollectorsDomainPortRequirements

export type RuntimeH05CollectorsServiceShape = {
    readonly list: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeMetricCollectors,
        RuntimeDomainError,
        RuntimeH05CollectorsServiceRequirements
    >
    readonly run: (
        call: RuntimeDomainCall,
        collectorId: string,
        input: RuntimeMetricCollectorRunInput
    ) => Effect.Effect<
        RuntimeMetricCollectorRunResult,
        RuntimeDomainError,
        RuntimeH05CollectorsServiceRequirements
    >
}

/** Node-agent H05 collector service: thin validation-free proxy over the domain port. */
export class RuntimeH05CollectorsService extends Context.Service<
    RuntimeH05CollectorsService,
    RuntimeH05CollectorsServiceShape
>()('node-agent/RuntimeH05CollectorsService') {
    static readonly live = class RuntimeH05CollectorsServiceImpl implements RuntimeH05CollectorsServiceShape {
        list(
            call: RuntimeDomainCall
        ): ReturnType<RuntimeH05CollectorsServiceShape['list']> {
            return Effect.gen(function* () {
                const port = yield* RuntimeH05CollectorsDomainPort
                return yield* port.list(call)
            })
        }

        run(
            call: RuntimeDomainCall,
            collectorId: string,
            input: RuntimeMetricCollectorRunInput
        ): ReturnType<RuntimeH05CollectorsServiceShape['run']> {
            return Effect.gen(function* () {
                const port = yield* RuntimeH05CollectorsDomainPort
                return yield* port.run(call, collectorId, input)
            })
        }
    }
}
