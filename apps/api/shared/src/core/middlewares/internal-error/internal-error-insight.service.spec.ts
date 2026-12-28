import { Logger } from '@nestjs/common'
import { ORPCError } from '@orpc/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    getInternalErrorRequestContext,
    setInternalErrorRequestContext,
} from './internal-error-context'
import { InternalErrorInsightService } from './internal-error-insight.service'

import type { Request } from 'express'

type LoggedPayload = {
    traceId: string
    correlationId: string
    route?: string
    source: string
    request?: Record<string, unknown>
    error: Record<string, unknown> & { causes?: Record<string, unknown>[] }
    modules: Array<{ module: string; details: Record<string, unknown> }>
}

function expressRequest(
    over: Record<string, unknown> = {},
    headers: Record<string, string> = {}
): Request {
    return {
        method: 'POST',
        originalUrl: '/orpc/builds.list',
        url: '/orpc/builds.list',
        headers,
        ip: '10.0.0.5',
        ...over,
    } as unknown as Request
}

function withStoredContext(req: Request): Request {
    setInternalErrorRequestContext(req, {
        requestId: 'req-stored-1',
        correlationId: 'ctx-correlation-1',
        method: 'POST',
        path: '/orpc/builds.list',
        ip: '10.0.0.5',
        userAgent: 'secret-agent/1.0',
    })
    return req
}

function buildFailure() {
    const pgError = Object.assign(
        new Error(
            'duplicate key value violates unique constraint "users_email_key"'
        ),
        {
            name: 'PostgresError',
            code: '23505',
            table: 'users',
            schema: 'public',
            constraint: 'users_email_key',
        }
    )
    const drizzleError = Object.assign(
        new Error(
            'Failed query: select "users"."password_hash" from "users" where "users"."email" = $1\nparams: secret@example.com,super-secret-token'
        ),
        {
            name: 'DrizzleQueryError',
            cause: pgError,
        }
    )
    const storageFailure = Object.assign(
        new Error('The store is unavailable.'),
        {
            name: 'StorageFailure',
            _tag: 'StorageFailure',
            kind: 'dependency_missing',
            cause: drizzleError,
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
            cause: storageFailure,
        }
    )
    const error = new ORPCError('INTERNAL_SERVER_ERROR', {
        message: 'Internal server error',
        data: {
            correlationId: 'cid-upstream-7',
            token: 'secret-orpc-data',
        },
        cause: responseError,
    })

    return { error, pgError }
}

function spyLoggers() {
    const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined)
    const debug = vi
        .spyOn(Logger.prototype, 'debug')
        .mockImplementation(() => undefined)
    return { error, debug }
}

function parseLoggedPayload(line: string): LoggedPayload {
    const prefix = 'Captured internal error: '
    expect(line.startsWith(prefix)).toBe(true)
    return JSON.parse(line.slice(prefix.length)) as LoggedPayload
}

describe('InternalErrorInsightService', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('logs one structured event with unified ids, route, method and a safe cause chain', () => {
        const { error: errorSpy, debug: debugSpy } = spyLoggers()
        const insight = new InternalErrorInsightService()
        const req = withStoredContext(
            expressRequest(
                {},
                {
                    cookie: 'session=secret-cookie',
                    authorization: 'Bearer secret-authorization',
                }
            )
        )
        const { error } = buildFailure()

        const result = insight.capture(error, {
            source: 'orpc',
            request: req,
            route: 'builds.list',
        })

        expect(result).toMatchObject({
            traceId: 'cid-upstream-7',
            correlationId: 'cid-upstream-7',
            requestId: 'req-stored-1',
            route: 'builds.list',
            method: 'POST',
        })
        expect(errorSpy).toHaveBeenCalledOnce()
        expect(errorSpy.mock.calls[0]).toHaveLength(1)
        expect(debugSpy).toHaveBeenCalledOnce()
        expect(String(debugSpy.mock.calls[0]?.[0])).toContain(
            'Internal server error'
        )

        const payload = parseLoggedPayload(
            String(errorSpy.mock.calls[0]?.[0])
        )
        expect(payload.traceId).toBe('cid-upstream-7')
        expect(payload.correlationId).toBe('cid-upstream-7')
        expect(payload.route).toBe('builds.list')
        expect(payload.request).toMatchObject({
            requestId: 'req-stored-1',
            correlationId: 'cid-upstream-7',
            method: 'POST',
            path: '/orpc/builds.list',
            route: 'builds.list',
            ip: '10.0.0.5',
        })
        expect(payload.request).not.toHaveProperty('userAgent')
        expect(payload.error.correlationId).toBe('cid-upstream-7')

        const causes = payload.error.causes ?? []
        expect(causes).toHaveLength(4)
        expect(causes[0]).toMatchObject({
            name: 'ResponseError',
            message: 'Upstream service failed',
        })
        expect(causes[1]).toMatchObject({ name: 'StorageFailure' })
        expect(causes[1]).not.toHaveProperty('message')
        expect(causes[2]).toMatchObject({
            name: 'DrizzleQueryError',
            message: 'Failed query (SQL and parameters redacted)',
        })
        expect(causes[3]).toMatchObject({
            name: 'PostgresError',
            code: '23505',
            table: 'users',
            schema: 'public',
            constraint: 'users_email_key',
        })
        expect(String(causes[3]?.message)).toContain('duplicate key value')

        expect(payload.modules.map((module) => module.module)).toEqual([
            'orpc',
        ])
        const orpc = payload.modules[0]?.details
        expect(orpc).toMatchObject({
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Internal server error',
            correlationId: 'cid-upstream-7',
            causeName: 'ResponseError',
        })
        expect(
            (orpc?.data as Record<string, unknown> | undefined)
                ?.correlationId
        ).toBe('cid-upstream-7')
        expect(orpc?.causes).toHaveLength(4)

        const logged = String(errorSpy.mock.calls[0]?.[0])
        for (const secret of [
            'secret-cookie',
            'secret-authorization',
            'secret-agent/1.0',
            'secret-orpc-data',
            'upstream-secret-cookie',
            'upstream-secret-body',
            'password_hash',
            'secret@example.com',
            'super-secret-token',
        ]) {
            expect(logged).not.toContain(secret)
        }
    })

    it('lets an explicit correlationId override the error data and request context', () => {
        const { error: errorSpy } = spyLoggers()
        const insight = new InternalErrorInsightService()
        const req = withStoredContext(expressRequest())
        const { error } = buildFailure()

        const result = insight.capture(error, {
            source: 'orpc',
            request: req,
            route: 'builds.list',
            correlationId: 'override-cid',
        })

        expect(result).toMatchObject({
            traceId: 'override-cid',
            correlationId: 'override-cid',
            requestId: 'req-stored-1',
        })
        const payload = parseLoggedPayload(
            String(errorSpy.mock.calls[0]?.[0])
        )
        expect(payload.traceId).toBe('override-cid')
        expect(payload.correlationId).toBe('override-cid')
        expect(payload.request?.correlationId).toBe('override-cid')
        expect(payload.request?.requestId).toBe('req-stored-1')
    })

    it('adopts the ORPC data correlationId when no request is passed', () => {
        const { error: errorSpy } = spyLoggers()
        const insight = new InternalErrorInsightService()
        const { error } = buildFailure()

        const result = insight.capture(error, { source: 'orpc' })

        expect(result).toMatchObject({
            traceId: 'cid-upstream-7',
            correlationId: 'cid-upstream-7',
            requestId: 'cid-upstream-7',
        })
        const payload = parseLoggedPayload(
            String(errorSpy.mock.calls[0]?.[0])
        )
        expect(payload.traceId).toBe('cid-upstream-7')
        expect(payload.error.correlationId).toBe('cid-upstream-7')
        expect(payload.request).toBeUndefined()
        expect(payload.modules.map((module) => module.module)).toEqual([
            'orpc',
        ])
    })

    it('derives a request context without the edge and uses fallback only when no specific module matches', () => {
        const { error: errorSpy } = spyLoggers()
        const insight = new InternalErrorInsightService()
        const req = expressRequest(
            {},
            {
                'x-request-id': 'req-edge-absent',
                'x-correlation-id': 'corr-edge-absent',
            }
        )

        const result = insight.capture(new Error('plain failure'), {
            source: 'orpc',
            request: req,
            route: 'things.list',
        })

        expect(result).toMatchObject({
            traceId: 'corr-edge-absent',
            correlationId: 'corr-edge-absent',
            requestId: 'req-edge-absent',
            route: 'things.list',
            method: 'POST',
        })
        expect(getInternalErrorRequestContext(req)).toMatchObject({
            requestId: 'req-edge-absent',
            correlationId: 'corr-edge-absent',
            path: '/orpc/builds.list',
        })
        const payload = parseLoggedPayload(
            String(errorSpy.mock.calls[0]?.[0])
        )
        expect(payload.request).toMatchObject({
            requestId: 'req-edge-absent',
            correlationId: 'corr-edge-absent',
            method: 'POST',
            path: '/orpc/builds.list',
            route: 'things.list',
        })
        expect(payload.modules.map((module) => module.module)).toEqual([
            'fallback',
        ])
    })

    it('logs only debug and returns ids for a client abort', () => {
        const { error: errorSpy, debug: debugSpy } = spyLoggers()
        const insight = new InternalErrorInsightService()
        const req = withStoredContext(expressRequest())
        const abort = Object.assign(
            new Error('Writable stream closed before it finished writing'),
            { name: 'AbortError' }
        )

        const result = insight.capture(abort, {
            source: 'orpc',
            request: req,
        })

        expect(errorSpy).not.toHaveBeenCalled()
        expect(debugSpy).toHaveBeenCalledOnce()
        expect(result).toMatchObject({
            traceId: 'ctx-correlation-1',
            correlationId: 'ctx-correlation-1',
            requestId: 'req-stored-1',
        })
    })

    it('handles circular causes without throwing', () => {
        const { error: errorSpy } = spyLoggers()
        const insight = new InternalErrorInsightService()
        const cyclic = Object.assign(new Error('cycle root'), {
            cause: undefined as unknown,
        })
        cyclic.cause = cyclic

        expect(() =>
            insight.capture(cyclic, { source: 'unknown' })
        ).not.toThrow()
        expect(errorSpy).toHaveBeenCalledOnce()
        const payload = parseLoggedPayload(
            String(errorSpy.mock.calls[0]?.[0])
        )
        expect(payload.error.causes).toBeUndefined()
        expect(payload.modules.map((module) => module.module)).toEqual([
            'fallback',
        ])
    })
})
