import '@orpc/effect/extensions/effect'

import { getEventMeta } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'
import type {
    RuntimeLogLine,
    RuntimeLogTailEvent,
    RuntimeLogTailQuery,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeLogTailError,
    RuntimeLogTailService,
    type RuntimeLogTailServiceShape,
} from '../services/runtime-log-tail.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeH05LogsController } from './runtime-h05-logs.controller'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['logs.read'],
    expiresAt: 4_102_444_800_000,
}

const LINE_EVENT: RuntimeLogTailEvent = {
    type: 'line',
    line: {
        id: 'c1:2026-01-01T00:00:00.000Z:0',
        cursor: 'tail_cursor_1',
        at: '2026-01-01T00:00:00.000Z',
        containerId: 'c1',
        containerName: 'api-1',
        source: 'docker',
        stream: 'stdout',
        level: 'info',
        format: 'structured',
        message: 'hello',
        fields: {},
    },
}

async function* eventsOf(
    ...events: readonly RuntimeLogTailEvent[]
): AsyncGenerator<RuntimeLogTailEvent> {
    await Promise.resolve()
    for (const event of events) yield event
}

function logLinesOf(): AsyncIterable<RuntimeLogLine> {
    return {
        [Symbol.asyncIterator]: () => ({
            next: () =>
                Promise.resolve({
                    done: true as const,
                    value: undefined,
                }),
        }),
    }
}

function fakeRuntime(
    overrides: Partial<RuntimeServiceShape> = {}
): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: ['identity', 'discovery', 'logs'],
            }),
        whoami: (workload) =>
            Effect.succeed({
                workloadId: workload.workloadId,
                serviceId: workload.serviceId,
                deploymentId: workload.deploymentId,
                projectId: workload.projectId,
                environment: workload.environment,
                node: workload.node,
                scopes: [...workload.scopes],
                protocolVersion: 1,
            }),
        resolve: () => Effect.succeed({} as never),
        list: () => Effect.succeed({ services: [] }),
        wait: (name) =>
            Effect.succeed({
                name,
                endpoint: 'http://api-1',
                healthy: true,
                replicas: 1,
                deploymentId: null,
            }),
        logs: () => Effect.succeed({ lines: [], truncated: false }),
        stream: () => Effect.succeed(logLinesOf()),
        ...overrides,
    }
}

function fakeTail(
    overrides: Partial<RuntimeLogTailServiceShape> = {}
): RuntimeLogTailServiceShape {
    return {
        tail: () => Effect.succeed(eventsOf(LINE_EVENT)),
        ...overrides,
    }
}

function contextFor(
    options: {
        readonly runtime?: RuntimeServiceShape
        readonly tail?: RuntimeLogTailServiceShape
        readonly scopes?: readonly string[]
        readonly headers?: Record<string, string | string[]>
    } = {}
) {
    const runtime = options.runtime ?? fakeRuntime()
    const tail = options.tail ?? fakeTail()
    return {
        'effect/context': Context.make(RuntimeService, runtime).pipe(
            Context.add(RuntimeLogTailService, tail as never)
        ),
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? PRINCIPAL.scopes,
        },
        request: { headers: options.headers ?? {} },
        requestId: 'req-1',
    }
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
    const events: T[] = []
    for await (const event of iterable) events.push(event)
    return events
}

describe('RuntimeH05LogsController', () => {
    it('streams tail events with SSE event ids and derives deployment from context', async () => {
        let receivedCall: unknown
        let receivedQuery: RuntimeLogTailQuery | undefined
        const endEvent: RuntimeLogTailEvent = {
            type: 'end',
            cursor: 'tail_cursor_1',
            reason: 'completed',
            at: '2026-01-01T00:00:01.000Z',
        }
        const tail = fakeTail({
            tail: (call, query) => {
                receivedCall = call
                receivedQuery = query as RuntimeLogTailQuery
                return Effect.succeed(eventsOf(LINE_EVENT, endEvent))
            },
        })
        const controller = new RuntimeH05LogsController()
        const output = await callProcedure<AsyncIterable<RuntimeLogTailEvent>>(
            controller.tail(),
            { query: { mode: 'text', tail: 5, follow: false } },
            contextFor({ tail })
        )
        const events = await collect(output)
        expect(events).toEqual([LINE_EVENT, endEvent])
        expect(getEventMeta(events[0])?.id).toBe('tail_cursor_1')
        expect(getEventMeta(events[1])?.id).toBe('tail_cursor_1')
        expect(receivedCall).toMatchObject({
            workload: {
                deploymentId: 'dep-1',
                workloadId: 'api:production',
            },
            requestId: 'req-1',
        })
        expect(receivedQuery).toMatchObject({
            mode: 'text',
            tail: 5,
            follow: false,
        })
        expect(receivedQuery).not.toHaveProperty('deploymentId')
    })

    it('falls back to Last-Event-ID when query.after is absent', async () => {
        const queries: unknown[] = []
        const tail = fakeTail({
            tail: (_call, query) => {
                queries.push(query)
                return Effect.succeed(eventsOf(LINE_EVENT))
            },
        })
        const controller = new RuntimeH05LogsController()
        await collect(
            await callProcedure<AsyncIterable<RuntimeLogTailEvent>>(
                controller.tail(),
                { query: { follow: false } },
                contextFor({
                    tail,
                    headers: { 'last-event-id': 'from-header' },
                })
            )
        )
        await collect(
            await callProcedure<AsyncIterable<RuntimeLogTailEvent>>(
                controller.tail(),
                { query: { after: 'from-query', follow: false } },
                contextFor({
                    tail,
                    headers: { 'last-event-id': 'from-header' },
                })
            )
        )
        expect(queries[0]).toMatchObject({ after: 'from-header' })
        expect(queries[1]).toMatchObject({ after: 'from-query' })
    })

    it('gates on logs.read scope first and then on the logs feature', async () => {
        const tail = fakeTail({ tail: vi.fn() as never })
        const controller = new RuntimeH05LogsController()
        await expect(
            callProcedure(
                controller.tail(),
                { query: { follow: false } },
                contextFor({ tail, scopes: ['identity'] })
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        expect(tail.tail).not.toHaveBeenCalled()

        await expect(
            callProcedure(
                controller.tail(),
                { query: { follow: false } },
                contextFor({
                    tail,
                    runtime: fakeRuntime({
                        info: () =>
                            Effect.succeed({
                                protocolVersion: 1,
                                minProtocolVersion: 1,
                                maxProtocolVersion: 1,
                                features: ['identity'],
                            }),
                    }),
                })
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                details: { feature: 'logs' },
            },
        })
        expect(tail.tail).not.toHaveBeenCalled()
    })

    it('maps cursor, source and stream failures to typed contract errors', async () => {
        const controller = new RuntimeH05LogsController()
        const cursorFailure = fakeTail({
            tail: () =>
                Effect.fail(
                    new RuntimeLogTailError({
                        kind: 'cursor_invalid',
                        message: 'Malformed log tail cursor',
                        reason: 'invalid_cursor',
                        retryable: false,
                    })
                ),
        })
        await expect(
            callProcedure(
                controller.tail(),
                { query: { after: 'bogus', follow: false } },
                contextFor({ tail: cursorFailure })
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                reason: 'invalid_cursor',
            },
        })

        const sourceFailure = fakeTail({
            tail: () =>
                Effect.fail(
                    new RuntimeLogTailError({
                        kind: 'source_unavailable',
                        message: 'Kubernetes log tail unavailable',
                        reason: 'log_source_unavailable',
                        retryable: false,
                        details: {
                            dependency: 'kubernetes-api',
                            manualPath: 'Operator -> Kubernetes API',
                            retryable: false,
                        },
                    })
                ),
        })
        await expect(
            callProcedure(
                controller.tail(),
                { query: { follow: false } },
                contextFor({ tail: sourceFailure })
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                reason: 'log_source_unavailable',
                retryable: false,
                details: {
                    dependency: 'kubernetes-api',
                    manualPath: 'Operator -> Kubernetes API',
                    retryable: false,
                },
            },
        })

        const streamFailure = fakeTail({
            tail: () =>
                Effect.fail(
                    new RuntimeLogTailError({
                        kind: 'stream_failed',
                        message: 'Docker stream failed',
                        reason: 'log_stream_failed',
                        retryable: true,
                        details: { dependency: 'docker-engine' },
                    })
                ),
        })
        await expect(
            callProcedure(
                controller.tail(),
                { query: { follow: false } },
                contextFor({ tail: streamFailure })
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                reason: 'log_stream_failed',
                retryable: true,
            },
        })
    })
})
