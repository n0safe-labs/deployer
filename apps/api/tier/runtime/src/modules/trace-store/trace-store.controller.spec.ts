import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'

import { TraceStoreController } from './trace-store.controller'
import { TraceStoreService } from './trace-store.service'

import type { Request, Response } from 'express'

function request(body: unknown, headers: Record<string, string> = {}): Request {
    return {
        body,
        headers: { 'content-type': 'application/json', ...headers },
    } as unknown as Request
}

function response(): Response {
    const res = { status: vi.fn(() => res) } as unknown as Response
    return res
}

function hostFor(service: {
    ingestHttp: (request: unknown) => Effect.Effect<unknown>
}): EffectHostShape {
    return {
        runUnwrapped: (effect: Effect.Effect<unknown>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(TraceStoreService, service as never)
                )
            ),
    } as unknown as EffectHostShape
}

describe('TraceStoreController raw OTLP HTTP route', () => {
    it('returns the service status and body via the raw Nest response', async () => {
        const ingestHttp = vi.fn(() =>
            Effect.succeed({ statusCode: 200, body: {} })
        )
        const controller = new TraceStoreController(hostFor({ ingestHttp }))
        const res = response()
        const body = await controller.traces(
            request({ resourceSpans: [] }, { 'x-request-id': 'req-7' }),
            res
        )
        expect(body).toEqual({})
        expect(res.status).toHaveBeenCalledWith(200)
        expect(ingestHttp).toHaveBeenCalledWith(
            expect.objectContaining({
                body: { resourceSpans: [] },
                headers: expect.objectContaining({
                    'content-type': 'application/json',
                    'x-request-id': 'req-7',
                }),
            })
        )
    })

    it('maps typed refusals to their HTTP status', async () => {
        const controller = new TraceStoreController(
            hostFor({
                ingestHttp: () =>
                    Effect.succeed({
                        statusCode: 415,
                        body: {
                            statusCode: 415,
                            code: 'otlp_encoding_unsupported',
                        },
                    }),
            })
        )
        const res = response()
        const body = await controller.traces(
            request({}, { 'content-type': 'application/x-protobuf' }),
            res
        )
        expect(res.status).toHaveBeenCalledWith(415)
        expect(body).toEqual({
            statusCode: 415,
            code: 'otlp_encoding_unsupported',
        })
    })
})
