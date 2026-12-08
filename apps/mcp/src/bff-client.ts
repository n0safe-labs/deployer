import { BffError, messageFromBody } from './errors'

export type FetchLike = (
    input: string,
    init: RequestInit
) => Response | Promise<Response>
export type QueryValue = string | number | boolean | undefined

export type BffClientOptions = {
    readonly apiUrl: string
    readonly token: string
    readonly fetchImpl?: FetchLike
    readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 30_000
const API_KEY_PREFIX = 'dk_'

/**
 * The only transport this server has: authenticated GETs for reads and a
 * narrow POST for an explicitly approved plan.
 *
 * There is no cookie jar and no redirect following. A cross-origin redirect
 * must not carry the token to a second host, and the write tools are the only
 * callers that can reach `postJson`.
 */
export class BffClient {
    private readonly apiUrl: string
    private readonly token: string
    private readonly fetchImpl: FetchLike
    private readonly timeoutMs: number

    constructor(options: BffClientOptions) {
        this.apiUrl = options.apiUrl.replace(/\/+$/u, '')
        this.token = options.token
        this.fetchImpl =
            options.fetchImpl ?? ((input, init) => fetch(input, init))
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    }

    async getJson<T>(
        path: string,
        query: Readonly<Record<string, QueryValue>> = {}
    ): Promise<T> {
        return this.requestJson('GET', path, query)
    }

    /**
     * One POST with a JSON body. Only a write tool that has already validated
     * `approve: true` and consumed a matching plan calls this.
     */
    async postJson<T>(
        path: string,
        body: Readonly<Record<string, unknown>>
    ): Promise<T> {
        return this.requestJson('POST', path, {}, body)
    }

    private async requestJson<T>(
        method: 'GET' | 'POST',
        path: string,
        query: Readonly<Record<string, QueryValue>>,
        body?: Readonly<Record<string, unknown>>
    ): Promise<T> {
        const url = this.urlFor(path, query)
        const controller = new AbortController()
        const timer = setTimeout(() => {
            controller.abort()
        }, this.timeoutMs)

        const headers = this.headers()
        let payload: string | undefined
        if (body !== undefined) {
            headers['content-type'] = 'application/json'
            payload = JSON.stringify(body)
        }

        let response: Response
        let text: string
        try {
            response = await this.fetchImpl(url, {
                method,
                headers,
                ...(payload === undefined ? {} : { body: payload }),
                redirect: 'error',
                signal: controller.signal,
            })
            text = await response.text()
        } catch {
            if (controller.signal.aborted) {
                throw new BffError(
                    'timeout',
                    'The Deployer API did not answer before the timeout.'
                )
            }
            throw new BffError(
                'network',
                'Could not reach the Deployer API.',
                undefined,
                undefined
            )
        } finally {
            clearTimeout(timer)
        }

        const parsed = text.length === 0 ? undefined : parseJson(text)

        if (!response.ok) {
            const upstream = messageFromBody(parsed)
            throw new BffError(
                'http',
                `The Deployer API answered ${String(response.status)}.`,
                response.status,
                upstream ?? undefined
            )
        }

        if (parsed === undefined && text.trim().length > 0) {
            throw new BffError(
                'invalid-response',
                'The Deployer API returned a response this server could not read.',
                response.status
            )
        }
        return parsed as T
    }

    private urlFor(
        path: string,
        query: Readonly<Record<string, QueryValue>>
    ): string {
        const suffix = path.startsWith('/') ? path : `/${path}`
        const url = new URL(`${this.apiUrl}${suffix}`)
        for (const [key, value] of Object.entries(query)) {
            if (value !== undefined) url.searchParams.set(key, String(value))
        }
        return url.toString()
    }

    private headers(): Record<string, string> {
        const headers: Record<string, string> = {
            accept: 'application/json',
            authorization: `Bearer ${this.token}`,
            'user-agent': 'deployer-mcp/0.3.0',
        }
        // Better Auth's api-key plugin reads `x-api-key`; a `dk_` token also
        // works as a bearer, so both spellings reach the same verifier.
        if (this.token.startsWith(API_KEY_PREFIX)) {
            headers['x-api-key'] = this.token
        }
        return headers
    }
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text) as unknown
    } catch {
        return undefined
    }
}
