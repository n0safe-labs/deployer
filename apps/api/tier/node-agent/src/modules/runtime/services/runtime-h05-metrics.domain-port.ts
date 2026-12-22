import { Context, Effect } from 'effect'

import type {
    RuntimeMetricEmitInput,
    RuntimeMetricEmitResult,
    RuntimeMetricScrapeConfig,
    RuntimeMetricScrapeConfigDeleteResult,
    RuntimeMetricScrapeConfigSetInput,
    RuntimeMetricStreamEvent,
    RuntimeMetricStreamQuery,
} from '@deployer/runtime-app-contracts'

import type {
    RuntimeDomainCall,
    RuntimeDomainError,
} from './runtime-domain-gateway.service'
import type { NodeState } from '../../node/services/node-state/node-state.service'

/**
 * Runtime-domain call envelope carries verified workload identity, request id,
 * traceparent and the idempotency key to the runtime tier.
 */
export type RuntimeH05MetricsDomainCall = RuntimeDomainCall

export type RuntimeH05MetricsDomainPortShape = {
    readonly emit: (
        call: RuntimeH05MetricsDomainCall,
        input: RuntimeMetricEmitInput
    ) => Effect.Effect<RuntimeMetricEmitResult, RuntimeDomainError, NodeState>
    readonly stream: (
        call: RuntimeH05MetricsDomainCall,
        query: RuntimeMetricStreamQuery
    ) => Effect.Effect<
        AsyncIterable<RuntimeMetricStreamEvent>,
        RuntimeDomainError,
        NodeState
    >
    readonly getScrapeConfig: (
        call: RuntimeH05MetricsDomainCall
    ) => Effect.Effect<RuntimeMetricScrapeConfig, RuntimeDomainError, NodeState>
    readonly setScrapeConfig: (
        call: RuntimeH05MetricsDomainCall,
        input: RuntimeMetricScrapeConfigSetInput
    ) => Effect.Effect<RuntimeMetricScrapeConfig, RuntimeDomainError, NodeState>
    readonly deleteScrapeConfig: (
        call: RuntimeH05MetricsDomainCall
    ) => Effect.Effect<
        RuntimeMetricScrapeConfigDeleteResult,
        RuntimeDomainError,
        NodeState
    >
}

/**
 * Abstract runtime-domain port for H05 metrics. The node-agent supplies a
 * gateway-backed implementation; tests provide a fake port.
 */
export class RuntimeH05MetricsDomainPort extends Context.Service<
    RuntimeH05MetricsDomainPort,
    RuntimeH05MetricsDomainPortShape
>()('node-agent/RuntimeH05MetricsDomainPort') {}
