import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { AccessPolicy } from '@deployer/nest-effect'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { TracesService } from '../traces.service'

import { TracesController } from './traces.controller'

const TRACE_ID = 'a'.repeat(32)

const STATUS = {
    store: 'persisted_otlp',
    available: true,
    error: null,
    checkedAt: '2026-12-16T12:00:00.000Z',
}

const SEARCH = {
    status: STATUS,
    traces: [
        {
            traceId: TRACE_ID,
            rootName: 'GET /checkout',
            rootServiceName: 'api',
            startedAt: '2026-12-16T11:59:00.000Z',
            durationMs: 120,
            spanCount: 2,
            errorCount: 0,
        },
    ],
    truncated: false,
}

const DETAIL = {
    status: STATUS,
    traceId: TRACE_ID,
    found: true,
    startedAt: '2026-12-16T11:59:00.000Z',
    durationMs: 120,
    services: ['api'],
    spans: [],
}

function makeWorld(options: {
    readonly role?: string | null
    readonly permissions?: readonly string[]
}) {
    const traces = {
        status: vi.fn(() => Effect.succeed(STATUS)),
        search: vi.fn(() => Effect.succeed(SEARCH)),
        get: vi.fn(() => Effect.succeed(DETAIL)),
    }
    const role = options.role === undefined ? 'viewer' : options.role
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: {
                      id: 'user-1',
                      role,
                      name: 'Ada Lovelace',
                      email: 'ada@example.test',
                  },
              } as unknown as UserSession)
    const permissions = options.permissions ?? ['analytics:read']
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(AccessPolicy, {
            mode: 'enforce',
            store: {
                capabilities: () =>
                    Promise.resolve({
                        permissions: [...permissions] as never,
                        sources: ['spec'],
                    }),
            },
        } as never).pipe(
            Context.add(SessionResolver, {
                resolve: () => Effect.succeed(session),
            } as never),
            Context.add(TracesService, traces as never)
        ),
    }
    return { traces, context }
}

const controller = new TracesController()

describe('traces BFF controller access', () => {
    it('allows an authenticated caller with analytics:read and forwards exact input', async () => {
        const { traces, context } = makeWorld({})
        await expect(
            call(controller.search(), {}, { context })
        ).resolves.toEqual(SEARCH)
        await expect(
            call(controller.status(), {}, { context })
        ).resolves.toEqual(STATUS)
        await expect(
            call(
                controller.get(),
                { params: { traceId: TRACE_ID } },
                { context }
            )
        ).resolves.toEqual(DETAIL)
        expect(traces.search).toHaveBeenCalledWith(
            expect.objectContaining({
                service: null,
                limit: 50,
                window: null,
            })
        )
        expect(traces.status).toHaveBeenCalledOnce()
        expect(traces.get).toHaveBeenCalledWith(TRACE_ID)
    })

    it('refuses anonymous callers with 401 on every procedure', async () => {
        const { traces, context } = makeWorld({ role: null })
        await expect(
            call(controller.search(), {}, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            call(controller.status(), {}, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            call(
                controller.get(),
                { params: { traceId: TRACE_ID } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(traces.search).not.toHaveBeenCalled()
        expect(traces.status).not.toHaveBeenCalled()
        expect(traces.get).not.toHaveBeenCalled()
    })

    it('refuses a caller without analytics:read with 403', async () => {
        const { traces, context } = makeWorld({ permissions: [] })
        for (const procedure of [
            call(controller.search(), {}, { context }),
            call(controller.status(), {}, { context }),
            call(
                controller.get(),
                { params: { traceId: TRACE_ID } },
                { context }
            ),
        ]) {
            await expect(procedure).rejects.toMatchObject({
                code: 'FORBIDDEN',
            })
        }
        expect(traces.search).not.toHaveBeenCalled()
        expect(traces.status).not.toHaveBeenCalled()
        expect(traces.get).not.toHaveBeenCalled()
    })

    it('propagates typed store-unavailable errors unchanged', async () => {
        const { traces, context } = makeWorld({})
        const failure = {
            _tag: 'TracesStoreUnavailableError',
            kind: 'dependency_missing',
        }
        traces.search.mockReturnValue(Effect.fail(failure) as never)
        const caught = await call(controller.search(), {}, { context }).catch(
            (error: unknown) => error
        )
        expect(caught).toBe(failure)
    })
})

describe('traces BFF controller declarations', () => {
    const source = readFileSync(
        fileURLToPath(new URL('./traces.controller.ts', import.meta.url)),
        'utf8'
    )

    it('declares auth + one shared analytics access gate per procedure', () => {
        expect(source.match(/\.use\(requireAuth\(\)\)/g)).toHaveLength(3)
        expect(
            source.match(
                /\.use\(accessRequired\(PlatformAnalytics\.can\('read'\)\)\)/g
            )
        ).toHaveLength(3)
        expect(source.match(/@Implement\(/g)).toHaveLength(3)
    })
})
