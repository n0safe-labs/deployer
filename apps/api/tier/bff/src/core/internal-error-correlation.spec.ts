import { Logger } from '@nestjs/common'
import { ORPCError } from '@orpc/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setInternalErrorRequestContext } from '@/core/middlewares/internal-error/internal-error-context'
import { InternalErrorInsightService } from '@/core/middlewares/internal-error/internal-error-insight.service'
import { logOrpcErrors } from '@/core/modules/auth/orpc/interceptors/interceptors'

import type { Request } from 'express'

type LoggedPayload = {
    traceId: string
    correlationId: string
    route?: string
    request?: Record<string, unknown>
    error: Record<string, unknown>
    modules: Array<{ module: string; details: Record<string, unknown> }>
}

function expressRequest(requestId: string, correlationId: string): Request {
    const req = {
        method: 'POST',
        originalUrl: '/orpc/builds.list',
        url: '/orpc/builds.list',
        headers: {
            cookie: 'session=secret-bff-cookie',
            authorization: 'Bearer secret-bff-token',
        },
        ip: '10.0.0.9',
        res: { setHeader: vi.fn() },
    } as unknown as Request
    setInternalErrorRequestContext(req, {
        requestId,
        correlationId,
        method: 'POST',
        path: '/orpc/builds.list',
        ip: '10.0.0.9',
    })
    return req
}

function parsePayload(line: string): LoggedPayload {
    const prefix = 'Captured internal error: '
    expect(line.startsWith(prefix)).toBe(true)
    return JSON.parse(line.slice(prefix.length)) as LoggedPayload
}

describe('BFF internal error correlation', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('logs one structured event with route, method, requestId and upstream correlationId', async () => {
        const errorSpy = vi
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(
            () => undefined
        )
        const pgError = Object.assign(
            new Error('relation "widgets" does not exist'),
            {
                name: 'PostgresError',
                code: '42P01',
                table: 'widgets',
                schema: 'public',
            }
        )
        const responseError = Object.assign(
            new Error('Upstream service failed'),
            {
                name: 'ResponseError',
                response: {
                    status: 500,
                    headers: { 'set-cookie': 'upstream-secret-cookie' },
                    body: 'upstream-secret-body',
                },
                cause: pgError,
            }
        )
        const failure = new ORPCError('INTERNAL_SERVER_ERROR', {
            message: 'Internal server error',
            data: { correlationId: 'identity-cid-7' },
            cause: responseError,
        })
        const request = expressRequest('bff-request-1', 'bff-context-cid')
        const run = logOrpcErrors(
            new Logger('ORPC Errors'),
            new InternalErrorInsightService()
        )({
            next: () => Promise.reject(failure),
            request: { method: 'POST', url: '/orpc/builds.list', headers: {} },
            path: ['builds', 'list'],
            context: { request },
        } as never)

        await expect(run).rejects.toBe(failure)
        expect(errorSpy).toHaveBeenCalledOnce()
        expect(errorSpy.mock.calls[0]).toHaveLength(1)

        const payload = parsePayload(String(errorSpy.mock.calls[0]?.[0]))
        expect(payload.traceId).toBe('identity-cid-7')
        expect(payload.correlationId).toBe('identity-cid-7')
        expect(payload.route).toBe('builds.list')
        expect(payload.request).toMatchObject({
            requestId: 'bff-request-1',
            correlationId: 'identity-cid-7',
            method: 'POST',
            path: '/orpc/builds.list',
            route: 'builds.list',
            ip: '10.0.0.9',
        })
        expect(payload.error.correlationId).toBe('identity-cid-7')
        expect(payload.modules.map((module) => module.module)).toEqual([
            'orpc',
        ])

        const logged = JSON.stringify(payload)
        expect(logged).toContain('widgets')
        expect(logged).not.toContain('secret-bff-cookie')
        expect(logged).not.toContain('secret-bff-token')
        expect(logged).not.toContain('upstream-secret-cookie')
        expect(logged).not.toContain('upstream-secret-body')

        const response = (
            request as unknown as {
                res: { setHeader: ReturnType<typeof vi.fn> }
            }
        ).res
        expect(response.setHeader).toHaveBeenCalledWith(
            'x-request-id',
            'bff-request-1'
        )
    })

    it('uses the request context correlationId when the ORPC error carries none', async () => {
        const errorSpy = vi
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'debug').mockImplementation(
            () => undefined
        )
        const failure = new ORPCError('INTERNAL_SERVER_ERROR', {
            message: 'Internal server error',
            cause: new Error('root failure'),
        })
        const request = expressRequest('bff-request-2', 'bff-correlation-2')
        const run = logOrpcErrors(
            new Logger('ORPC Errors'),
            new InternalErrorInsightService()
        )({
            next: () => Promise.reject(failure),
            request: { method: 'POST', url: '/orpc/builds.list', headers: {} },
            path: ['builds', 'list'],
            context: { request },
        } as never)

        await expect(run).rejects.toBe(failure)
        expect(errorSpy).toHaveBeenCalledOnce()

        const payload = parsePayload(String(errorSpy.mock.calls[0]?.[0]))
        expect(payload.traceId).toBe('bff-correlation-2')
        expect(payload.correlationId).toBe('bff-correlation-2')
        expect(payload.request).toMatchObject({
            requestId: 'bff-request-2',
            correlationId: 'bff-correlation-2',
            method: 'POST',
            path: '/orpc/builds.list',
            route: 'builds.list',
        })
    })
})
