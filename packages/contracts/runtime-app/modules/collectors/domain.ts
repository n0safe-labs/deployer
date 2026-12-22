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

export const domainAppMetricsCollectorsListContract = standard
    .zod(runtimeMetricCollectorsSchema, 'domainAppMetricsCollectors')
    .list()
    .path('/app/v1/runtime/metrics/collectors')
    .input(z.object({}))
    .output(runtimeMetricCollectorsSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppMetricsCollectorsRunContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/metrics/collectors/{collectorId}/run',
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

export const domainAppMetricsCollectorsContract = oc.router({
    list: domainAppMetricsCollectorsListContract,
    run: domainAppMetricsCollectorsRunContract,
})

export type DomainAppMetricsCollectorsContract =
    typeof domainAppMetricsCollectorsContract
