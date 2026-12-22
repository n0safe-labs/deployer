import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import { RuntimeAppG03UnavailableError } from './runtime-app.g03.errors'
import { RuntimeAppWebhookPublicController } from './runtime-app.webhooks.public.controller'
import {
    RuntimeAppWebhooksService,
    type PublicInboundDeliveryInput,
    type PublicInboundDeliveryResult,
} from './runtime-app.webhooks.service'

function makeHost(
    handler: (
        input: PublicInboundDeliveryInput
    ) =>
        | Effect.Effect<
              PublicInboundDeliveryResult,
              RuntimeAppG03UnavailableError
          >
        | PublicInboundDeliveryResult
) {
    const received: PublicInboundDeliveryInput[] = []
    const fakeService = {
        handlePublicDelivery: (input: PublicInboundDeliveryInput) => {
            received.push(input)
            const outcome = handler(input)
            return Effect.isEffect(outcome) ? outcome : Effect.succeed(outcome)
        },
    }
    const host = {
        runUnwrapped: (effect: Effect.Effect<unknown, never, unknown>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        RuntimeAppWebhooksService,
                        fakeService as never
                    )
                ) as Effect.Effect<unknown>
            ),
    } as unknown as EffectHostShape
    return { host, received }
}

function makeResponse() {
    const status = vi.fn()
    const setHeader = vi.fn()
    const response = {
        status,
        setHeader,
    }
    status.mockReturnValue(response)
    return {
        response: response as unknown as import('express').Response,
        status,
        setHeader,
    }
}

describe('RuntimeAppWebhookPublicController', () => {
    it('forwards exact raw bytes, token, headers, source IP and sets the service status', async () => {
        const rawBody = Buffer.from('{"event":"app.job.started"}', 'utf8')
        const { host, received } = makeHost(() => ({
            httpStatus: 202,
            body: { accepted: true, status: 'forwarded', deliveryId: 'dlv_1' },
        }))
        const controller = new RuntimeAppWebhookPublicController(host)
        const { response, status, setHeader } = makeResponse()
        const result = await controller.receive(
            'whk_token',
            {
                rawBody,
                headers: {
                    'x-deployer-signature': 't=1,v1=abc',
                    'content-type': 'application/json',
                },
                ip: '203.0.113.5',
            } as never,
            response
        )
        expect(received).toHaveLength(1)
        expect(received[0]).toMatchObject({
            token: 'whk_token',
            headers: {
                'x-deployer-signature': 't=1,v1=abc',
                'content-type': 'application/json',
            },
            sourceIp: '203.0.113.5',
        })
        expect(Buffer.isBuffer(received[0]?.rawBody)).toBe(true)
        expect((received[0]?.rawBody as Buffer).equals(rawBody)).toBe(true)
        expect(status).toHaveBeenCalledWith(202)
        expect(setHeader).not.toHaveBeenCalled()
        expect(result).toEqual({
            accepted: true,
            status: 'forwarded',
            deliveryId: 'dlv_1',
        })
    })

    it('lets the service reject missing/parsed raw bodies instead of fabricating bytes', async () => {
        const { host, received } = makeHost((input) => {
            if (input.rawBody === undefined) {
                return {
                    httpStatus: 400,
                    body: {
                        accepted: false,
                        status: 'rejected',
                        error: {
                            code: 'INVALID_ARGUMENT',
                            reason: 'raw_body_unavailable',
                            message:
                                'Raw request body is required for signature verification',
                        },
                    },
                }
            }
            return {
                httpStatus: 202,
                body: { accepted: true, status: 'forwarded' },
            }
        })
        const controller = new RuntimeAppWebhookPublicController(host)
        const { response, status } = makeResponse()
        const parsedObjectResult = await controller.receive(
            'whk_token',
            {
                headers: {},
                body: { parsed: true },
            } as never,
            response
        )
        expect(received[0]?.rawBody).toBeUndefined()
        expect(status).toHaveBeenCalledWith(400)
        expect(parsedObjectResult).toMatchObject({
            accepted: false,
            status: 'rejected',
            error: { reason: 'raw_body_unavailable' },
        })

        const bufferBody = Buffer.from('{"raw":1}')
        const { response: response2, status: status2 } = makeResponse()
        await controller.receive(
            'whk_token',
            {
                headers: {},
                body: bufferBody,
            } as never,
            response2
        )
        expect((received[1]?.rawBody as Buffer).equals(bufferBody)).toBe(true)
        expect(status2).toHaveBeenCalledWith(202)

        const stringBody = '{"raw":"str"}'
        const { response: response3, status: status3 } = makeResponse()
        await controller.receive(
            'whk_token',
            {
                headers: {},
                body: stringBody,
            } as never,
            response3
        )
        expect(received[2]?.rawBody).toBe(stringBody)
        expect(status3).toHaveBeenCalledWith(202)
    })

    it('sets response headers (e.g. Retry-After on 429)', async () => {
        const { host } = makeHost(() => ({
            httpStatus: 429,
            headers: { 'retry-after': '60' },
            body: {
                accepted: false,
                status: 'rate_limited',
                error: { reason: 'rate_limit_exceeded' },
            },
        }))
        const controller = new RuntimeAppWebhookPublicController(host)
        const { response, status, setHeader } = makeResponse()
        const result = await controller.receive(
            'whk_token',
            { rawBody: Buffer.from('{}'), headers: {} } as never,
            response
        )
        expect(status).toHaveBeenCalledWith(429)
        expect(setHeader).toHaveBeenCalledWith('retry-after', '60')
        expect(result).toMatchObject({
            accepted: false,
            status: 'rate_limited',
        })
    })

    it('maps service failures to a generic 503 without leaking internal errors', async () => {
        const { host } = makeHost(() =>
            Effect.fail(
                new RuntimeAppG03UnavailableError(
                    'webhook_store_unavailable',
                    'internal secret detail'
                )
            )
        )
        const controller = new RuntimeAppWebhookPublicController(host)
        const { response, status } = makeResponse()
        const result = await controller.receive(
            'whk_token',
            { rawBody: Buffer.from('{}'), headers: {} } as never,
            response
        )
        expect(status).toHaveBeenCalledWith(503)
        expect(result).toEqual({
            accepted: false,
            status: 'refused',
            error: {
                code: 'UNAVAILABLE',
                reason: 'webhook_store_unavailable',
                message: 'Webhook service is unavailable',
            },
        })
        expect(JSON.stringify(result)).not.toContain('internal secret detail')
    })
})

void EffectHost
