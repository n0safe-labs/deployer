import { ORPCError, ResponseError } from '@orpc/client'
import { describe, expect, it } from 'vitest'

import {
    PlatformProtocolError,
    RuntimeAbortError,
    RuntimeHttpError,
    RuntimeProtocolError,
    RuntimeStreamError,
    RuntimeTimeoutError,
    isRuntimeError,
    normalizeHttpResponseError,
    normalizeRuntimeError,
} from './errors'

const TOKEN = 'tok_secret_12345'

function responseError(
    status: number,
    body: unknown,
    headers: Record<string, string> = {}
): ResponseError {
    return new ResponseError({
        response: { status, headers, body },
    })
}

describe('canonical error normalization', () => {
    it('maps a flat canonical envelope with details/requestId/retryAfterMs', () => {
        const error = normalizeRuntimeError(
            responseError(429, {
                code: 'RESOURCE_EXHAUSTED',
                message: `quota exceeded for Bearer ${TOKEN}`,
                requestId: 'req_1',
                retryable: true,
                retryAfterMs: 1234,
                details: { limit: 10, echo: TOKEN },
            }),
            { token: TOKEN }
        )
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (!(error instanceof RuntimeHttpError)) return
        expect(error.status).toBe(429)
        expect(error.code).toBe('RESOURCE_EXHAUSTED')
        expect(error.requestId).toBe('req_1')
        expect(error.retryAfterMs).toBe(1234)
        expect(error.retryable).toBe(true)
        expect(error.details).toEqual({
            limit: 10,
            echo: '[REDACTED]',
        })
        expect(error.message).not.toContain(TOKEN)
        expect(JSON.stringify(error.body)).not.toContain(TOKEN)
        expect(JSON.stringify(error.details)).not.toContain(TOKEN)
        expect(error.cause).toBeUndefined()
    })

    it('maps nested oRPC error data and retry-after header', () => {
        const error = normalizeRuntimeError(
            responseError(
                429,
                {
                    code: 'RESOURCE_EXHAUSTED',
                    message: 'slow down',
                    data: {
                        statusCode: 429,
                        code: 'RESOURCE_EXHAUSTED',
                        details: { scope: 'reads' },
                    },
                },
                { 'retry-after': '2' }
            )
        )
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (!(error instanceof RuntimeHttpError)) return
        expect(error.retryAfterMs).toBe(2000)
        expect(error.details).toEqual({ scope: 'reads' })
    })

    it('replaces FORBIDDEN with PERMISSION_DENIED on the runtime wire', () => {
        const error = normalizeRuntimeError(
            responseError(403, {
                code: 'FORBIDDEN',
                message: 'no',
            })
        )
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (error instanceof RuntimeHttpError) {
            expect(error.code).toBe('PERMISSION_DENIED')
        }
    })

    it('maps ORPCError data and redacts a token in its message', () => {
        const error = normalizeRuntimeError(
            new ORPCError('NOT_FOUND', {
                message: `missing Bearer ${TOKEN}`,
                data: {
                    statusCode: 404,
                    code: 'NOT_FOUND',
                    requestId: 'req_2',
                },
            }),
            { token: TOKEN, procedure: ['meta', 'whoami'] }
        )
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (!(error instanceof RuntimeHttpError)) return
        expect(error.status).toBe(404)
        expect(error.code).toBe('NOT_FOUND')
        expect(error.requestId).toBe('req_2')
        expect(error.message).toContain('[REDACTED]')
        expect(error.message).not.toContain(TOKEN)
    })

    it('maps 426 with min/max versions and headers to RuntimeProtocolError', () => {
        const error = normalizeRuntimeError(
            responseError(
                426,
                {
                    code: 'FAILED_PRECONDITION',
                    message: 'Unsupported version 9',
                    requestId: 'req_3',
                    minVersion: 1,
                    maxVersion: 1,
                    actualVersion: '9',
                },
                {
                    'x-deployer-runtime-version-min': '1',
                    'x-deployer-runtime-version-max': '1',
                }
            )
        )
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (!(error instanceof RuntimeProtocolError)) return
        expect(error.kind).toBe('protocol')
        expect(error.expectedVersion).toBe('1')
        expect(error.actualVersion).toBe('9')
        expect(error.minVersion).toBe('1')
        expect(error.maxVersion).toBe('1')
        expect(error.status).toBe(426)
        expect(error.code).toBe('FAILED_PRECONDITION')
        expect(error.reason).toBe('version-mismatch')
        expect(error.source).toBe('server')
        expect(error.retryable).toBe(false)
    })

    it('maps 426 with version headers only (no body min/max)', () => {
        const error = normalizeHttpResponseError({
            status: 426,
            headers: {
                'x-deployer-runtime-version-min': '2',
                'x-deployer-runtime-version-max': '3',
            },
            body: {
                code: 'FAILED_PRECONDITION',
                message: 'bad version',
                actualVersion: 1,
            },
        })
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (error instanceof RuntimeProtocolError) {
            expect(error.minVersion).toBe('2')
            expect(error.maxVersion).toBe('3')
            expect(error.actualVersion).toBe('1')
        }
    })

    it('maps 412 FAILED_PRECONDITION with details.feature to feature-unsupported', () => {
        const error = normalizeRuntimeError(
            responseError(412, {
                code: 'FAILED_PRECONDITION',
                message: 'logs is not available',
                details: {
                    feature: 'logs',
                    supportedFeatures: ['identity', 'discovery'],
                },
            })
        )
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        if (!(error instanceof RuntimeProtocolError)) return
        expect(error.reason).toBe('feature-unsupported')
        expect(error.feature).toBe('logs')
        expect(error.supportedFeatures).toEqual(['identity', 'discovery'])
        expect(error.status).toBe(412)
        expect(error.code).toBe('FAILED_PRECONDITION')
        expect(error.source).toBe('server')
    })

    it('maps a plain non-canonical HTTP body still to RuntimeHttpError', () => {
        const error = normalizeRuntimeError(
            responseError(401, 'plain text unauthorized')
        )
        expect(error).toBeInstanceOf(RuntimeHttpError)
        if (!(error instanceof RuntimeHttpError)) return
        expect(error.status).toBe(401)
    })

    it('normalizes stream errors and keeps lastEventId', () => {
        const streamError = new RuntimeStreamError({
            message: 'slow',
            reason: 'slow_consumer',
            lastEventId: 'c1:2',
        })
        expect(normalizeRuntimeError(streamError)).toBe(streamError)
        expect(streamError.kind).toBe('stream')
        expect(streamError.reason).toBe('slow_consumer')
        expect(streamError.lastEventId).toBe('c1:2')
        expect(streamError.retryable).toBe(false)
    })
})

describe('updated error classes', () => {
    it('PlatformProtocolError extends RuntimeProtocolError with platform source', () => {
        const error = new PlatformProtocolError({
            expectedVersion: '1',
            actualVersion: '2',
        })
        expect(error).toBeInstanceOf(RuntimeProtocolError)
        expect(error).toBeInstanceOf(PlatformProtocolError)
        expect(error.source).toBe('platform')
        expect(error.kind).toBe('protocol')
        expect(error.expectedVersion).toBe('1')
        expect(error.actualVersion).toBe('2')
        expect(error.retryable).toBe(false)
        expect(isRuntimeError(error)).toBe(true)
    })

    it('RuntimeTimeoutError carries operationId and is non-retryable', () => {
        const error = new RuntimeTimeoutError('slow', 50, 'op_1')
        expect(error.timeoutMs).toBe(50)
        expect(error.operationId).toBe('op_1')
        expect(error.retryable).toBe(false)
        expect(error.kind).toBe('timeout')
    })

    it('RuntimeAbortError is branded and non-retryable', () => {
        const error = new RuntimeAbortError()
        expect(isRuntimeError(error)).toBe(true)
        expect(error.retryable).toBe(false)
    })
})
