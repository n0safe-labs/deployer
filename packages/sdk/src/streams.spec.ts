import { describe, expect, it } from 'vitest'

import { DeployerClient } from './client/client'
import {
    DeployerAbortError,
    DeployerHttpError,
    DeployerStreamError,
} from './transport/errors'
import { parseSse } from './transport/sse'

import type { ReleaseLogLine, ServiceLogLine } from './types/types'

const RELEASE_ID = '7f1f0a3e-5c8d-4f3a-9b2e-6d4c8a1e0b72'
const SERVICE_ID = '89a0b1c2-d3e4-4f50-8123-456789abcdef'

const line = (
    id: string,
    overrides: Record<string, unknown> = {}
): ReleaseLogLine => ({
    id,
    at: '2026-01-01T00:00:00.000Z',
    level: 'info',
    phase: null,
    step: null,
    text: `line ${id}`,
    ...overrides,
})

const frame = (id: string, value: ReleaseLogLine): string =>
    `event: message\nid: ${id}\ndata: ${JSON.stringify(value)}\n\n`

function sseResponse(chunks: readonly string[]): Response {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks)
                controller.enqueue(encoder.encode(chunk))
            controller.close()
        },
    })
    return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
    })
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
    const values: T[] = []
    for await (const value of iterable) values.push(value)
    return values
}

describe('resumable SSE streams', () => {
    it('parses release log frames, sends Last-Event-ID and survives chunk splits', async () => {
        const calls: { url: string; init: RequestInit }[] = []
        const seenIds: string[] = []
        const first = line('log-1')
        const second = line('log-2', { level: 'error', text: 'boom' })
        const payload = [
            ': keep-alive\n\n',
            frame('log-1', first),
            frame('log-2', second),
            'event: close\ndata: \n\n',
        ].join('')

        const client = new DeployerClient({
            baseUrl: 'https://api.example.test/',
            token: 'session-token',
            fetch: async (url, init) => {
                calls.push({ url, init })
                // Deliberately split an event in the middle of its data line.
                const cut = payload.indexOf('boom')
                return sseResponse([payload.slice(0, cut), payload.slice(cut)])
            },
        })

        const values = await collect(
            client.streams.releaseLogs(RELEASE_ID, {
                level: 'info',
                phase: 'build',
                lastEventId: 'log-0',
                onEventId: (id) => seenIds.push(id),
            })
        )

        expect(values).toEqual([first, second])
        expect(seenIds).toEqual(['log-1', 'log-2'])
        expect(calls[0]?.url).toBe(
            `https://api.example.test/releases/${RELEASE_ID}/logs/stream?level=info&phase=build`
        )

        const headers = new Headers(calls[0]?.init.headers)
        expect(headers.get('accept')).toBe('text/event-stream')
        expect(headers.get('last-event-id')).toBe('log-0')
        expect(headers.get('authorization')).toBe('Bearer session-token')
    })

    it('resumes from the id the caller stored', async () => {
        const calls: { url: string; init: RequestInit }[] = []
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: async (url, init) => {
                calls.push({ url, init })
                return sseResponse([frame('log-9', line('log-9'))])
            },
        })

        await collect(
            client.streams.releaseLogs(RELEASE_ID, {
                lastEventId: 'log-8',
                afterId: 'log-8',
            })
        )

        expect(new Headers(calls[0]?.init.headers).get('last-event-id')).toBe(
            'log-8'
        )
        expect(calls[0]?.url).toContain('afterId=log-8')
    })

    it('passes container selection as repeated query parameters', async () => {
        const calls: { url: string; init: RequestInit }[] = []
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: async (url, init) => {
                calls.push({ url, init })
                const value = {
                    id: 'api:1',
                    containerId: 'api',
                    containerName: 'api-1',
                    at: '2026-01-01T00:00:00.000Z',
                    stream: 'stdout',
                    level: 'info',
                    text: 'hello',
                    nodeId: null,
                    nodeName: null,
                } satisfies ServiceLogLine
                return sseResponse([
                    `event: message\ndata: ${JSON.stringify(value)}\n\n`,
                ])
            },
        })

        const values = await collect(
            client.streams.serviceLogs(SERVICE_ID, {
                containers: ['api', 'worker'],
            })
        )

        expect(values).toHaveLength(1)
        expect(calls[0]?.url).toBe(
            `https://api.example.test/services/${SERVICE_ID}/logs/stream?containers%5B0%5D=api&containers%5B1%5D=worker`
        )
    })

    it('throws DeployerStreamError for an error frame', async () => {
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: async () =>
                sseResponse([
                    'event: error\ndata: {"code":"NOT_FOUND","message":"gone"}\n\n',
                ]),
        })

        const error = await collect(
            client.streams.releaseLogs(RELEASE_ID)
        ).then(
            () => null,
            (cause: unknown) => cause
        )

        expect(error).toBeInstanceOf(DeployerStreamError)
        expect((error as DeployerStreamError).code).toBe('NOT_FOUND')
        expect((error as DeployerStreamError).message).toBe('gone')
    })

    it('decodes a non-2xx stream response into DeployerHttpError', async () => {
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: async () =>
                new Response(
                    JSON.stringify({
                        defined: true,
                        code: 'FORBIDDEN',
                        message: 'not allowed',
                        data: { statusCode: 403 },
                    }),
                    {
                        status: 403,
                        headers: { 'content-type': 'application/json' },
                    }
                ),
        })

        const error = await collect(
            client.streams.releaseLogs(RELEASE_ID)
        ).then(
            () => null,
            (cause: unknown) => cause
        )

        expect(error).toBeInstanceOf(DeployerHttpError)
        expect((error as DeployerHttpError).status).toBe(403)
        expect((error as DeployerHttpError).code).toBe('FORBIDDEN')
    })

    it('aborts a live stream through its signal', async () => {
        const controller = new AbortController()
        let streamController:
            ReadableStreamDefaultController<Uint8Array> | undefined

        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: async (_url, init) => {
                const encoder = new TextEncoder()
                const body = new ReadableStream<Uint8Array>({
                    start(inner) {
                        streamController = inner
                        inner.enqueue(
                            encoder.encode(frame('log-1', line('log-1')))
                        )
                    },
                })
                init.signal?.addEventListener(
                    'abort',
                    () =>
                        streamController?.error(
                            new DOMException(
                                'The operation was aborted.',
                                'AbortError'
                            )
                        ),
                    { once: true }
                )
                return new Response(body, {
                    status: 200,
                    headers: { 'content-type': 'text/event-stream' },
                })
            },
        })

        const stream = client.streams.releaseLogs(RELEASE_ID, {
            signal: controller.signal,
        })
        const iterator = stream[Symbol.asyncIterator]()

        const first = await iterator.next()
        expect(first.done).toBe(false)

        controller.abort()
        const error = await iterator.next().then(
            () => null,
            (cause: unknown) => cause
        )
        expect(error).toBeInstanceOf(DeployerAbortError)
    })
})

describe('parseSse', () => {
    it('joins multi-line data and keeps event ids', async () => {
        const encoder = new TextEncoder()
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(
                    encoder.encode(
                        'event: message\r\nid: 42\r\ndata: {"a":\r\ndata: 1}\r\n\r\n'
                    )
                )
                controller.close()
            },
        })

        const events = []
        for await (const event of parseSse(body)) events.push(event)

        expect(events).toEqual([
            {
                event: 'message',
                id: '42',
                data: '{"a":\n1}',
            },
        ])
    })
})
