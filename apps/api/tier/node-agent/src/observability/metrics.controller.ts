import { Controller, Get, Inject, Res } from '@nestjs/common'
import { Effect } from 'effect'

import { EffectHost } from '@deployer/nest-effect'

import { NodeMetrics } from './node-metrics.service'

import type { Response } from 'express'

/** Prometheus' content type, version 0.0.4: what a scraper's parser expects. */
const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

/**
 * `/metrics`, for a Prometheus scrape.
 *
 * A metrics endpoint must answer even when the thing it measures is broken, so a
 * failed render is a 200 with one explicit error series rather than a 500 a scraper
 * records as a gap. The readiness I/O behind the gauges is bounded (see
 * `NodeReadiness`); this route is not on a service's request path.
 */
@Controller()
export class NodeMetricsController {
    constructor(
        @Inject(EffectHost) private readonly host: EffectHost['Service']
    ) {}

    @Get('metrics')
    async metrics(@Res() res: Response): Promise<void> {
        const body = await this.host
            .runUnwrapped(
                Effect.flatMap(NodeMetrics, (metrics) => metrics.render())
            )
            .catch(() => '# node_agent_metrics_error 1\n')
        res.status(200).type(PROMETHEUS_CONTENT_TYPE).send(body)
    }
}
