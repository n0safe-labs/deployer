import { Logger } from '@nestjs/common'
import { ValidationError } from '@orpc/contract'
import { ORPCError } from '@orpc/server'
import { describe, expect, it, vi } from 'vitest'

import { markRequestAuthDiagnosed } from '../auth-diagnostic'
import { logOrpcErrors } from './interceptors'

import type { InternalErrorInsightServiceShape } from '../../../../middlewares/internal-error/internal-error-insight.service'
import type { Request } from 'express'

function makeCapture() {
    return vi.fn(
        (_error: unknown, _options: Record<string, unknown>) => ({
            traceId: 'captured-trace',
            correlationId: 'captured-trace',
        })
    )
}

function makeHarness(options: {
    next: () => Promise<unknown>
    request?: {
        method: string
        url: string
        headers?: Record<string, string>
    }
    path?: string[]
    context?: unknown
    withInsight?: boolean
}) {
    const logger = {
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
    }
    const capture = makeCapture()
    const insight =
        options.withInsight === false
            ? undefined
            : ({ capture } as unknown as InternalErrorInsightServiceShape)
    const run = logOrpcErrors(
        logger as unknown as Logger,
        insight
    )({
        next: options.next,
        request: options.request ?? { method: 'GET', url: '/stream' },
        ...(options.path === undefined ? {} : { path: options.path }),
        ...(options.context === undefined ? {} : { context: options.context }),
    } as never)

    return { run, logger, capture }
}

function createValidationCause() {
    return new ValidationError({
        message: 'Invalid input',
        issues: [
            {
                path: ['email'],
                code: 'invalid_format',
                message: 'Invalid email',
                severity: 'error',
            },
        ] as never,
        invalidData: { email: 'bad' },
    })
}

describe('logOrpcErrors', () => {
    it('rethrows a client abort without logging or capturing it', async () => {
        const failure = Object.assign(
            new Error('Writable stream closed before it finished writing'),
            { name: 'AbortError' }
        )
        const { run, logger, capture } = makeHarness({
            next: () => Promise.reject(failure),
        })

        await expect(run).rejects.toBe(failure)
        expect(logger.warn).not.toHaveBeenCalled()
        expect(logger.error).not.toHaveBeenCalled()
        expect(capture).not.toHaveBeenCalled()
    })

    it('captures a non-ORPC error once with Express request, route and correlation context', async () => {
        const failure = new Error('boom')
        const expressRequest = {
            method: 'POST',
            originalUrl: '/api/broken',
            url: '/api/broken',
            headers: {
                'x-request-id': 'req-1',
                cookie: 'session=secret-cookie',
                authorization: 'Bearer secret-token',
            },
            ip: '10.0.0.2',
            res: { setHeader: vi.fn() },
        } as unknown as Request
        const { run, logger, capture } = makeHarness({
            next: () => Promise.reject(failure),
            request: { method: 'POST', url: '/api/broken' },
            path: ['builds', 'list'],
            context: { request: expressRequest },
        })

        await expect(run).rejects.toBe(failure)
        expect(capture).toHaveBeenCalledOnce()
        const call = capture.mock.calls[0]
        expect(call?.[0]).toBe(failure)
        expect(call?.[1]).toMatchObject({
            source: 'orpc',
            request: expressRequest,
            route: 'builds.list',
            correlationId: 'req-1',
        })
        expect(call?.[1]?.requestContext).toMatchObject({
            requestId: 'req-1',
            correlationId: 'req-1',
            method: 'POST',
            path: '/api/broken',
            route: 'builds.list',
        })
        expect(logger.error).not.toHaveBeenCalled()
        const response = (
            expressRequest as unknown as {
                res: { setHeader: ReturnType<typeof vi.fn> }
            }
        ).res
        expect(response.setHeader).toHaveBeenCalledWith(
            'x-request-id',
            'req-1'
        )
        expect(JSON.stringify(call?.[1]?.requestContext)).not.toContain(
            'secret-cookie'
        )
        expect(JSON.stringify(logger.error.mock.calls)).not.toContain(
            'secret-cookie'
        )
    })

    it('logs one concise error for a non-ORPC error when no insight service is configured', async () => {
        const failure = new Error('boom')
        const { run, logger } = makeHarness({
            next: () => Promise.reject(failure),
            request: { method: 'POST', url: '/broken' },
            path: ['things', 'create'],
            withInsight: false,
        })

        await expect(run).rejects.toBe(failure)
        expect(logger.error).toHaveBeenCalledOnce()
        const call = logger.error.mock.calls[0]
        expect(call).toHaveLength(1)
        expect(String(call?.[0])).toContain('things.create')
        expect(call?.[1]).toBeUndefined()
        expect(logger.debug).toHaveBeenCalledOnce()
    })

    it('captures ORPC INTERNAL_SERVER_ERROR once and logs no second error event', async () => {
        const failure = new ORPCError('INTERNAL_SERVER_ERROR', {
            message: 'Internal server error',
            data: { correlationId: 'cid-identity-1' },
        })
        const { run, logger, capture } = makeHarness({
            next: () => Promise.reject(failure),
            request: {
                method: 'POST',
                url: '/api/orpc',
                headers: { 'x-request-id': 'req-bff' },
            },
            path: ['builds', 'list'],
        })

        await expect(run).rejects.toBe(failure)
        expect(capture).toHaveBeenCalledOnce()
        const captureOptions = capture.mock.calls[0]?.[1]
        expect(captureOptions).toMatchObject({
            source: 'orpc',
            route: 'builds.list',
            correlationId: 'cid-identity-1',
        })
        expect(captureOptions?.requestContext).toMatchObject({
            requestId: 'req-bff',
            method: 'POST',
            path: '/api/orpc',
            route: 'builds.list',
        })
        expect(logger.error).not.toHaveBeenCalled()
    })

    it('logs one concise error for ORPC INTERNAL_SERVER_ERROR without insight', async () => {
        const failure = new ORPCError('INTERNAL_SERVER_ERROR', {
            message: 'Internal server error',
            data: { correlationId: 'cid-identity-1' },
        })
        const { run, logger } = makeHarness({
            next: () => Promise.reject(failure),
            path: ['builds', 'list'],
            withInsight: false,
        })

        await expect(run).rejects.toBe(failure)
        expect(logger.error).toHaveBeenCalledOnce()
        const call = logger.error.mock.calls[0]
        expect(call).toHaveLength(1)
        const message = String(call?.[0])
        expect(message).toContain('INTERNAL_SERVER_ERROR')
        expect(message).toContain('builds.list')
        expect(message).toContain('cid-identity-1')
    })

    it('warns for UNAUTHORIZED and FORBIDDEN with route and correlation id without capturing', async () => {
        for (const code of ['UNAUTHORIZED', 'FORBIDDEN'] as const) {
            const failure = new ORPCError(code, { message: 'nope' })
            Object.assign(failure, {
                request: { headers: { cookie: 'secret-cookie' } },
            })
            const { run, logger, capture } = makeHarness({
                next: () => Promise.reject(failure),
                request: {
                    method: 'POST',
                    url: '/api/admin',
                    headers: { 'x-request-id': 'req-refused' },
                },
                path: ['admin', 'delete'],
            })

            await expect(run).rejects.toBe(failure)
            expect(capture).not.toHaveBeenCalled()
            expect(logger.error).not.toHaveBeenCalled()
            expect(logger.warn).toHaveBeenCalledOnce()
            const message = String(logger.warn.mock.calls[0]?.[0])
            expect(message).toContain(code)
            expect(message).toContain('POST')
            expect(message).toContain('admin.delete')
            expect(message).toContain('req-refused')
            expect(message).not.toContain('secret-cookie')
        }
    })

    it('skips the refusal WARN when the middleware already diagnosed the request', async () => {
        const diagnosedRequest = new Request('http://service.test/rpc', {
            headers: { 'x-request-id': 'req-diagnosed' },
        })
        markRequestAuthDiagnosed(diagnosedRequest)
        const failure = new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
        const { run, logger, capture } = makeHarness({
            next: () => Promise.reject(failure),
            request: {
                method: 'GET',
                url: 'http://service.test/rpc',
                headers: { 'x-request-id': 'req-diagnosed' },
            },
            path: ['things', 'list'],
            context: { request: diagnosedRequest },
        })

        await expect(run).rejects.toBe(failure)
        expect(capture).not.toHaveBeenCalled()
        expect(logger.warn).not.toHaveBeenCalled()
        expect(logger.error).not.toHaveBeenCalled()
    })

    it('logs one structured WARN validation event for BAD_REQUEST without capturing', async () => {
        const failure = new ORPCError('BAD_REQUEST', {
            message: 'Input validation failed',
            cause: createValidationCause(),
        })
        const { run, logger, capture } = makeHarness({
            next: () => Promise.reject(failure),
            request: {
                method: 'POST',
                url: '/api/things',
                headers: { 'x-request-id': 'req-validation' },
            },
            path: ['things', 'create'],
        })

        await expect(run).rejects.toBe(failure)
        expect(capture).not.toHaveBeenCalled()
        expect(logger.error).not.toHaveBeenCalled()
        expect(logger.warn).toHaveBeenCalledOnce()
        const call = logger.warn.mock.calls[0]
        expect(call).toHaveLength(2)
        const message = String(call?.[0])
        expect(message).toContain('Validation Error [INPUT]')
        expect(message).toContain('POST')
        expect(message).toContain('things.create')
        expect(call?.[1]).toMatchObject({
            method: 'POST',
            route: 'things.create',
            traceId: 'req-validation',
            fields: ['email'],
        })
        const details = JSON.stringify(call?.[1])
        expect(details).toContain('Invalid email')
        expect(details).not.toContain('cookie')
        expect(details).not.toContain('traceId: undefined')
        expect(details).not.toContain('"traceId":undefined')
    })

    it('never writes traceId: undefined for validation errors without correlation headers', async () => {
        const failure = new ORPCError('BAD_REQUEST', {
            message: 'Input validation failed',
            cause: createValidationCause(),
        })
        const { run, logger } = makeHarness({
            next: () => Promise.reject(failure),
            request: { method: 'PUT', url: '/api/things' },
            path: ['things', 'update'],
        })

        await expect(run).rejects.toBe(failure)
        expect(logger.error).not.toHaveBeenCalled()
        expect(logger.warn).toHaveBeenCalledOnce()
        const call = logger.warn.mock.calls[0]
        const message = String(call?.[0])
        expect(message).toContain('Validation Error [INPUT]')
        expect(message).toContain('PUT')
        expect(message).toContain('things.update')
        const details = call?.[1] as Record<string, unknown>
        expect(details.method).toBe('PUT')
        expect(details.route).toBe('things.update')
        expect(details.traceId).toEqual(expect.any(String))
        expect(details.traceId).not.toBe('')
        const serialized = JSON.stringify(details)
        expect(serialized).not.toContain('traceId: undefined')
        expect(serialized).not.toContain('"traceId":undefined')
        expect(Object.values(details)).not.toContain(undefined)
    })

    it('does not log a second validation event when an ORPC 500 was already captured', async () => {
        const failure = new ORPCError('INTERNAL_SERVER_ERROR', {
            message: 'Output validation failed',
            cause: createValidationCause(),
        })
        const { run, logger, capture } = makeHarness({
            next: () => Promise.reject(failure),
            path: ['things', 'create'],
        })

        await expect(run).rejects.toBe(failure)
        expect(capture).toHaveBeenCalledOnce()
        expect(logger.error).not.toHaveBeenCalled()
        expect(logger.warn).not.toHaveBeenCalled()
    })

    it('logs a default ORPC error as a single line without leaking request headers', async () => {
        const failure = new ORPCError('NOT_FOUND', {
            message: 'Missing thing',
        })
        Object.assign(failure, {
            request: {
                headers: {
                    cookie: 'session=secret-cookie',
                    authorization: 'Bearer secret-token',
                },
            },
        })
        const { run, logger, capture } = makeHarness({
            next: () => Promise.reject(failure),
            request: {
                method: 'GET',
                url: '/api/things',
                headers: {
                    cookie: 'session=secret-cookie',
                    'x-request-id': 'req-notfound',
                },
            },
            path: ['things', 'get'],
        })

        await expect(run).rejects.toBe(failure)
        expect(capture).not.toHaveBeenCalled()
        expect(logger.error).toHaveBeenCalledOnce()
        const call = logger.error.mock.calls[0]
        expect(call).toHaveLength(1)
        const text = JSON.stringify(call)
        expect(text).toContain('NOT_FOUND')
        expect(text).toContain('things.get')
        expect(text).toContain('req-notfound')
        expect(text).not.toContain('secret-cookie')
        expect(text).not.toContain('secret-token')
    })
})
