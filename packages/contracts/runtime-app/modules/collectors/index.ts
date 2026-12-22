import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

import {
    runtimeMetricCollectorParamsSchema,
    runtimeMetricCollectorRunInputSchema,
    runtimeMetricCollectorRunResultSchema,
    runtimeMetricCollectorsSchema,
} from './schemas'

export {
    COLLECTORS_H05_FEATURE,
    COLLECTORS_H05_FEATURE_SCOPES,
    COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    COLLECTORS_H05_READ_SCOPE,
    COLLECTORS_H05_WRITE_SCOPE,
} from './registry'
export {
    domainAppMetricsCollectorsContract,
    domainAppMetricsCollectorsListContract,
    domainAppMetricsCollectorsRunContract,
} from './domain'
export {
    runtimeMetricCollectorAvailabilitySchema,
    runtimeMetricCollectorCountsSchema,
    runtimeMetricCollectorIdSchema,
    runtimeMetricCollectorKindSchema,
    runtimeMetricCollectorLastRunSchema,
    runtimeMetricCollectorParamsSchema,
    runtimeMetricCollectorProviderSchema,
    runtimeMetricCollectorRunInputSchema,
    runtimeMetricCollectorRunResultSchema,
    runtimeMetricCollectorRunSchema,
    runtimeMetricCollectorRunStatusSchema,
    runtimeMetricCollectorSchema,
    runtimeMetricCollectorStateSchema,
    runtimeMetricCollectorsSchema,
} from './schemas'
export type {
    RuntimeMetricCollector,
    RuntimeMetricCollectorAvailability,
    RuntimeMetricCollectorCounts,
    RuntimeMetricCollectorId,
    RuntimeMetricCollectorKind,
    RuntimeMetricCollectorLastRun,
    RuntimeMetricCollectorParams,
    RuntimeMetricCollectorProvider,
    RuntimeMetricCollectorRun,
    RuntimeMetricCollectorRunInput,
    RuntimeMetricCollectorRunResult,
    RuntimeMetricCollectorRunStatus,
    RuntimeMetricCollectorState,
    RuntimeMetricCollectors,
} from './schemas'

export const runtimeMetricsCollectorsListContract = standard
    .zod(runtimeMetricCollectorsSchema, 'runtimeMetricsCollectors')
    .list()
    .path('/v1/metrics/collectors')
    .input(z.object({}))
    .output(runtimeMetricCollectorsSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeMetricsCollectorRunContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/metrics/collectors/{collectorId}/run',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeMetricCollectorParamsSchema)
            .body(runtimeMetricCollectorRunInputSchema)
    )
    .output(runtimeMetricCollectorRunResultSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeMetricsCollectorsContract = oc.router({
    list: runtimeMetricsCollectorsListContract,
    run: runtimeMetricsCollectorRunContract,
})

export type RuntimeMetricsCollectorsContract =
    typeof runtimeMetricsCollectorsContract
