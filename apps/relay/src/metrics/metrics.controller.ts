import { Controller, Get, Inject, Res } from '@nestjs/common'

import { RelayMetrics } from '../metrics/relay-metrics'

import type { Response } from 'express'

/** `/metrics`: Prometheus text on the main listener for the single-process MVP. */
@Controller()
export class MetricsController {
    constructor(
        @Inject(RelayMetrics) private readonly metrics: RelayMetrics['Service']
    ) {}

    @Get('metrics')
    metricsText(@Res() response: Response): void {
        response
            .type('text/plain; version=0.0.4; charset=utf-8')
            .send(this.metrics.render())
    }
}
