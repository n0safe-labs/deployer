import { eventIterator } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import {
    runtimeErrorContracts,
    runtimePayloadTooLargeError,
} from '../meta/protocol'
import {
    runtimeMetricEmitInputSchema,
    runtimeMetricEmitResultSchema,
    runtimeMetricScrapeConfigDeleteResultSchema,
    runtimeMetricScrapeConfigSchema,
    runtimeMetricScrapeConfigSetInputSchema,
    runtimeMetricStreamEventSchema,
    runtimeMetricStreamQuerySchema,
} from './index'

/**
 * H05 domain-app contracts for app metric emit/stream and scrape-config
 * self-service. Kept in this module so the shared `modules/domain/index.ts`
 * router integration stays owned by the protocol integration worker.
 */
export const domainAppMetricsEmitContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/metrics/emit',
})
    .input((b) => b.body(runtimeMetricEmitInputSchema))
    .output(runtimeMetricEmitResultSchema)
    .errors((e) => [
        ...runtimeErrorContracts(e),
        runtimePayloadTooLargeError(e),
    ])
    .build()

export const domainAppMetricsStreamContract = standard
    .zod(runtimeMetricStreamEventSchema, 'domainAppMetricsStreamEvent')
    .list()
    .path('/app/v1/runtime/metrics/stream')
    .input((b) => b.query(runtimeMetricStreamQuerySchema))
    .output(eventIterator(runtimeMetricStreamEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppMetricsScrapeConfigGetContract = standard
    .zod(runtimeMetricScrapeConfigSchema, 'domainAppMetricsScrapeConfig')
    .list()
    .path('/app/v1/runtime/metrics/scrape-config')
    .input(z.object({}))
    .output(runtimeMetricScrapeConfigSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppMetricsScrapeConfigSetContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/metrics/scrape-config',
})
    .input((b) => b.body(runtimeMetricScrapeConfigSetInputSchema))
    .output(runtimeMetricScrapeConfigSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppMetricsScrapeConfigDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/metrics/scrape-config',
})
    .input(z.object({}))
    .output(runtimeMetricScrapeConfigDeleteResultSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
