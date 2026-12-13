import {
    Controller,
    Get,
    Headers as RequestHeaders,
    Inject,
    Res,
} from '@nestjs/common'
import { Effect } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import { authorizePlatformMetrics } from '../platform-metrics/platform-metrics.access-check'
import { renderPlatformPrometheus } from '../platform-metrics/platform-metrics.model'
import { PlatformMetricsService } from '../services/platform-metrics/platform-metrics.service'

import type { Response } from 'express'

/** Prometheus' content type, version 0.0.4: what a scraper's parser expects. */
const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

/**
 * A failed composition is still a syntactically valid scrape with one explicit
 * error series, the same rule the node agent uses. A 500 would be recorded as a
 * gap, which is indistinguishable from "the metrics endpoint was never there".
 */
const ERROR_BODY = [
    '# HELP deployer_platform_metrics_error 1 when composing the platform metrics failed.',
    '# TYPE deployer_platform_metrics_error gauge',
    'deployer_platform_metrics_error 1',
    '',
].join('\n')

function requestHeaders(
    raw: Readonly<Record<string, string | string[] | undefined>>
): Headers {
    const headers = new Headers()
    for (const [name, value] of Object.entries(raw)) {
        if (value === undefined) continue
        headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    }
    return headers
}

/**
 * `GET /metrics`, for a Prometheus scrape.
 *
 * Authentication is a session or API key holding `analytics:read` — the same
 * capability the JSON summary needs. The endpoint is deliberately NOT public:
 * the BFF is the platform's only HTTP surface, and a scrape that fans out as
 * nobody cannot read the services it reports on. See the module doc
 * (`docs/architecture/34-platform-metrics.md`) for the operating contract.
 *
 * The body is composed from the SAME snapshot as the JSON read, so a dashboard
 * and a scrape can never disagree about a count.
 */
@Controller()
export class PlatformMetricsController {
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    @Get('metrics')
    async metrics(
        @RequestHeaders()
        raw: Readonly<Record<string, string | string[] | undefined>>,
        @Res({ passthrough: true }) response: Response
    ): Promise<string> {
        const answer = await this.host
            .runUnwrapped(
                Effect.gen(function* () {
                    const access = yield* authorizePlatformMetrics(
                        requestHeaders(raw)
                    )
                    if (access === 'unauthenticated') {
                        return {
                            status: 401,
                            body: 'metrics: a session or API key is required\n',
                        } as const
                    }
                    if (access === 'forbidden') {
                        return {
                            status: 403,
                            body: 'metrics: analytics:read is required\n',
                        } as const
                    }
                    const metrics = yield* PlatformMetricsService
                    const snapshot = yield* metrics.snapshot()
                    return {
                        status: 200,
                        body: renderPlatformPrometheus(snapshot),
                    } as const
                })
            )
            .catch(() => ({ status: 200, body: ERROR_BODY }) as const)

        if (answer.status === 401) {
            response.setHeader('WWW-Authenticate', 'Bearer')
        }
        response.status(answer.status).type(PROMETHEUS_CONTENT_TYPE)
        return answer.body
    }
}
