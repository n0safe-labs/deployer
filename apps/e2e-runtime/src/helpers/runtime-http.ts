import { request as httpRequest } from 'node:http'

import type { IncomingHttpHeaders } from 'node:http'

export type UnixJsonRequestOptions = {
    readonly token?: string
    readonly method?: string
    readonly timeoutMs?: number
}

export type UnixJsonResponse = {
    readonly status: number
    readonly headers: IncomingHttpHeaders
    readonly body: string
    readonly json: unknown
}

const DEFAULT_TIMEOUT_MS = 5_000

/**
 * One unary HTTP request over a real Unix socket.
 *
 * The response is always consumed or the request destroyed: a failed assertion
 * must not leave a socket open and turn teardown into a hang.
 */
export function unixJsonRequest(
    socketPath: string,
    path: string,
    options: UnixJsonRequestOptions = {}
): Promise<UnixJsonResponse> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const headers: Record<string, string> = { accept: 'application/json' }
    if (options.token !== undefined) {
        headers.authorization = `Bearer ${options.token}`
    }

    return new Promise((resolvePromise, rejectPromise) => {
        let settled = false
        let request: ReturnType<typeof httpRequest> | undefined
        const chunks: string[] = []

        const finish = (
            outcome:
                | {
                      readonly kind: 'response'
                      readonly value: UnixJsonResponse
                  }
                | { readonly kind: 'error'; readonly error: Error }
        ): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            request?.destroy()
            if (outcome.kind === 'error') {
                rejectPromise(outcome.error)
            } else {
                resolvePromise(outcome.value)
            }
        }

        const timer = setTimeout(() => {
            finish({
                kind: 'error',
                error: new Error(
                    `Unix request ${options.method ?? 'GET'} ${path} timed out after ${String(timeoutMs)}ms`
                ),
            })
        }, timeoutMs)

        try {
            request = httpRequest(
                {
                    socketPath,
                    method: options.method ?? 'GET',
                    path,
                    headers,
                },
                (response) => {
                    response.setEncoding('utf8')
                    response.on('data', (chunk: string) => {
                        chunks.push(chunk)
                    })
                    response.on('end', () => {
                        const body = chunks.join('')
                        let json: unknown
                        try {
                            json = body === '' ? undefined : JSON.parse(body)
                        } catch {
                            json = undefined
                        }
                        finish({
                            kind: 'response',
                            value: {
                                status: response.statusCode ?? 0,
                                headers: response.headers,
                                body,
                                json,
                            },
                        })
                    })
                    response.on('error', (error: Error) => {
                        finish({ kind: 'error', error })
                    })
                }
            )
        } catch (error) {
            finish({
                kind: 'error',
                error:
                    error instanceof Error ? error : new Error(String(error)),
            })
            return
        }

        request.on('error', (error: Error) => {
            finish({ kind: 'error', error })
        })
        request.end()
    })
}

/** A header value as a single string; Node repeats headers as arrays. */
export function headerValue(
    headers: IncomingHttpHeaders,
    name: string
): string | undefined {
    const value = headers[name.toLowerCase()]
    return Array.isArray(value) ? value.join(', ') : value
}
