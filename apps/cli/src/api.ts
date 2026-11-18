import type { Credentials } from './credentials'

export class ApiError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly body?: unknown
    ) {
        super(message)
        this.name = 'ApiError'
    }
}

export function apiBase(
    credentials?: Pick<Credentials, 'apiUrl'> | null
): string {
    // eslint-disable-next-line turbo/no-undeclared-env-vars
    const configured = process.env.DEPLOYER_API_URL
    const base = configured ?? credentials?.apiUrl ?? 'http://localhost:3001'
    return base.replace(/\/+$/, '')
}

function authHeaders(credentials: Credentials): Record<string, string> {
    const headers: Record<string, string> = {
        accept: 'application/json',
    }
    if (credentials.token !== undefined) {
        headers.authorization = `Bearer ${credentials.token}`
    }
    if (credentials.cookie !== undefined) headers.cookie = credentials.cookie
    return headers
}

/** The public API, as the CLI is allowed to use it: HTTP + JSON, nothing else. */
export async function request<T>(
    credentials: Credentials,
    path: string,
    init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
    const base = apiBase(credentials)
    const response = await fetch(`${base}${path}`, {
        method: init.method ?? 'GET',
        headers: {
            ...authHeaders(credentials),
            ...(init.body === undefined
                ? {}
                : { 'content-type': 'application/json' }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: init.signal,
    })

    const text = await response.text()
    const parsed = text.length === 0 ? undefined : safeJson(text)
    if (!response.ok) {
        const message =
            extractMessage(parsed) ??
            `${String(response.status)} ${response.statusText} — ${text.slice(0, 200)}`
        throw new ApiError(response.status, message, parsed)
    }
    return parsed as T
}

/**
 * One call a caller with no session may make, keyed by the token in its body (a laptop redeeming an invite).
 * It is the same transport: only the auth headers are absent because there are none to send.
 */
export async function publicRequest<T>(
    apiUrl: string,
    path: string,
    init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
    const response = await fetch(`${apiUrl.replace(/\/+$/, '')}${path}`, {
        method: init.method ?? 'GET',
        headers: {
            accept: 'application/json',
            ...(init.body === undefined
                ? {}
                : { 'content-type': 'application/json' }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: init.signal,
    })
    const text = await response.text()
    const parsed = text.length === 0 ? undefined : safeJson(text)
    if (!response.ok) {
        const message =
            extractMessage(parsed) ??
            `${String(response.status)} ${response.statusText} — ${text.slice(0, 200)}`
        throw new ApiError(response.status, message, parsed)
    }
    return parsed as T
}

function safeJson(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return text
    }
}

function extractMessage(body: unknown): string | null {
    if (typeof body !== 'object' || body === null) return null
    const record = body as Record<string, unknown>
    for (const key of ['message', 'error', 'reason']) {
        const value = record[key]
        if (typeof value === 'string' && value.length > 0) return value
        if (typeof value === 'object' && value !== null) {
            const nested = (value as Record<string, unknown>).message
            if (typeof nested === 'string' && nested.length > 0) return nested
        }
    }
    return null
}
