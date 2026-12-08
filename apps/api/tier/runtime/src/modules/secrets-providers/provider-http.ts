import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

/**
 * The one HTTP seam for external secret providers.
 *
 * `fetch` cannot be handed a custom CA bundle portably, so the production
 * transport is Node's `http`/`https` request with `ca` set from the provider
 * document. Every request is bounded: a 15 second timeout and a 1 MiB response
 * cap, so a black-holed provider cannot hold a deployment open and a huge
 * answer cannot exhaust memory. Tests inject a fake transport at this boundary;
 * no provider code is mocked.
 */

const DEFAULT_TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 1024 * 1024

export type ProviderHttpRequest = {
    readonly url: string
    readonly method: 'GET' | 'POST' | 'LIST' | 'DELETE'
    readonly headers: Readonly<Record<string, string>>
    readonly body?: string
    readonly caCertificate: string | null
    readonly timeoutMs?: number
}

export type ProviderHttpResponse = {
    readonly ok: boolean
    readonly status: number
    text(): Promise<string>
}

export type ProviderHttpTransport = (
    request: ProviderHttpRequest
) => Promise<ProviderHttpResponse>

export const nodeProviderHttpTransport: ProviderHttpTransport = async (
    request
) => {
    const url = new URL(request.url)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error('the provider transport only speaks http(s)')
    }
    const secure = url.protocol === 'https:'
    const client = secure ? httpsRequest : httpRequest
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const body = request.body

    return new Promise((resolve, reject) => {
        let settled = false
        const fail = (error: Error): void => {
            if (settled) return
            settled = true
            reject(error)
        }
        const outbound = client(
            url,
            {
                method: request.method,
                headers: {
                    ...request.headers,
                    ...(body === undefined
                        ? {}
                        : {
                              'content-length': String(Buffer.byteLength(body)),
                          }),
                },
                ...(secure && request.caCertificate !== null
                    ? { ca: request.caCertificate }
                    : {}),
            },
            (response) => {
                const chunks: Buffer[] = []
                let received = 0
                let tooLarge = false
                response.on('data', (chunk: Buffer) => {
                    if (tooLarge) return
                    received += chunk.length
                    if (received > MAX_RESPONSE_BYTES) {
                        tooLarge = true
                        fail(
                            new Error(
                                `the provider response exceeded ${String(MAX_RESPONSE_BYTES)} bytes`
                            )
                        )
                        response.destroy()
                        return
                    }
                    chunks.push(chunk)
                })
                response.on('end', () => {
                    if (tooLarge || settled) return
                    settled = true
                    const text = Buffer.concat(chunks).toString('utf8')
                    resolve({
                        ok:
                            response.statusCode !== undefined &&
                            response.statusCode >= 200 &&
                            response.statusCode < 300,
                        status: response.statusCode ?? 0,
                        text: () => Promise.resolve(text),
                    })
                })
                response.on('error', fail)
                response.on('aborted', () => {
                    fail(new Error('the provider closed the connection'))
                })
            }
        )
        outbound.setTimeout(timeoutMs, () => {
            fail(
                new Error(
                    `the provider did not answer within ${String(timeoutMs)} ms`
                )
            )
            outbound.destroy()
        })
        outbound.on('error', fail)
        if (body !== undefined) outbound.write(body)
        outbound.end()
    })
}
