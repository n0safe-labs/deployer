import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import type {
    RuntimeLogTailEndEvent,
    RuntimeLogTailErrorEvent,
    RuntimeLogTailEvent,
    RuntimeLogTailLine,
} from '@deployer/runtime-app-contracts'

import {
    DockerEngine,
    DockerEngineError,
    type ContainerLogOptions,
    type ContainerLogSummary,
    type DockerEngineShape,
} from '../../../network/doors/docker-engine/docker-engine'

import {
    encodeRuntimeLogTailCursor,
    type RuntimeLogTailRawFrame,
} from './runtime-log-tail.rules'
import {
    RuntimeLogTailError,
    RuntimeLogTailRing,
    RuntimeLogTailService,
    type RuntimeLogTailServiceOptions,
} from './runtime-log-tail.service'
import {
    RuntimeLogTailSourceError,
    type RuntimeLogTailSource,
    type RuntimeLogTailSourceRequest,
} from './runtime-log-tail.source'

import type { RuntimeDomainCall } from './runtime-domain-gateway.service'
import type { LogFrame } from '../../../network/doors/log-frames/log-frames'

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

const call: RuntimeDomainCall = {
    workload: PRINCIPAL,
    requestId: 'req-1',
    traceparent: null,
}

const raw = (
    line: string,
    overrides: Partial<RuntimeLogTailRawFrame> = {}
): RuntimeLogTailRawFrame => ({
    containerId: 'c1',
    containerName: 'api-1',
    source: 'docker',
    stream: 'stdout',
    line,
    ...overrides,
})

function listSource(
    frames: readonly RuntimeLogTailRawFrame[],
    options: { readonly failOpen?: RuntimeLogTailSourceError } = {}
): {
    readonly source: RuntimeLogTailSource
    readonly requests: RuntimeLogTailSourceRequest[]
    readonly state: { returned: boolean }
} {
    const requests: RuntimeLogTailSourceRequest[] = []
    const state = { returned: false }
    const source: RuntimeLogTailSource = {
        name: 'docker',
        open: (request) => {
            requests.push(request)
            if (options.failOpen !== undefined) {
                return Effect.fail(options.failOpen)
            }
            let index = 0
            const actual: AsyncIterator<RuntimeLogTailRawFrame> = {
                next: async () => {
                    await Promise.resolve()
                    if (index >= frames.length) {
                        return { done: true as const, value: undefined }
                    }
                    const value = frames[index]
                    index += 1
                    return { done: false as const, value: value! }
                },
                return: () => {
                    state.returned = true
                    return Promise.resolve({
                        done: true as const,
                        value: undefined,
                    })
                },
            }
            return Effect.succeed({
                [Symbol.asyncIterator]: () => actual,
            })
        },
    }
    return { source, requests, state }
}

function pendingSource(): {
    readonly source: RuntimeLogTailSource
    readonly state: { returned: boolean; nextCalled: boolean }
} {
    const state = { returned: false, nextCalled: false }
    const source: RuntimeLogTailSource = {
        name: 'docker',
        open: () =>
            Effect.succeed({
                [Symbol.asyncIterator]: () => ({
                    next: () => {
                        state.nextCalled = true
                        return new Promise<
                            IteratorResult<RuntimeLogTailRawFrame>
                        >(() => undefined)
                    },
                    return: () => {
                        state.returned = true
                        return Promise.resolve({
                            done: true as const,
                            value: undefined,
                        })
                    },
                }),
            }),
    }
    return { source, state }
}

function serviceWith(
    options: RuntimeLogTailServiceOptions
): RuntimeLogTailServiceImpl {
    return new RuntimeLogTailService.live(options)
}

type RuntimeLogTailServiceImpl = InstanceType<typeof RuntimeLogTailService.live>

async function collect(
    iterable: AsyncIterable<RuntimeLogTailEvent>
): Promise<RuntimeLogTailEvent[]> {
    const events: RuntimeLogTailEvent[] = []
    for await (const event of iterable) events.push(event)
    return events
}

async function tail(
    service: RuntimeLogTailServiceImpl,
    query: Parameters<RuntimeLogTailService['Service']['tail']>[1],
    callInput: RuntimeDomainCall = call
): Promise<RuntimeLogTailEvent[]> {
    const iterable = await Effect.runPromise(service.tail(callInput, query))
    return collect(iterable)
}

async function tailFailure(
    service: RuntimeLogTailServiceImpl,
    query: Parameters<RuntimeLogTailService['Service']['tail']>[1]
): Promise<RuntimeLogTailError> {
    const exit = await Effect.runPromise(Effect.flip(service.tail(call, query)))
    return exit
}

const linesOf = (events: readonly RuntimeLogTailEvent[]) =>
    events.filter(
        (event): event is { type: 'line'; line: RuntimeLogTailLine } =>
            event.type === 'line'
    )
const endOf = (events: readonly RuntimeLogTailEvent[]) =>
    events.find(
        (event): event is RuntimeLogTailEndEvent => event.type === 'end'
    )
const errorOf = (events: readonly RuntimeLogTailEvent[]) =>
    events.find(
        (event): event is RuntimeLogTailErrorEvent => event.type === 'error'
    )

describe('RuntimeLogTailService modes, filters and redaction', () => {
    it('streams structured lines with context deployment and ends completed for follow=false', async () => {
        const fake = listSource([
            raw(
                '2026-01-01T00:00:00.000Z {"message":"hello","user":{"id":"u1"},"password":"secret"}'
            ),
            raw('plain warning', { stream: 'stderr' }),
        ])
        const service = serviceWith({ source: fake.source })
        const events = await tail(service, {
            mode: 'structured',
            follow: false,
        })
        expect(fake.requests[0]).toMatchObject({
            deploymentId: 'dep-1',
            tail: 200,
            follow: false,
        })
        const lines = linesOf(events)
        expect(lines).toHaveLength(2)
        expect(lines[0]?.line).toMatchObject({
            containerId: 'c1',
            containerName: 'api-1',
            source: 'docker',
            stream: 'stdout',
            level: 'info',
            format: 'structured',
            message: 'hello',
        })
        expect(lines[0]?.line.fields).toEqual({
            message: 'hello',
            user: { id: 'u1' },
            password: '[REDACTED]',
        })
        expect(lines[0]?.line.cursor.startsWith('tail_')).toBe(true)
        expect(endOf(events)).toMatchObject({
            type: 'end',
            reason: 'completed',
            cursor: lines[1]?.line.cursor,
        })
    })

    it('supports text mode and never leaks secret values into text output', async () => {
        const fake = listSource([raw('password=supersecret user=ada')])
        const service = serviceWith({ source: fake.source })
        const events = await tail(service, { mode: 'text', follow: false })
        const [line] = linesOf(events)
        expect(line?.line.format).toBe('text')
        expect(line?.line.text).toBe('password=[REDACTED] user=ada')
        expect(JSON.stringify(events)).not.toContain('supersecret')
    })

    it('supports json mode and fields projection selectors', async () => {
        const frame = raw(
            '2026-01-01T00:00:00.000Z {"message":"hi","user":{"id":"u1","name":"Ada"},"request":{"method":"GET"},"token":"abc"}'
        )
        const jsonEvents = await tail(
            serviceWith({ source: listSource([frame]).source }),
            { mode: 'json', follow: false }
        )
        const jsonLine = linesOf(jsonEvents)[0]?.line
        expect(jsonLine?.format).toBe('json')
        expect(JSON.parse(jsonLine?.text ?? '')).toEqual({
            message: 'hi',
            user: { id: 'u1', name: 'Ada' },
            request: { method: 'GET' },
            token: '[REDACTED]',
        })
        const fieldsEvents = await tail(
            serviceWith({ source: listSource([frame]).source }),
            {
                mode: 'fields',
                fields: 'user.id, request.method, missing.path',
                follow: false,
            }
        )
        const fieldsLine = linesOf(fieldsEvents)[0]?.line
        expect(fieldsLine?.text).toBeUndefined()
        expect(fieldsLine?.fields).toEqual({
            user: { id: 'u1' },
            request: { method: 'GET' },
        })
    })

    it('keeps malformed JSON as raw message with empty fields', async () => {
        const events = await tail(
            serviceWith({
                source: listSource([raw('{"message":"broken"')]).source,
            }),
            { mode: 'structured', follow: false }
        )
        expect(linesOf(events)[0]?.line).toMatchObject({
            message: '{"message":"broken"',
            fields: {},
            level: 'info',
        })
    })

    it('filters by level including debug, stream, and text after redaction', async () => {
        const frames = [
            raw('2026-01-01T00:00:00.000Z debug slow query'),
            raw('2026-01-01T00:00:01.000Z info ready'),
            raw('2026-01-01T00:00:02.000Z warn disk low', {
                stream: 'stderr',
            }),
            raw('2026-01-01T00:00:03.000Z password=supersecret'),
        ]
        const debug = await tail(
            serviceWith({ source: listSource(frames).source }),
            { level: 'debug', follow: false }
        )
        expect(linesOf(debug).map((event) => event.line.message)).toEqual([
            'debug slow query',
        ])
        const stderr = await tail(
            serviceWith({ source: listSource(frames).source }),
            { stream: 'stderr', follow: false }
        )
        expect(linesOf(stderr).map((event) => event.line.message)).toEqual([
            'warn disk low',
        ])
        const secretSearch = await tail(
            serviceWith({ source: listSource(frames).source }),
            { text: 'supersecret', follow: false }
        )
        expect(linesOf(secretSearch)).toHaveLength(0)
        const safeSearch = await tail(
            serviceWith({ source: listSource(frames).source }),
            { text: 'REDACTED', follow: false }
        )
        expect(linesOf(safeSearch)).toHaveLength(1)
    })

    it('honours since inclusive and until inclusive with until_reached end', async () => {
        const frames = [
            raw('2026-01-01T00:00:00.000Z zero'),
            raw('2026-01-01T00:00:01.000Z one'),
            raw('2026-01-01T00:00:02.000Z two'),
            raw('2026-01-01T00:00:03.000Z three'),
        ]
        const events = await tail(
            serviceWith({ source: listSource(frames).source }),
            {
                since: '2026-01-01T00:00:01.000Z',
                until: '2026-01-01T00:00:02.000Z',
                follow: false,
            }
        )
        expect(linesOf(events).map((event) => event.line.message)).toEqual([
            'one',
            'two',
        ])
        expect(endOf(events)?.reason).toBe('until_reached')
    })

    it('ends a follow stream source_closed when a finite source ends', async () => {
        const events = await tail(
            serviceWith({
                source: listSource([raw('2026-01-01T00:00:00.000Z hi')]).source,
            }),
            { follow: true }
        )
        expect(linesOf(events)).toHaveLength(1)
        expect(endOf(events)?.reason).toBe('source_closed')
    })
})

describe('RuntimeLogTailService cursors and isolation', () => {
    it('resumes strictly after cursor and rejects malformed and foreign cursors before opening source', async () => {
        const frames = [
            raw('2026-01-01T00:00:00.000Z first'),
            raw('2026-01-01T00:00:01.000Z second'),
        ]
        const first = await tail(
            serviceWith({ source: listSource(frames).source }),
            { follow: false }
        )
        const cursor = linesOf(first)[0]!.line.cursor
        const resumedFake = listSource(frames)
        const resumed = await tail(
            serviceWith({ source: resumedFake.source }),
            { after: cursor, follow: false }
        )
        expect(linesOf(resumed).map((event) => event.line.message)).toEqual([
            'second',
        ])
        expect(resumedFake.requests[0]?.since?.toISOString()).toBe(
            '2026-01-01T00:00:00.000Z'
        )
        expect(endOf(resumed)?.cursor).toBe(linesOf(resumed)[0]?.line.cursor)

        const invalidFake = listSource(frames)
        const invalid = await tailFailure(
            serviceWith({ source: invalidFake.source }),
            { after: 'not-a-cursor', follow: false }
        )
        expect(invalid).toMatchObject({
            kind: 'cursor_invalid',
            reason: 'invalid_cursor',
        })
        expect(invalidFake.requests).toHaveLength(0)

        const foreignCursor = encodeRuntimeLogTailCursor({
            at: '2026-01-01T00:00:00.000Z',
            containerId: 'c1',
            sequence: 0,
            deploymentId: 'dep-other',
        })
        const foreignFake = listSource(frames)
        const foreign = await tailFailure(
            serviceWith({ source: foreignFake.source }),
            { after: foreignCursor, follow: false }
        )
        expect(foreign).toMatchObject({
            kind: 'cursor_invalid',
            reason: 'invalid_cursor',
            details: { cause: 'deployment_mismatch' },
        })
        expect(foreignFake.requests).toHaveLength(0)
    })
})

describe('RuntimeLogTailService backpressure, cancellation and errors', () => {
    it('bounds the ring and emits backpressure error then end on overflow', async () => {
        const ring = new RuntimeLogTailRing<number>(2)
        expect(ring.push(1)).toEqual({ dropped: undefined, overflowed: false })
        expect(ring.push(2)).toEqual({ dropped: undefined, overflowed: false })
        expect(ring.push(3)).toEqual({ dropped: 1, overflowed: true })
        expect(ring.dropped).toBe(1)
        expect(ring.length).toBe(2)

        const frames = Array.from({ length: 20 }, (_, index) =>
            raw(
                `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z line${String(index)}`
            )
        )
        const events: RuntimeLogTailEvent[] = []
        const iterable = await Effect.runPromise(
            serviceWith({
                source: listSource(frames).source,
                audit: { record: () => Effect.void },
            }).tail(call, { follow: false, maxBuffer: 2 })
        )
        const iterator = iterable[Symbol.asyncIterator]()
        const first = await iterator.next()
        if (first.done !== true) events.push(first.value)
        await new Promise<void>((resolve) => setImmediate(resolve))
        for (;;) {
            const step = await iterator.next()
            if (step.done === true) break
            events.push(step.value)
        }
        expect(errorOf(events)).toMatchObject({
            code: 'backpressure',
            retryable: true,
            reason: 'buffer_overflow',
            details: { capacity: 2 },
        })
        expect(endOf(events)?.reason).toBe('backpressure')
        // One line was already delivered before overflow; the ring retains
        // at most its capacity of 2 later lines.
        expect(linesOf(events).length).toBeLessThanOrEqual(3)
        expect(JSON.stringify(events)).toContain('"dropped":')
    })

    it('cancels cleanly: return closes the source iterator and resolves pending next', async () => {
        const fake = pendingSource()
        const iterable = await Effect.runPromise(
            serviceWith({ source: fake.source }).tail(call, { follow: true })
        )
        const iterator = iterable[Symbol.asyncIterator]()
        const pending = iterator.next()
        await Promise.resolve()
        await Promise.resolve()
        expect(fake.state.nextCalled).toBe(true)
        await iterator.return?.()
        expect(fake.state.returned).toBe(true)
        await expect(pending).resolves.toEqual({
            done: true,
            value: undefined,
        })
    })

    it('emits a typed mid-stream source error event, end event and audit row', async () => {
        const audits: {
            action: string
            decision: string
            errorCode: string | null
            procedure: string
            scope: string | null
        }[] = []
        const source: RuntimeLogTailSource = {
            name: 'docker',
            open: () =>
                Effect.succeed({
                    [Symbol.asyncIterator]: () => {
                        let emitted = false
                        return {
                            next: async () => {
                                await Promise.resolve()
                                if (!emitted) {
                                    emitted = true
                                    return {
                                        done: false as const,
                                        value: raw(
                                            '2026-01-01T00:00:00.000Z before failure'
                                        ),
                                    }
                                }
                                throw new RuntimeLogTailSourceError({
                                    code: 'log_stream_failed',
                                    message: 'engine disconnected',
                                    reason: 'engine_disconnected',
                                    retryable: true,
                                    details: { dependency: 'docker-engine' },
                                })
                            },
                        }
                    },
                }),
        }
        const events = await tail(
            serviceWith({
                source,
                audit: {
                    record: (entry) => {
                        audits.push(entry)
                        return Effect.void
                    },
                },
            }),
            { follow: true }
        )
        expect(linesOf(events)).toHaveLength(1)
        expect(errorOf(events)).toMatchObject({
            code: 'log_stream_failed',
            message: 'engine disconnected',
            reason: 'engine_disconnected',
            retryable: true,
            details: { dependency: 'docker-engine' },
        })
        expect(endOf(events)).toMatchObject({
            reason: 'source_closed',
            cursor: linesOf(events)[0]?.line.cursor,
        })
        expect(audits).toHaveLength(1)
        expect(audits[0]).toMatchObject({
            action: 'logs.tail',
            decision: 'error',
            errorCode: 'log_stream_failed',
            procedure: '/v1/logs/tail',
            scope: 'logs.read',
        })
    })

    it('maps missing source configuration to typed refusal with dependency and manual path', async () => {
        const audits: { decision: string; status: number | null }[] = []
        for (const [env, dependency] of [
            [{ RUNTIME_LOG_TAIL_SOURCE: 'kubernetes' }, 'kubernetes-api'],
            [{ RUNTIME_LOG_TAIL_SOURCE: 'nomad' }, 'nomad-api'],
            [
                { RUNTIME_LOG_TAIL_SOURCE: 'local-file' },
                'RUNTIME_LOG_TAIL_LOCAL_FILE',
            ],
            [{ RUNTIME_LOG_TAIL_SOURCE: 'unknown' }, 'RUNTIME_LOG_TAIL_SOURCE'],
        ] as const) {
            const service = serviceWith({
                env,
                audit: {
                    record: (entry) => {
                        audits.push(entry)
                        return Effect.void
                    },
                },
            })
            const error = await tailFailure(service, { follow: false })
            expect(error).toBeInstanceOf(RuntimeLogTailError)
            expect(error).toMatchObject({
                kind: 'source_unavailable',
                reason: 'log_source_unavailable',
                retryable: false,
                details: {
                    dependency,
                    retryable: false,
                },
            })
            expect(error.details?.manualPath).toEqual(expect.any(String))
        }
        expect(audits.length).toBeGreaterThanOrEqual(4)
        for (const entry of audits) {
            expect(entry).toMatchObject({
                status: 503,
                decision: 'error',
            })
        }
    })

    it('reads a real bounded local-file tail when configured', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'runtime-log-tail-'))
        const file = join(dir, 'app.log')
        try {
            await writeFile(
                file,
                [
                    'first line',
                    'second line password=secret',
                    'third debug line',
                ].join('\n') + '\n'
            )
            const events = await tail(
                serviceWith({
                    env: {
                        RUNTIME_LOG_TAIL_SOURCE: 'local-file',
                        RUNTIME_LOG_TAIL_LOCAL_FILE: file,
                    },
                }),
                { tail: 2, follow: false, mode: 'text' }
            )
            const lines = linesOf(events)
            expect(lines).toHaveLength(2)
            expect(lines.map((event) => event.line.source)).toEqual([
                'local-file',
                'local-file',
            ])
            expect(lines[0]?.line.text).toBe('second line password=[REDACTED]')
            expect(lines[1]?.line.text).toBe('third debug line')
            expect(lines[1]?.line.level).toBe('debug')
            expect(endOf(events)?.reason).toBe('completed')
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    })
    it('follows appended local-file lines and cleans up on return', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'runtime-log-tail-follow-'))
        const file = join(dir, 'app.log')
        try {
            await writeFile(file, 'line one\n')
            const iterable = await Effect.runPromise(
                serviceWith({
                    env: {
                        RUNTIME_LOG_TAIL_SOURCE: 'local-file',
                        RUNTIME_LOG_TAIL_LOCAL_FILE: file,
                    },
                }).tail(call, { tail: 1, follow: true, mode: 'text' })
            )
            const iterator = iterable[Symbol.asyncIterator]()
            const first = await iterator.next()
            expect(first.done).toBe(false)
            if (first.done !== true) {
                expect(first.value.type).toBe('line')
                if (first.value.type === 'line') {
                    expect(first.value.line.text).toBe('line one')
                }
            }
            await appendFile(file, 'line two\n')
            const second = await iterator.next()
            expect(second.done).toBe(false)
            if (second.done !== true && second.value.type === 'line') {
                expect(second.value.line.text).toBe('line two')
            }
            const started = Date.now()
            await iterator.return?.()
            expect(Date.now() - started).toBeLessThan(1000)
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    })
})

describe('RuntimeLogTailService Docker source', () => {
    const container = (
        overrides: Partial<ContainerLogSummary> = {}
    ): ContainerLogSummary => ({
        id: 'c1',
        names: ['svc-api.1'],
        labels: { 'deployer.deployment_id': 'dep-1' },
        running: true,
        ...overrides,
    })

    const engineOver = (options: {
        readonly containers?: readonly ContainerLogSummary[]
        readonly frames?: readonly LogFrame[]
        readonly frameStream?: AsyncIterable<LogFrame>
        readonly logCalls?: { id: string; options: ContainerLogOptions }[]
        readonly listError?: DockerEngineError
    }): DockerEngineShape => ({
        inspectContainer: () => Effect.succeed(null),
        listContainers: () =>
            options.listError !== undefined
                ? Effect.fail(options.listError)
                : Effect.succeed([...(options.containers ?? [])]),
        containerLogs: (id, logOptions) => {
            options.logCalls?.push({ id, options: logOptions ?? {} })
            if (options.frameStream !== undefined) {
                return Effect.succeed(options.frameStream)
            }
            const frames = options.frames ?? []
            return Effect.succeed({
                async *[Symbol.asyncIterator]() {
                    await Promise.resolve()
                    for (const frame of frames) yield frame
                },
            })
        },
        execInContainer: () =>
            Effect.succeed({ exitCode: 0, output: '', timedOut: false }),
        swarmNodeId: () => Effect.succeed(null),
        listNetworks: () => Effect.succeed([]),
        listServices: () => Effect.succeed([]),
        listTasks: () => Effect.succeed([]),
        createContainer: () => Effect.succeed(''),
        startContainer: () => Effect.void,
        removeContainer: () => Effect.void,
        imageExists: () => Effect.succeed(false),
        pullImage: () => Effect.void,
        networkExists: () => Effect.succeed(false),
        findPortHolder: () => Effect.succeed(null),
    })

    it('queries only the context deployment containers with Docker tail options', async () => {
        const logCalls: { id: string; options: ContainerLogOptions }[] = []
        const engine = engineOver({
            containers: [
                container(),
                container({
                    id: 'other',
                    labels: { 'deployer.deployment_id': 'dep-other' },
                }),
            ],
            frames: [
                {
                    stream: 'stdout',
                    line: '2026-01-01T00:00:00.000Z docker line',
                },
            ],
            logCalls,
        })
        const service = serviceWith({ env: {} })
        const iterable = await Effect.runPromise(
            service
                .tail(call, {
                    follow: false,
                    tail: 10,
                    since: new Date('2026-01-01T00:00:00Z'),
                })
                .pipe(Effect.provideService(DockerEngine, engine))
        )
        const events = await collect(iterable)
        expect(logCalls).toHaveLength(1)
        expect(logCalls[0]).toEqual({
            id: 'c1',
            options: {
                tail: 10,
                follow: false,
                timestamps: true,
                since: '1767225600',
            },
        })
        expect(linesOf(events)[0]?.line).toMatchObject({
            containerId: 'c1',
            source: 'docker',
            message: 'docker line',
        })
        expect(endOf(events)?.reason).toBe('completed')
    })

    it('returns empty completed for a deployment with no containers and follow=false', async () => {
        const logCalls: { id: string; options: ContainerLogOptions }[] = []
        const engine = engineOver({
            containers: [
                container({
                    labels: { 'deployer.deployment_id': 'dep-other' },
                }),
            ],
            logCalls,
        })
        const events = await collect(
            await Effect.runPromise(
                serviceWith({ env: {} })
                    .tail(call, { follow: false })
                    .pipe(Effect.provideService(DockerEngine, engine))
            )
        )
        expect(logCalls).toHaveLength(0)
        expect(events).toEqual([
            expect.objectContaining({
                type: 'end',
                reason: 'completed',
                cursor: null,
            }),
        ])
    })

    it('maps Docker engine failure to typed source refusal naming dependency and manual path', async () => {
        const engine = engineOver({
            listError: new DockerEngineError({
                status: 0,
                message: 'docker socket missing',
            }),
        })
        const error = await Effect.runPromise(
            Effect.flip(
                serviceWith({ env: {} })
                    .tail(call, { follow: false })
                    .pipe(Effect.provideService(DockerEngine, engine))
            )
        )
        expect(error).toMatchObject({
            kind: 'source_unavailable',
            reason: 'log_source_unavailable',
            details: {
                dependency: 'docker-engine',
                retryable: false,
                engineStatus: 0,
            },
        })
        expect(error.details?.manualPath).toContain('Docker')
    })

    it('refuses Docker source when no engine is in context', async () => {
        const error = await tailFailure(serviceWith({ env: {} }), {
            follow: false,
        })
        expect(error).toMatchObject({
            kind: 'source_unavailable',
            reason: 'log_source_unavailable',
            details: {
                dependency: 'docker-engine',
                retryable: false,
            },
        })
        expect(error.details?.manualPath).toContain('Docker')
    })

    it('propagates cancellation to Docker container log iterators', async () => {
        const state = { returned: false, nextCalled: false }
        const frameStream: AsyncIterable<LogFrame> = {
            [Symbol.asyncIterator]: () => ({
                next: () => {
                    state.nextCalled = true
                    return new Promise<IteratorResult<LogFrame>>(
                        () => undefined
                    )
                },
                return: () => {
                    state.returned = true
                    return Promise.resolve({
                        done: true as const,
                        value: undefined,
                    })
                },
            }),
        }
        const engine = engineOver({ containers: [container()], frameStream })
        const iterable = await Effect.runPromise(
            serviceWith({ env: {} })
                .tail(call, { follow: true })
                .pipe(Effect.provideService(DockerEngine, engine))
        )
        const iterator = iterable[Symbol.asyncIterator]()
        const pending = iterator.next()
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(state.nextCalled).toBe(true)
        await iterator.return?.()
        expect(state.returned).toBe(true)
        await expect(pending).resolves.toEqual({
            done: true,
            value: undefined,
        })
    })

    it('provides service tag as Effect context', () => {
        const source = listSource([])
        const service = new RuntimeLogTailService.live({
            source: source.source,
        })
        expect(service).toBeInstanceOf(RuntimeLogTailService.live)
    })
})
