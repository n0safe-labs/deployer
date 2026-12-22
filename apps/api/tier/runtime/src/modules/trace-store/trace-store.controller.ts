/* eslint-disable deployer-effect/noNestExceptionFilter -- OTLP ingestion is a raw provider route, not an oRPC procedure; the service answers with the typed HTTP status/body this controller returns. */
import { Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common'
import { Effect } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import { TraceStoreService } from './trace-store.service'

import type { Request, Response } from 'express'

function normalizedHeaders(
    request: Request
): Readonly<Record<string, string | undefined>> {
    const headers: Record<string, string | undefined> = {}
    for (const [name, value] of Object.entries(request.headers ?? {})) {
        headers[name.toLowerCase()] = Array.isArray(value)
            ? value.join(', ')
            : value
    }
    return headers
}

/**
 * `POST /observability/otlp/v1/traces`.
 *
 * This is intentionally a plain Nest route: OTLP/HTTP exporters are not oRPC
 * clients, and the response body is the OTLP partial-success JSON (or a typed
 * JSON refusal). The global edge has already parsed `application/json`; any
 * other content type arrives unparsed and is refused with
 * `otlp_encoding_unsupported` by the service after workload authentication.
 */
@Controller()
export class TraceStoreController {
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    @Post('observability/otlp/v1/traces')
    @HttpCode(200)
    async traces(
        @Req() request: Request,
        @Res({ passthrough: true }) response: Response
    ): Promise<Record<string, unknown>> {
        const result = await this.host.runUnwrapped(
            Effect.gen(function* () {
                const store = yield* TraceStoreService
                return yield* store.ingestHttp({
                    headers: normalizedHeaders(request),
                    body: request.body,
                    ...(typeof request.headers['content-length'] === 'string'
                        ? { contentLength: request.headers['content-length'] }
                        : {}),
                })
            })
        )
        response.status(result.statusCode)
        return result.body
    }
}
