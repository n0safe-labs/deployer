import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import {
    RUNTIME_LOG_EMIT_MAX_LINES,
    RUNTIME_LOG_FIELDS_MAX_BYTES,
    RUNTIME_LOG_MESSAGE_MAX_BYTES,
    encodeRuntimeLogHistoryCursor,
    type RuntimeLogLine,
    type RuntimeLogStreamQuery,
} from '@deployer/runtime-app-contracts'

import {
    DockerEngine,
    DockerEngineError,
} from '../../../network/doors/docker-engine/docker-engine'
import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainCursorExpiredError,
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainGatewayShape,
    type RuntimeLogHistoryPage,
} from './runtime-domain-gateway.service'
import {
    RuntimeLogsInvalidArgumentError,
    RuntimeLogsPayloadTooLargeError,
    RuntimeLogsService,
    toHistoryLineFromLive,
    type RuntimeLogHistoryLine,
} from './runtime-logs.service'
import { RuntimeService, type RuntimeServiceShape } from './runtime.service'

const workload: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['logs.read', 'logs.write'],
    expiresAt: 4_102_444_800_000,
}

const call: RuntimeDomainCall = {
    workload,
    requestId: 'req-1',
    traceparent: null,
}

const NOW = '2026-01-01T00:00:00.000Z'

function historyLine(
    id: string,
    at: string,
    message: string,
    overrides: Partial<RuntimeLogHistoryLine> = {}
): RuntimeLogHistoryLine {
    return {
        id,
        at,
        receivedAt: NOW,
        level: 'info',
        stream: 'stdout',
        message,
        fields: {},
        traceparent: null,
        traceId: null,
        spanId: null,
        containerId: 'c1',
        containerName: 'api-1',
        source: 'store',
        serviceId: workload.serviceId,
        deploymentId: workload.deploymentId,
        environment: workload.environment,
        ...overrides,
    }
}

function page(
    lines: RuntimeLogHistoryLine[],
    truncated = false
): RuntimeLogHistoryPage {
    return {
        lines,
        nextCursor: null,
        truncated,
        retentionFrom: NOW,
        generatedAt: NOW,
    }
}

const fakeNodeState = {
    state: () => Effect.succeed({ config: null }),
} as never

function liveLine(
    id: string,
    at: string,
    text: string,
    overrides: Partial<RuntimeLogLine> = {}
): RuntimeLogLine {
    return {
        id,
        at,
        containerId: 'c1',
        containerName: 'api-1',
        stream: 'stdout',
        level: 'info',
        text,
        ...overrides,
    }
}

function makeRuntime(
    stream: (
        deploymentId: string,
        query: RuntimeLogStreamQuery
    ) => Effect.Effect<AsyncIterable<RuntimeLogLine>, DockerEngineError>
): RuntimeServiceShape {
    return {
        info: () => Effect.succeed({} as never),
        whoami: () => Effect.succeed({} as never),
        resolve: () => Effect.succeed({} as never),
        list: () => Effect.succeed({ services: [] }),
        wait: () => Effect.succeed({} as never),
        logs: () => Effect.succeed({ lines: [], truncated: false }),
        stream,
    }
}

async function* iterate<T>(...values: readonly T[]): AsyncGenerator<T> {
    await Promise.resolve()
    for (const value of values) yield value
}

async function runLogs<A, E>(
    effect: Effect.Effect<A, E, RuntimeLogsServiceServiceDeps>,
    options: {
        readonly gateway?: Partial<RuntimeDomainGatewayShape>
        readonly runtime?: RuntimeServiceShape
    } = {}
): Promise<A> {
    const gateway = options.gateway ?? {}
    const runtime =
        options.runtime ??
        makeRuntime(() => Effect.succeed(iterate<RuntimeLogLine>()))
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                RuntimeDomainGateway,
                gateway as RuntimeDomainGatewayShape
            ),
            Effect.provideService(NodeState, fakeNodeState),
            Effect.provideService(RuntimeService, runtime),
            Effect.provideService(DockerEngine, {} as never)
        )
    )
}

async function failLogs<A, E>(
    effect: Effect.Effect<A, E, RuntimeLogsServiceServiceDeps>,
    options: {
        readonly gateway?: Partial<RuntimeDomainGatewayShape>
        readonly runtime?: RuntimeServiceShape
    } = {}
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(
                RuntimeDomainGateway,
                (options.gateway ?? {}) as RuntimeDomainGatewayShape
            ),
            Effect.provideService(NodeState, fakeNodeState),
            Effect.provideService(
                RuntimeService,
                options.runtime ??
                    makeRuntime(() => Effect.succeed(iterate<RuntimeLogLine>()))
            ),
            Effect.provideService(DockerEngine, {} as never)
        ) as Effect.Effect<E>
    )
}

type RuntimeLogsServiceServiceDeps =
    RuntimeDomainGateway | NodeState | RuntimeService | DockerEngine

const service = new RuntimeLogsService.live()

describe('RuntimeLogsService emit', () => {
    it('normalizes valid emit input and returns the parsed result', async () => {
        const emitLogs = vi.fn((_call, _input) =>
            Effect.succeed({
                accepted: 1,
                duplicates: 0,
                firstId: 'log_1',
                lastId: 'log_1',
                receivedAt: NOW,
            })
        )
        const result = await runLogs(
            service.emit(call, {
                lines: [{ level: 'info', message: 'hello' }],
            }),
            { gateway: { emitLogs } }
        )
        expect(result).toMatchObject({ accepted: 1 })
        expect(emitLogs).toHaveBeenCalledWith(call, {
            lines: [{ level: 'info', stream: 'stdout', message: 'hello' }],
        })
    })

    it('rejects oversize messages, fields, line counts and serialized payloads with 413', async () => {
        const emitLogs = vi.fn()
        await expect(
            failLogs(
                service.emit(call, {
                    lines: [
                        {
                            level: 'info',
                            message: 'a'.repeat(
                                RUNTIME_LOG_MESSAGE_MAX_BYTES + 1
                            ),
                        },
                    ],
                }),
                { gateway: { emitLogs } }
            )
        ).resolves.toBeInstanceOf(RuntimeLogsPayloadTooLargeError)

        await expect(
            failLogs(
                service.emit(call, {
                    lines: [
                        {
                            level: 'info',
                            message: 'ok',
                            fields: {
                                key: 'a'.repeat(
                                    RUNTIME_LOG_FIELDS_MAX_BYTES + 1
                                ),
                            },
                        },
                    ],
                }),
                { gateway: { emitLogs } }
            )
        ).resolves.toBeInstanceOf(RuntimeLogsPayloadTooLargeError)

        await expect(
            failLogs(
                service.emit(call, {
                    lines: Array.from(
                        { length: RUNTIME_LOG_EMIT_MAX_LINES + 1 },
                        () => ({ level: 'info', message: 'hi' })
                    ),
                }),
                { gateway: { emitLogs } }
            )
        ).resolves.toBeInstanceOf(RuntimeLogsPayloadTooLargeError)

        await expect(
            failLogs(
                service.emit(call, {
                    lines: Array.from({ length: 20 }, (_, index) => ({
                        level: 'info' as const,
                        message: `${String(index)}:${'x'.repeat(15_000)}`,
                    })),
                }),
                { gateway: { emitLogs } }
            )
        ).resolves.toBeInstanceOf(RuntimeLogsPayloadTooLargeError)
        expect(emitLogs).not.toHaveBeenCalled()
    })

    it('rejects malformed emit fields with typed 400 errors', async () => {
        for (const input of [
            { lines: [] },
            { lines: [{ level: 'trace', message: 'x' }] },
            { lines: [{ level: 'info', stream: 'pipe', message: 'x' }] },
            { lines: [{ level: 'info', message: '' }] },
            { lines: [{ level: 'info', message: 'x', traceId: 'bad' }] },
            { lines: [{ level: 'info', message: 'x', spanId: 'bad' }] },
            { lines: [{ level: 'info', message: 'x', at: 'nope' }] },
        ]) {
            const error = await failLogs(
                service.emit(
                    call,
                    input as unknown as Parameters<typeof service.emit>[1]
                ),
                { gateway: {} }
            )
            expect(error).toBeInstanceOf(RuntimeLogsInvalidArgumentError)
        }
    })

    it('maps an invalid domain response to unavailable', async () => {
        const error = await failLogs(
            service.emit(call, {
                lines: [{ level: 'info', message: 'hello' }],
            }),
            {
                gateway: {
                    emitLogs: () =>
                        Effect.succeed({ accepted: 'nope' } as never),
                },
            }
        )
        expect(error).toBeInstanceOf(RuntimeDomainUnavailableError)
        expect((error as RuntimeDomainUnavailableError).reason).toBe(
            'invalid_response'
        )
    })
})

describe('RuntimeLogsService history', () => {
    it('validates cursor/fields and returns the parsed page', async () => {
        const lines = [historyLine('l1', NOW, 'hello')]
        const getLogsHistory = vi.fn(() => Effect.succeed(page(lines)))
        const result = await runLogs(
            service.history(call, {
                cursor: encodeRuntimeLogHistoryCursor({
                    at: NOW,
                    id: 'l0',
                }),
                limit: 10,
                level: 'info',
                fields: '{"route":"/checkout"}',
            }),
            { gateway: { getLogsHistory } }
        )
        expect(result.lines).toHaveLength(1)
        expect(getLogsHistory).toHaveBeenCalledWith(
            call,
            expect.objectContaining({
                limit: 10,
                level: 'info',
                fields: '{"route":"/checkout"}',
            })
        )

        await expect(
            failLogs(service.history(call, { cursor: 'bogus' }), {
                gateway: { getLogsHistory },
            })
        ).resolves.toBeInstanceOf(RuntimeLogsInvalidArgumentError)
        await expect(
            failLogs(service.history(call, { fields: 'not-json' }), {
                gateway: { getLogsHistory },
            })
        ).resolves.toBeInstanceOf(RuntimeLogsInvalidArgumentError)
        await expect(
            failLogs(service.history(call, {}), {
                gateway: {
                    getLogsHistory: () =>
                        Effect.succeed({ lines: [] } as never),
                },
            })
        ).resolves.toBeInstanceOf(RuntimeDomainUnavailableError)
    })
})

describe('RuntimeLogsService historyStream', () => {
    it('replays pages with cursors and hands off to deduplicated live lines', async () => {
        const first = historyLine('l1', '2026-01-01T00:00:01.000Z', 'one')
        const second = historyLine('l2', '2026-01-01T00:00:02.000Z', 'two')
        const third = historyLine('l3', '2026-01-01T00:00:03.000Z', 'three')
        const getLogsHistory = vi
            .fn()
            .mockReturnValueOnce(Effect.succeed(page([first, second], true)))
            .mockReturnValueOnce(Effect.succeed(page([third], false)))
        const liveQueries: RuntimeLogStreamQuery[] = []
        const runtime = makeRuntime((_deploymentId, query) => {
            liveQueries.push(query)
            return Effect.succeed(
                iterate(
                    liveLine(
                        'old',
                        '2026-01-01T00:00:02.500Z',
                        'older than handoff'
                    ),
                    liveLine('l3', '2026-01-01T00:00:03.000Z', 'three'),
                    liveLine('live-1', '2026-01-01T00:00:04.000Z', 'live line')
                )
            )
        })

        const iterable = await runLogs(
            service.historyStream(call, { tail: 3 }),
            { gateway: { getLogsHistory }, runtime }
        )
        const lines: RuntimeLogHistoryLine[] = []
        for await (const line of iterable) lines.push(line)

        expect(getLogsHistory).toHaveBeenCalledTimes(2)
        expect(getLogsHistory.mock.calls[0]?.[1]).toMatchObject({
            limit: 3,
        })
        expect(getLogsHistory.mock.calls[1]?.[1]).toMatchObject({
            limit: 1,
            cursor: encodeRuntimeLogHistoryCursor({
                at: second.at,
                id: second.id,
            }),
        })
        expect(lines.map((line) => line.id)).toEqual([
            'l1',
            'l2',
            'l3',
            'live-1',
        ])
        expect(liveQueries).toEqual([{ tail: 0, follow: true }])
        const live = lines[3]
        expect(live).toMatchObject({
            id: 'live-1',
            message: 'live line',
            source: 'live',
            fields: {},
            traceparent: null,
            serviceId: workload.serviceId,
            deploymentId: workload.deploymentId,
            environment: workload.environment,
        })
    })

    it('skips live when a non-empty fields filter is present', async () => {
        const getLogsHistory = vi.fn(() =>
            Effect.succeed(page([historyLine('l1', NOW, 'one')]))
        )
        const stream = vi.fn(() =>
            Effect.succeed(iterate(liveLine('live', NOW, 'live')))
        )
        const iterable = await runLogs(
            service.historyStream(call, {
                tail: 5,
                fields: '{"route":"/checkout"}',
            }),
            { gateway: { getLogsHistory }, runtime: makeRuntime(stream) }
        )
        const lines: RuntimeLogHistoryLine[] = []
        for await (const line of iterable) lines.push(line)
        expect(lines.map((line) => line.id)).toEqual(['l1'])
        expect(stream).not.toHaveBeenCalled()
    })

    it('filters live lines by text/level/stream case-insensitively', async () => {
        const runtime = makeRuntime((_deploymentId, _query) =>
            Effect.succeed(
                iterate(
                    liveLine('a', NOW, 'Checkout FAILED', { level: 'error' }),
                    liveLine('b', NOW, 'checkout ok', { level: 'info' }),
                    liveLine('c', NOW, 'checkout ok', {
                        stream: 'stderr',
                    })
                )
            )
        )
        const iterable = await runLogs(
            service.historyStream(call, {
                tail: 0,
                text: 'failed',
                level: 'error',
            }),
            { gateway: {}, runtime }
        )
        const lines: RuntimeLogHistoryLine[] = []
        for await (const line of iterable) lines.push(line)
        expect(lines.map((line) => line.id)).toEqual(['a'])
    })

    it('skips history replay when tail is 0', async () => {
        const getLogsHistory = vi.fn()
        const runtime = makeRuntime(() =>
            Effect.succeed(iterate(liveLine('live', NOW, 'fresh')))
        )
        const iterable = await runLogs(
            service.historyStream(call, { tail: 0 }),
            { gateway: { getLogsHistory }, runtime }
        )
        const lines: RuntimeLogHistoryLine[] = []
        for await (const line of iterable) lines.push(line)
        expect(lines.map((line) => line.message)).toEqual(['fresh'])
        expect(getLogsHistory).not.toHaveBeenCalled()
    })

    it('rejects malformed cursors and propagates domain cursor expiry', async () => {
        await expect(
            failLogs(service.historyStream(call, { after: 'bogus' }), {
                gateway: {},
            })
        ).resolves.toBeInstanceOf(RuntimeLogsInvalidArgumentError)

        const getLogsHistory = vi.fn(() =>
            Effect.fail(new RuntimeDomainCursorExpiredError('runtime'))
        )
        const error = await failLogs(
            service.historyStream(call, {
                after: encodeRuntimeLogHistoryCursor({
                    at: NOW,
                    id: 'l1',
                }),
                tail: 5,
            }),
            { gateway: { getLogsHistory } }
        )
        expect(error).toBeInstanceOf(RuntimeDomainCursorExpiredError)
    })

    it('ends cleanly when Docker is unavailable but propagates other stream errors', async () => {
        const getLogsHistory = vi.fn(() =>
            Effect.succeed(page([historyLine('l1', NOW, 'one')]))
        )
        const runtime404 = makeRuntime(() =>
            Effect.fail(
                new DockerEngineError({ status: 404, message: 'no engine' })
            )
        )
        const iterable = await runLogs(
            service.historyStream(call, { tail: 5 }),
            { gateway: { getLogsHistory }, runtime: runtime404 }
        )
        const lines: RuntimeLogHistoryLine[] = []
        for await (const line of iterable) lines.push(line)
        expect(lines.map((line) => line.id)).toEqual(['l1'])

        const runtime500 = makeRuntime(() =>
            Effect.fail(new DockerEngineError({ status: 500, message: 'boom' }))
        )
        await expect(
            failLogs(service.historyStream(call, { tail: 5 }), {
                gateway: { getLogsHistory },
                runtime: runtime500,
            })
        ).resolves.toBeInstanceOf(DockerEngineError)
    })

    it('cancels the live iterator when the consumer stops and pulls lazily', async () => {
        let returned = false
        let pulls = 0
        const live: AsyncIterable<RuntimeLogLine> = {
            [Symbol.asyncIterator]: () => ({
                next: async () => {
                    pulls += 1
                    await Promise.resolve()
                    return {
                        done: false as const,
                        value: liveLine(
                            `live-${String(pulls)}`,
                            `2026-01-01T00:00:0${String(pulls)}.000Z`,
                            'live'
                        ),
                    }
                },
                return: () => {
                    returned = true
                    return Promise.resolve({
                        done: true as const,
                        value: undefined,
                    })
                },
            }),
        }
        const runtime = makeRuntime(() => Effect.succeed(live))
        const iterable = await runLogs(
            service.historyStream(call, { tail: 0 }),
            { gateway: {}, runtime }
        )
        const iterator = iterable[Symbol.asyncIterator]()
        const first = await iterator.next()
        expect(first.done).toBe(false)
        expect(pulls).toBe(1)
        await iterator.return?.()
        expect(returned).toBe(true)
    })

    it('maps live lines with toHistoryLineFromLive', () => {
        expect(
            toHistoryLineFromLive({
                line: liveLine('id-1', NOW, 'hello', {
                    level: 'warn',
                    stream: 'stderr',
                }),
                workload,
                receivedAt: '2026-01-02T00:00:00.000Z',
            })
        ).toMatchObject({
            id: 'id-1',
            at: NOW,
            receivedAt: '2026-01-02T00:00:00.000Z',
            level: 'warn',
            stream: 'stderr',
            message: 'hello',
            fields: {},
            source: 'live',
            serviceId: 'api',
            deploymentId: 'dep-1',
            environment: 'production',
        })
    })
})
