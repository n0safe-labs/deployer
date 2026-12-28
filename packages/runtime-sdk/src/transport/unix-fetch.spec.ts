import { mkdtempSync, rmSync } from 'node:fs'
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
    RuntimeAbortError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    RuntimeTimeoutError,
    isRuntimeError,
} from '../errors'

import { unixSocketFetch } from './unix-fetch'

import type { UnixSocketFetch } from './unix-fetch'

const TOKEN = 'tok_super_secret'

const directories = new Set<string>()
const servers = new Set<Server>()
const transports = new Set<UnixSocketFetch>()

afterEach(async () => {
    for (const transport of transports) transport.close()
    transports.clear()
    await Promise.all([...servers].map((server) => closeServer(server)))
    servers.clear()
    for (const directory of directories) {
        rmSync(directory, { recursive: true, force: true })
    }
    directories.clear()
})

type Fixture = {
    readonly directory: string
    readonly socketPath: string
    readonly server: Server
}

function temporaryDirectory(): string {
    const directory = mkdtempSync(join(tmpdir(), 'runtime-sdk-'))
    directories.add(directory)
    return directory
}

async function serve(
    handler: (request: IncomingMessage, response: ServerResponse) => void
): Promise<Fixture> {
    const directory = temporaryDirectory()
    const socketPath = join(directory, 'runtime.sock')
    const server = createServer(handler)
    servers.add(server)
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(socketPath, () => {
            server.off('error', reject)
            resolve()
        })
    })
    return { directory, socketPath, server }
}

function transportFor(
    socketPath: string,
    options: { readonly token?: string; readonly timeoutMs?: number } = {}
): UnixSocketFetch {
    const transport = unixSocketFetch({ socketPath, ...options })
    transports.add(transport)
    return transport
}

function closeServer(server: Server): Promise<void> {
    server.closeAllConnections()
    return new Promise<void>((resolve) => {
        server.close(() => {
            resolve()
        })
    })
}

type Echo = {
    readonly method: string | null
    readonly url: string | null
    readonly contentType: string | null
    readonly contentLength: string | null
    readonly body: string
    readonly bytes: readonly number[]
}

function headerValue(value: string | string[] | undefined): string | null {
    if (value === undefined) return null
    return Array.isArray(value) ? value.join(', ') : value
}

/** Echo what arrived, so the test asserts the wire, not the client's own view. */
function echo(request: IncomingMessage, response: ServerResponse): void {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => {
        chunks.push(chunk)
    })
    request.on('end', () => {
        const body = Buffer.concat(chunks)
        const payload: Echo = {
            method: request.method ?? null,
            url: request.url ?? null,
            contentType: headerValue(request.headers['content-type']),
            contentLength: headerValue(request.headers['content-length']),
            body: body.toString('utf8'),
            bytes: [...body],
        }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(payload))
    })
}

async function readJson<T>(response: Response): Promise<T> {
    return (await response.json()) as T
}

/** Capture a rejection as a value, so assertions can inspect the error class. */
async function capture(promise: Promise<unknown>): Promise<unknown> {
    return promise.then(
        () => {
            throw new Error('expected the request to reject')
        },
        (error: unknown) => error
    )
}

/** Fail a read that should not have to wait for the end of a response. */
async function beforeDeadline<T>(
    promise: Promise<T>,
    milliseconds: number,
    what: string
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            reject(new Error(`${what} within ${String(milliseconds)}ms`))
        }, milliseconds)
    })
    try {
        return await Promise.race([promise, deadline])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

const decoder = new TextDecoder()

function decoded(chunk: Uint8Array | undefined): string {
    return chunk === undefined ? '' : decoder.decode(chunk)
}

describe('unixSocketFetch', () => {
    it('keeps the path and query of an absolute URL and round-trips JSON', async () => {
        const { socketPath } = await serve(echo)
        const transport = transportFor(socketPath, { timeoutMs: 2_000 })

        const absolute = await readJson<Echo>(
            await transport('https://runtime.invalid/hello?x=1', {
                method: 'GET',
                headers: { accept: 'application/json' },
            })
        )
        expect(absolute.method).toBe('GET')
        expect(absolute.url).toBe('/hello?x=1')
        expect(absolute.body).toBe('')

        // A leading `/` needs no placeholder host at all.
        const relative = await readJson<Echo>(await transport('/hello?x=2', {}))
        expect(relative.method).toBe('GET')
        expect(relative.url).toBe('/hello?x=2')
    })

    it('POSTs a string and a Uint8Array with their exact bytes', async () => {
        const { socketPath } = await serve(echo)
        const transport = transportFor(socketPath, { timeoutMs: 2_000 })

        const json = JSON.stringify({ hello: 'world' })
        const stringEcho = await readJson<Echo>(
            await transport('https://runtime.invalid/echo', {
                method: 'POST',
                headers: new Headers({ 'content-type': 'application/json' }),
                body: json,
            })
        )
        expect(stringEcho.contentType).toBe('application/json')
        expect(stringEcho.contentLength).toBe(
            String(Buffer.byteLength(json, 'utf8'))
        )
        expect(stringEcho.body).toBe(json)

        const bytes = new Uint8Array([0, 1, 2, 255, 0x41])
        const bytesEcho = await readJson<Echo>(
            await transport('/echo', {
                // Lowercase is uppercased; pairs are another accepted shape.
                method: 'post',
                headers: [['content-type', 'application/octet-stream']],
                body: bytes,
            })
        )
        expect(bytesEcho.method).toBe('POST')
        expect(bytesEcho.contentType).toBe('application/octet-stream')
        expect(bytesEcho.contentLength).toBe(String(bytes.byteLength))
        expect(bytesEcho.bytes).toEqual([...bytes])
    })

    it('resolves after headers and streams chunks before the response ends', async () => {
        let release!: () => void
        const gate = new Promise<void>((resolve) => {
            release = resolve
        })
        const { socketPath } = await serve((_request, response) => {
            response.writeHead(200, { 'content-type': 'text/plain' })
            response.flushHeaders()
            response.write('first')
            void gate.then(() => {
                response.write('second')
                response.end()
            })
        })
        const transport = transportFor(socketPath, { timeoutMs: 5_000 })

        try {
            // The server has not ended the response; fetch must still resolve.
            const response = await beforeDeadline(
                transport('https://runtime.invalid/stream', {}),
                2_000,
                'fetch did not resolve after the response headers'
            )
            expect(response.status).toBe(200)

            const body = response.body
            if (body === null) throw new Error('expected a streamed body')
            const reader = body.getReader()

            const first = await beforeDeadline(
                reader.read(),
                2_000,
                'the first chunk did not arrive'
            )
            expect(decoded(first.value)).toBe('first')

            release()
            const second = await beforeDeadline(
                reader.read(),
                2_000,
                'the second chunk did not arrive'
            )
            expect(decoded(second.value)).toBe('second')

            const end = await beforeDeadline(
                reader.read(),
                2_000,
                'the stream did not end'
            )
            expect(end.done).toBe(true)
        } finally {
            release()
        }
    })

    it('does not cut a body that outlives the deadline once the headers arrived', async () => {
        const { socketPath } = await serve((_request, response) => {
            response.writeHead(200, { 'content-type': 'text/event-stream' })
            response.flushHeaders()
            response.write('data: first\n\n')
            const timer = setTimeout(() => {
                response.write('data: second\n\n')
                response.end()
            }, 120)
            response.once('close', () => {
                clearTimeout(timer)
            })
        })
        // The body needs ~120ms while the deadline is 25ms: only the wait for
        // headers is bounded, so the stream must survive past the deadline.
        const transport = transportFor(socketPath, { timeoutMs: 25 })

        const response = await beforeDeadline(
            transport('https://runtime.invalid/logs', {
                headers: { accept: 'text/event-stream' },
            }),
            2_000,
            'fetch did not resolve after the response headers'
        )
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('text/event-stream')

        const body = await beforeDeadline(
            response.text(),
            2_000,
            'the body was cut before it ended'
        )
        expect(body).toBe('data: first\n\ndata: second\n\n')
    }, 10_000)

    it('maps a caller abort to RuntimeAbortError', async () => {
        let started!: () => void
        const reached = new Promise<void>((resolve) => {
            started = resolve
        })
        const { socketPath } = await serve(() => {
            started()
        })
        const transport = transportFor(socketPath, { timeoutMs: 0 })
        const controller = new AbortController()

        const failure = capture(
            transport('https://runtime.invalid/never', {
                method: 'GET',
                signal: controller.signal,
            })
        )
        await beforeDeadline(
            reached,
            2_000,
            'the request did not reach the server'
        )
        controller.abort()

        const error = await beforeDeadline(
            failure,
            2_000,
            'the aborted request did not reject'
        )
        expect(error).toBeInstanceOf(RuntimeAbortError)
        expect(isRuntimeError(error)).toBe(true)
        if (isRuntimeError(error)) expect(error.kind).toBe('aborted')
    })

    it('maps the deadline to a non-retryable RuntimeTimeoutError', async () => {
        const { socketPath } = await serve((_request, response) => {
            const timer = setTimeout(() => {
                response.writeHead(200, { 'content-type': 'text/plain' })
                response.end('late')
            }, 250)
            response.once('close', () => {
                clearTimeout(timer)
            })
        })
        const transport = transportFor(socketPath, { timeoutMs: 25 })

        const error = await beforeDeadline(
            capture(transport('https://runtime.invalid/slow', {})),
            2_000,
            'the timed request did not reject'
        )
        expect(error).toBeInstanceOf(RuntimeTimeoutError)
        expect(isRuntimeError(error)).toBe(true)
        if (!(error instanceof RuntimeTimeoutError)) {
            throw new Error('expected a RuntimeTimeoutError')
        }
        expect(error.retryable).toBe(false)
        expect(error.timeoutMs).toBe(25)
    })

    it('reports a missing socket as a redacted RuntimeNetworkError', async () => {
        const socketPath = join(temporaryDirectory(), 'missing.sock')
        const transport = transportFor(socketPath, {
            token: TOKEN,
            timeoutMs: 1_000,
        })

        const error = await capture(
            transport('https://runtime.invalid/health', {})
        )
        expect(error).toBeInstanceOf(RuntimeNetworkError)
        expect(isRuntimeError(error)).toBe(true)
        if (!(error instanceof RuntimeNetworkError)) {
            throw new Error('expected a RuntimeNetworkError')
        }
        expect(error.errno).toBe('ENOENT')
        expect(error.socketPath).toBe(socketPath)
        expect(error.message).toContain(socketPath)
        expect(error.message).not.toContain(TOKEN)
    })

    it('close is idempotent and later calls reject as aborted', async () => {
        const socketPath = join(temporaryDirectory(), 'unused.sock')
        const transport = transportFor(socketPath)

        expect(() => {
            transport.close()
        }).not.toThrow()
        expect(() => {
            transport.close()
        }).not.toThrow()

        const error = await capture(transport('/health', {}))
        expect(error).toBeInstanceOf(RuntimeAbortError)
        expect(isRuntimeError(error)).toBe(true)
    })

    it('returns 204 with a null body and keeps a 404 body readable', async () => {
        const { socketPath } = await serve((request, response) => {
            if (request.url === '/empty') {
                response.writeHead(204, { 'x-empty': 'yes' })
                response.end()
                return
            }
            if (request.url === '/missing') {
                response.writeHead(404, { 'content-type': 'application/json' })
                response.end(
                    JSON.stringify({ code: 'NOT_FOUND', message: 'missing' })
                )
                return
            }
            response.writeHead(302, { location: '/elsewhere' })
            response.end()
        })
        const transport = transportFor(socketPath, { timeoutMs: 2_000 })

        const empty = await transport('/empty', {})
        expect(empty.status).toBe(204)
        expect(empty.body).toBeNull()
        expect(await empty.text()).toBe('')

        // Non-2xx is a valid Response; oRPC is what decodes the error body.
        const missing = await transport('/missing', {})
        expect(missing.status).toBe(404)
        expect(missing.ok).toBe(false)
        expect(
            await readJson<{ readonly code: string; readonly message: string }>(
                missing
            )
        ).toEqual({ code: 'NOT_FOUND', message: 'missing' })

        // A redirect is returned, never followed: this server answers any
        // follow-up with 302 again, so following would be visible as a hang or
        // a different status.
        const redirect = await transport('/redirect', {})
        expect(redirect.status).toBe(302)
        expect(redirect.headers.get('location')).toBe('/elsewhere')
    })

    it('uses a null body for HEAD and 304 responses', async () => {
        const { socketPath } = await serve((request, response) => {
            if (request.method === 'HEAD') {
                response.writeHead(200, {
                    'content-type': 'text/plain',
                    'content-length': '7',
                })
                response.end('ignored')
                return
            }
            response.writeHead(304, { etag: '"v1"' })
            response.end()
        })
        const transport = transportFor(socketPath, { timeoutMs: 2_000 })

        const head = await transport('/head', { method: 'HEAD' })
        expect(head.status).toBe(200)
        expect(head.body).toBeNull()
        expect(await head.text()).toBe('')

        const notModified = await transport('/cached', {})
        expect(notModified.status).toBe(304)
        expect(notModified.body).toBeNull()
    })

    it('refuses stream, Blob and FormData bodies instead of hanging', async () => {
        const transport = transportFor(
            join(temporaryDirectory(), 'unused.sock')
        )
        const bodies: readonly RequestInit['body'][] = [
            new ReadableStream(),
            new Blob(['payload']),
            new FormData(),
        ]
        for (const body of bodies) {
            const error = await capture(
                transport('/upload', { method: 'POST', body })
            )
            expect(error).toBeInstanceOf(RuntimeProtocolError)
        }

        const malformed = await capture(transport('not-a-path', {}))
        expect(malformed).toBeInstanceOf(RuntimeProtocolError)
    })
})
