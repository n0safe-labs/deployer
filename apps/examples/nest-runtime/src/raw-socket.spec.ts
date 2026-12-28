/* eslint-disable turbo/no-undeclared-env-vars -- the spec sets the example socket/token env vars before compiling the app; they are runtime inputs, not build inputs */
import { mkdtempSync, rmSync } from 'node:fs'
import {
    request as httpRequest,
    type IncomingHttpHeaders,
    type IncomingMessage,
} from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from './app.module'
import { EXAMPLE_LOG_LINES } from './runtime/services/runtime.service'
import {
    EXAMPLE_NO_LOGS_TOKEN,
    EXAMPLE_TOKEN,
} from './transport/token-verifier'

import type { INestApplication } from '@nestjs/common'

const RAW_TIMEOUT_MS = 5_000

type RawJsonResult = {
    readonly status: number | undefined
    readonly headers: IncomingHttpHeaders
    readonly body: string
}

type RawSseResult = {
    readonly status: number | undefined
    readonly contentType: string
    readonly lines: unknown[]
    readonly sawClose: boolean
}

/**
 * One raw `node:http` JSON GET over the Unix socket: no runtime SDK, no
 * transport helper. The timeout keeps a failed boot from hanging the suite.
 */
function rawGet(
    socketPath: string,
    path: string,
    headers: Record<string, string>
): Promise<RawJsonResult> {
    return new Promise((resolvePromise, rejectPromise) => {
        let settled = false

        const cleanup = () => {
            clearTimeout(timer)
            request.destroy()
        }
        const fail = (error: Error) => {
            if (settled) return
            settled = true
            cleanup()
            rejectPromise(error)
        }
        const succeed = (result: RawJsonResult) => {
            if (settled) return
            settled = true
            cleanup()
            resolvePromise(result)
        }

        const timer = setTimeout(() => {
            fail(new Error(`raw request timed out: ${path}`))
        }, RAW_TIMEOUT_MS)

        const request = httpRequest(
            { socketPath, path, method: 'GET', headers },
            (res) => {
                const chunks: Buffer[] = []
                res.on('data', (chunk: Buffer) => chunks.push(chunk))
                res.on('end', () => {
                    succeed({
                        status: res.statusCode,
                        headers: res.headers,
                        body: Buffer.concat(chunks).toString('utf8'),
                    })
                })
                res.on('error', (error: Error) => {
                    fail(error)
                })
            }
        )
        request.on('error', (error: Error) => {
            fail(error)
        })
        request.end()
    })
}

/**
 * One raw `node:http` SSE GET over the Unix socket, parsed incrementally by
 * splitting on blank-line frame boundaries. Comments (`:` lines) are ignored,
 * `data:` lines dispatch the default `message` event, and `event: close` ends
 * the stream cleanly. No SDK parser is involved.
 */
function rawSseStream(socketPath: string, path: string): Promise<RawSseResult> {
    return new Promise((resolvePromise, rejectPromise) => {
        let settled = false
        let response: IncomingMessage | undefined
        let status: number | undefined
        let contentType = ''
        let buffer = ''
        let sawClose = false
        const lines: unknown[] = []

        const cleanup = () => {
            clearTimeout(timer)
            request.destroy()
            response?.destroy()
        }
        const fail = (error: Error) => {
            if (settled) return
            settled = true
            cleanup()
            rejectPromise(error)
        }
        const succeed = () => {
            if (settled) return
            settled = true
            cleanup()
            resolvePromise({ status, contentType, lines, sawClose })
        }

        const handleFrame = (frame: string): boolean => {
            const dataLines: string[] = []
            let eventName = 'message'
            for (const rawLine of frame.split('\n')) {
                const line = rawLine.endsWith('\r')
                    ? rawLine.slice(0, -1)
                    : rawLine
                if (line === '' || line.startsWith(':')) continue
                const colon = line.indexOf(':')
                const field = colon === -1 ? line : line.slice(0, colon)
                let value = colon === -1 ? '' : line.slice(colon + 1)
                if (value.startsWith(' ')) value = value.slice(1)
                if (field === 'event') eventName = value
                else if (field === 'data') dataLines.push(value)
            }
            if (eventName === 'close') {
                sawClose = true
                return true
            }
            if (eventName === 'error') {
                fail(new Error(`SSE error frame: ${dataLines.join('\n')}`))
                return true
            }
            if (eventName === 'message' && dataLines.length > 0) {
                try {
                    lines.push(JSON.parse(dataLines.join('\n')))
                } catch (error) {
                    fail(
                        error instanceof Error
                            ? error
                            : new Error(String(error))
                    )
                    return true
                }
            }
            return false
        }

        const timer = setTimeout(() => {
            fail(new Error(`raw SSE request timed out: ${path}`))
        }, RAW_TIMEOUT_MS)

        const request = httpRequest(
            {
                socketPath,
                path,
                method: 'GET',
                headers: {
                    authorization: `Bearer ${EXAMPLE_TOKEN}`,
                    accept: 'text/event-stream',
                },
            },
            (res) => {
                response = res
                status = res.statusCode
                const rawContentType = res.headers['content-type']
                contentType = Array.isArray(rawContentType)
                    ? rawContentType.join(', ')
                    : (rawContentType ?? '')
                res.on('error', (error: Error) => {
                    fail(error)
                })
                if (
                    status !== 200 ||
                    !contentType.startsWith('text/event-stream')
                ) {
                    succeed()
                    return
                }
                res.setEncoding('utf8')
                res.on('data', (chunk: string) => {
                    buffer += chunk
                    let boundary = buffer.indexOf('\n\n')
                    while (boundary !== -1) {
                        const frame = buffer.slice(0, boundary)
                        buffer = buffer.slice(boundary + 2)
                        const done = handleFrame(frame)
                        if (settled) return
                        if (done) {
                            succeed()
                            return
                        }
                        boundary = buffer.indexOf('\n\n')
                    }
                })
                res.on('end', () => {
                    if (settled) return
                    if (sawClose) {
                        succeed()
                        return
                    }
                    fail(
                        new Error(
                            `SSE stream ended before close frame: ${buffer}`
                        )
                    )
                })
            }
        )
        request.on('error', (error: Error) => {
            fail(error)
        })
        request.end()
    })
}

describe('example Nest runtime raw socket calls without the SDK', () => {
    let app: INestApplication
    let socketPath: string
    let socketDir: string
    let booted = false

    beforeAll(async () => {
        socketDir = mkdtempSync(join(tmpdir(), 'nrt-raw-'))
        socketPath = join(socketDir, 's.sock')
        process.env.RUNTIME_EXAMPLE_SOCKET = socketPath
        process.env.RUNTIME_EXAMPLE_TOKEN = EXAMPLE_TOKEN
        process.env.RUNTIME_EXAMPLE_TOKEN_NO_LOGS = EXAMPLE_NO_LOGS_TOKEN

        const moduleRef = await Test.createTestingModule({
            imports: [AppModule],
        }).compile()
        app = moduleRef.createNestApplication()
        await app.init()
        booted = true
    }, 30_000)

    afterAll(async () => {
        if (booted) {
            await app.close()
        }
        if (socketDir) {
            rmSync(socketDir, { recursive: true, force: true })
        }
    }, 30_000)

    it('answers a raw node:http JSON logs.query call', async () => {
        const result = await rawGet(socketPath, '/api/v1/logs', {
            authorization: `Bearer ${EXAMPLE_TOKEN}`,
            accept: 'application/json',
        })

        expect(result.status).toBe(200)
        expect(result.headers['x-deployer-runtime-version']).toBe('1')
        expect(JSON.parse(result.body)).toEqual({
            lines: [...EXAMPLE_LOG_LINES],
            truncated: false,
        })
    }, 15_000)

    it('reads the log stream as raw SSE frames and sees close', async () => {
        const result = await rawSseStream(
            socketPath,
            '/api/v1/logs/stream?tail=200'
        )

        expect(result.status).toBe(200)
        expect(result.contentType.startsWith('text/event-stream')).toBe(true)
        expect(result.lines[0]).toEqual(EXAMPLE_LOG_LINES[0])
        expect(result.lines).toEqual([...EXAMPLE_LOG_LINES])
        expect(result.sawClose).toBe(true)
    }, 15_000)
})
