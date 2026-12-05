/**
 * Transport building blocks shared by the oRPC link and the SSE helper.
 *
 * Nothing here knows about a procedure. The SDK accepts one base URL (absolute
 * in Node, optionally relative in a browser) and never rewrites the token into
 * a URL or an error.
 */

/** The minimum fetch shape the SDK needs. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

/** Better Auth's API-key prefix; the `x-api-key` spelling is only for these. */
export const API_KEY_PREFIX = 'dk_'

/** Headers the SDK owns. A caller-supplied copy is ignored, not merged. */
const RESERVED_HEADERS = new Set(['accept', 'authorization', 'x-api-key'])

export type NormalizedBaseUrl = {
    /** Scheme + host, with no trailing slash. Empty for a relative browser URL. */
    readonly origin: string
    /** The path prefix, beginning with `/` (or exactly `/`). */
    readonly path: `/${string}`
    /** `origin + path`, with no trailing slash. */
    readonly baseUrl: string
}

/**
 * Validate and split a base URL.
 *
 * The oRPC link takes an origin and a path separately; a caller naturally has
 * one string. Both `https://api.example.com/` and
 * `https://api.example.com/api/` are accepted, and the second keeps `/api` as
 * the path prefix instead of dropping it.
 */
export function normalizeBaseUrl(input: string): NormalizedBaseUrl {
    const trimmed = input.trim()
    if (trimmed === '') {
        throw new TypeError('DeployerClient: baseUrl must not be empty.')
    }

    if (trimmed.startsWith('/')) {
        if (trimmed.startsWith('//')) {
            throw new TypeError(
                'DeployerClient: a protocol-relative baseUrl is not supported; use an absolute URL or a single-slash path.'
            )
        }
        const path = trimTrailingSlash(trimmed)
        const normalizedPath = path === '' ? '/' : path
        return {
            origin: '',
            path: normalizedPath as `/${string}`,
            baseUrl: normalizedPath,
        }
    }

    let url: URL
    try {
        url = new URL(trimmed)
    } catch {
        throw new TypeError(
            'DeployerClient: baseUrl must be an absolute http(s) URL or a path beginning with "/".'
        )
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new TypeError(
            `DeployerClient: unsupported baseUrl protocol "${url.protocol}"; use http or https.`
        )
    }
    if (url.username !== '' || url.password !== '') {
        throw new TypeError(
            'DeployerClient: baseUrl must not carry credentials; pass the token separately.'
        )
    }
    if (url.search !== '' || url.hash !== '') {
        throw new TypeError(
            'DeployerClient: baseUrl must not carry a query string or a fragment.'
        )
    }

    const path = trimTrailingSlash(url.pathname)
    const normalizedPath = path === '' ? '/' : path
    return {
        origin: url.origin,
        path: normalizedPath as `/${string}`,
        // Credentials are rejected above, so the request URL built from this
        // has no userinfo to leak into a log or an error.
        baseUrl: `${url.origin}${path}`,
    }
}

function trimTrailingSlash(value: string): string {
    return value.replace(/\/+$/u, '')
}

/**
 * The headers every authenticated call carries.
 *
 * The BFF resolves a Better Auth session from `Authorization: Bearer …`; an API
 * key (`dk_…`) is accepted the same way and ALSO through `x-api-key`, which is
 * the spelling Better Auth's api-key plugin reads. Session tokens are never
 * sent as `x-api-key`.
 */
export function authHeaders(token: string): Record<string, string> {
    const headers: Record<string, string> = {
        authorization: `Bearer ${token}`,
    }
    if (token.startsWith(API_KEY_PREFIX)) {
        headers['x-api-key'] = token
    }
    return headers
}

export function requestHeaders(
    token: string,
    extra: Readonly<Record<string, string>> | undefined,
    accept: string
): Record<string, string> {
    const headers: Record<string, string> = { accept }
    for (const [key, value] of Object.entries(extra ?? {})) {
        if (!RESERVED_HEADERS.has(key.toLowerCase())) headers[key] = value
    }
    return { ...headers, ...authHeaders(token) }
}

/** Join a normalized base URL and a contract path with exactly one slash. */
export function joinUrl(baseUrl: string, path: string): string {
    return `${trimTrailingSlash(baseUrl)}/${path.replace(/^\/+/u, '')}`
}

/** The query value kinds the streaming helpers accept. */
export type QueryValue =
    string | number | boolean | readonly string[] | undefined

export function appendQuery(
    url: string,
    query: Readonly<Record<string, QueryValue>>
): string {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
        if (value === undefined) continue
        if (Array.isArray(value)) {
            // The contract's OpenAPI link encodes an array as
            // `key[0]=a&key[1]=b` (form encoding), and the BFF's OpenAPI
            // handler reads that back into a list. Match it exactly here so a
            // hand-built SSE URL accepts the same query as a typed call.
            ;(value as readonly string[]).forEach((item, index) => {
                search.append(`${key}[${String(index)}]`, item)
            })
        } else {
            search.set(key, String(value))
        }
    }
    const serialized = search.toString()
    if (serialized === '') return url
    return `${url}${url.includes('?') ? '&' : '?'}${serialized}`
}

/**
 * Combine the caller's signal with an SDK-owned timeout controller without
 * depending on `AbortSignal.any` (newer than some supported runtimes).
 */
export function combineSignals(
    left: AbortSignal | undefined,
    right: AbortSignal | undefined
): AbortSignal | undefined {
    if (left === undefined) return right
    if (right === undefined) return left

    if (typeof AbortSignal.any === 'function') {
        return AbortSignal.any([left, right])
    }

    const controller = new AbortController()
    const abort = (): void => {
        left.removeEventListener('abort', abort)
        right.removeEventListener('abort', abort)
        controller.abort()
    }
    if (left.aborted || right.aborted) {
        controller.abort()
        return controller.signal
    }
    left.addEventListener('abort', abort, { once: true })
    right.addEventListener('abort', abort, { once: true })
    return controller.signal
}

export function defaultFetch(): FetchLike {
    return (input, init) => globalThis.fetch(input, init)
}

export function isAsyncIterable<T>(value: unknown): value is AsyncIterable<T> {
    return (
        typeof value === 'object' &&
        value !== null &&
        Symbol.asyncIterator in value &&
        typeof (value as AsyncIterable<T>)[Symbol.asyncIterator] === 'function'
    )
}
