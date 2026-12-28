import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RequestsQuery } from '@deployer/bff-contracts/modules/requests'
import type { RequestsReadOutput } from '@deployer/runtime-contracts/modules/requests'

import { RequestsClientsPort } from '../requests.clients.port'

import { RequestsService } from './requests.service'

function query(overrides: Partial<RequestsQuery> = {}): RequestsQuery {
    return {
        range: '1h',
        limit: 100,
        ...overrides,
    }
}

function read(overrides: Partial<RequestsReadOutput> = {}): RequestsReadOutput {
    return {
        range: '1h',
        applied: {
            host: null,
            path: null,
            method: null,
            status: null,
            statusClass: null,
            service: null,
            router: null,
            limit: 100,
        },
        events: [],
        nextCursor: null,
        hasMore: false,
        summary: {
            total: 2,
            errors: 1,
            errorRate: 0.5,
            bytes: 300,
            p50DurationMs: 10,
            p95DurationMs: 90,
            firstAt: '2026-12-08T11:00:00.000Z',
            lastAt: '2026-12-08T11:59:00.000Z',
            statusClasses: [
                { statusClass: '1xx', count: 0, rate: 0 },
                { statusClass: '2xx', count: 1, rate: 0.5 },
                { statusClass: '3xx', count: 0, rate: 0 },
                { statusClass: '4xx', count: 0, rate: 0 },
                { statusClass: '5xx', count: 1, rate: 0.5 },
            ],
            timeline: [],
            topHosts: [],
            topPaths: [],
            topRouters: [],
        },
        source: {
            configured: true,
            ingress: 'deployer-traefik',
            platformManaged: true,
            accessLogEnabled: true,
            format: 'json',
            reason: null,
            retentionDays: 7,
            maxRows: 20_000,
            lastEventAt: '2026-12-08T11:59:00.000Z',
        },
        truncated: false,
        generatedAt: '2026-12-08T12:00:00.000Z',
        ...overrides,
    }
}

function setup(options?: { read?: RequestsReadOutput; failure?: unknown }) {
    const runtimeGet = vi.fn(() =>
        options?.failure === undefined
            ? Effect.succeed(options?.read ?? read())
            : Effect.fail(options.failure)
    )
    const port = {
        bindEffect: (name: string) =>
            name === 'runtime' ? { get: runtimeGet } : {},
    }
    const service = new RequestsService.live()
    const run = (input: RequestsQuery) =>
        Effect.runPromise(
            service
                .screen(input)
                .pipe(Effect.provideService(RequestsClientsPort, port as never))
        )
    return { run, runtimeGet }
}

describe('RequestsService.screen', () => {
    it('forwards the bounded query and maps a live window', async () => {
        const { run, runtimeGet } = setup()
        const input = query({ host: 'api.example.com', method: 'GET' })

        const screen = await run(input)

        expect(runtimeGet).toHaveBeenCalledWith({ query: input })
        expect(screen.status).toBe('live')
        expect(screen.range).toBe('1h')
        expect(screen.summary?.total).toBe(2)
        expect(screen.source?.configured).toBe(true)
        expect(screen.source?.platformManaged).toBe(true)
        expect(screen.notChecked).toEqual([])
        expect(screen.denied).toEqual([])
    })

    it('forwards the next-page cursor and hasMore', async () => {
        const cursor = {
            before: '2026-12-08T11:59:00.000Z',
            beforeId: '00000000-0000-4000-8000-000000000001',
        }
        const { run } = setup({
            read: read({ nextCursor: cursor, hasMore: true }),
        })

        const screen = await run(query())

        expect(screen.nextCursor).toEqual(cursor)
        expect(screen.hasMore).toBe(true)
    })

    it('distinguishes an empty window from an unconfigured source', async () => {
        const empty = await setup({
            read: read({ summary: { ...read().summary, total: 0 } }),
        }).run(query())
        expect(empty.status).toBe('empty')

        const unconfigured = await setup({
            read: read({
                source: {
                    ...read().source,
                    configured: false,
                    accessLogEnabled: false,
                    format: null,
                    reason: 'The Traefik ingress is running without access logs.',
                },
            }),
        }).run(query())
        expect(unconfigured.status).toBe('not-configured')
        expect(unconfigured.source?.reason).toContain('without access logs')
    })

    it('keeps a failed runtime read distinguishable from no traffic', async () => {
        const { run } = setup({ failure: new Error('runtime down') })

        const screen = await run(query({ host: 'api.example.com' }))

        expect(screen.status).toBe('unavailable')
        expect(screen.summary).toBeNull()
        expect(screen.events).toEqual([])
        expect(screen.notChecked).toEqual(['runtime'])
        expect(screen.denied).toEqual([])
        expect(screen.applied.host).toBe('api.example.com')
    })

    it('reports a refusal as denied, not as an empty read', async () => {
        const { run } = setup({
            failure: Object.assign(new Error('forbidden'), {
                code: 'FORBIDDEN',
                status: 403,
            }),
        })

        const screen = await run(query())

        expect(screen.status).toBe('unavailable')
        expect(screen.notChecked).toEqual([])
        expect(screen.denied).toEqual(['runtime'])
    })
})
