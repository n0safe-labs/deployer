import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'

/**
 * One request to a Unix socket, shaped like the useful half of Fetch's
 * `RequestInit`.
 *
 * No `signal` and no streaming: a spec asserts on a whole response, and a
 * body it can string-match is easier to debug than a `ReadableStream`.
 */
export type UnixFetchInit = {
    readonly method?: string
    readonly headers?: Readonly<Record<string, string>>
    readonly body?: string | Uint8Array
}

/**
 * A response read to the end.
 *
 * `json()` is typed for assertions and does not validate: a spec that cares
 * about the shape should assert on the parsed value, not trust the cast.
 */
export type UnixFetchResponse = {
    readonly status: number
    readonly headers: IncomingHttpHeaders
    readonly body: string
    json<T = unknown>(): T
}

/**
 * Talks HTTP to a Unix socket with `node:http`.
 *
 * This exists so a spec exercises the real transport — a real socket file,
 * real headers, real status codes — without a TCP port, a fetch polyfill or a
 * mocked server. The `socketPath` is why it is not just `fetch`.
 */
export async function unixFetch(
    socketPath: string,
    path: string,
    init?: UnixFetchInit
): Promise<UnixFetchResponse> {
    return new Promise<UnixFetchResponse>((resolve, reject) => {
        const request = httpRequest(
            {
                socketPath,
                path,
                method: init?.method ?? 'GET',
                headers: init?.headers,
            },
            (response) => {
                const chunks: Buffer[] = []

                response.on('data', (chunk: Buffer) => {
                    chunks.push(chunk)
                })
                response.on('end', () => {
                    const body = Buffer.concat(chunks).toString('utf8')
                    resolve({
                        status: response.statusCode ?? 0,
                        headers: response.headers,
                        body,
                        json: <T = unknown>(): T => JSON.parse(body) as T,
                    })
                })
                response.on('error', reject)
            }
        )

        request.on('error', reject)
        request.end(init?.body)
    })
}
