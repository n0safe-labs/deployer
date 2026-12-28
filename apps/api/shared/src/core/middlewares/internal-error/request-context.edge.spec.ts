import { describe, expect, it, vi } from 'vitest'

import { getInternalErrorRequestContext } from './internal-error-context'
import { requestContext } from './request-context.edge'

import type { Request, Response } from 'express'

function request(
    over: Record<string, unknown> = {},
    headers: Record<string, string> = {}
): Request {
    return {
        ip: '127.0.0.1',
        method: 'GET',
        originalUrl: '/api/things',
        url: '/things',
        headers,
        get: (name: string) => headers[name],
        ...over,
    } as unknown as Request
}

function response() {
    const setHeader = vi.fn()
    return {
        res: { setHeader } as unknown as Response,
        setHeader,
    }
}

const UUID_PATTERN = /^[0-9a-f-]{36}$/

describe('requestContext edge', () => {
    it("keeps the caller's x-request-id and echoes it first", () => {
        const req = request({}, { 'x-request-id': 'req-1' })
        const { res, setHeader } = response()

        requestContext()(req, res, vi.fn())

        expect(setHeader.mock.calls[0]).toEqual(['x-request-id', 'req-1'])
        expect(getInternalErrorRequestContext(req)).toMatchObject({
            requestId: 'req-1',
            correlationId: 'req-1',
            method: 'GET',
            path: '/api/things',
        })
        expect(getInternalErrorRequestContext(req)?.route).toBeUndefined()
    })

    it('derives requestId from x-correlation-id when no request id was sent', () => {
        const req = request({}, { 'x-correlation-id': 'corr-9' })
        const { res, setHeader } = response()

        requestContext()(req, res, vi.fn())

        expect(setHeader.mock.calls[0]).toEqual(['x-request-id', 'corr-9'])
        expect(setHeader).toHaveBeenCalledWith('x-correlation-id', 'corr-9')
        expect(getInternalErrorRequestContext(req)).toMatchObject({
            requestId: 'corr-9',
            correlationId: 'corr-9',
        })
    })

    it('keeps both ids when the caller sent both', () => {
        const req = request(
            {},
            { 'x-request-id': 'req-1', 'x-correlation-id': 'corr-9' }
        )
        const { res, setHeader } = response()

        requestContext()(req, res, vi.fn())

        expect(setHeader.mock.calls[0]).toEqual(['x-request-id', 'req-1'])
        expect(setHeader).toHaveBeenCalledWith('x-correlation-id', 'corr-9')
        expect(getInternalErrorRequestContext(req)).toMatchObject({
            requestId: 'req-1',
            correlationId: 'corr-9',
        })
    })

    it('replaces blank or unsafe ids with one generated UUID', () => {
        for (const unsafe of ['   ', 'bad\nvalue', 'a'.repeat(129)]) {
            const req = request(
                {},
                { 'x-request-id': unsafe, 'x-correlation-id': unsafe }
            )
            const { res, setHeader } = response()

            requestContext()(req, res, vi.fn())

            const id = getInternalErrorRequestContext(req)
            expect(id?.requestId).toMatch(UUID_PATTERN)
            expect(id?.correlationId).toBe(id?.requestId)
            expect(setHeader.mock.calls[0]).toEqual(['x-request-id', id?.requestId])
        }
    })

    it('stores the method, path and optional route shape', () => {
        const req = request(
            {
                method: 'POST',
                originalUrl: '/api/widgets?ok=1',
                url: '/widgets',
                ip: '10.0.0.7',
            },
            {}
        )
        const { res } = response()

        requestContext()(req, res, vi.fn())

        expect(getInternalErrorRequestContext(req)).toMatchObject({
            method: 'POST',
            path: '/api/widgets?ok=1',
            ip: '10.0.0.7',
        })
        expect(getInternalErrorRequestContext(req)?.route).toBeUndefined()
    })

    it('falls back to url when originalUrl is absent', () => {
        const req = request({ originalUrl: undefined, url: '/fallback' })
        const { res } = response()

        requestContext()(req, res, vi.fn())

        expect(getInternalErrorRequestContext(req)?.path).toBe('/fallback')
    })
})
