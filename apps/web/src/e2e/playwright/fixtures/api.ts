/**
 * HTTP client for the journey specs.
 *
 * The specs talk to the RUNNING platform (the BFF in front of the five
 * services), not to a harness double. Two deliberate choices:
 *
 * 1. Routes are resolved from the live `/openapi.json` instead of hard-coded.
 *    The contract declares paths through builders (`.path('/trigger')`,
 *    `p\`${p('id')}/rollback\``) and mounts namespaces under prefixes, so a
 *    literal path in a spec is a second copy of that rule and goes stale the
 *    first time a prefix moves. `endpoint()` matches by method + suffix and
 *    prints the candidates when nothing matches, which turns a drift into a
 *    readable failure instead of a bare 404.
 * 2. Sessions are real cookies from a real sign-in, the same call the browser
 *    makes. No session forging, no `x-test-user` header.
 */
import { E2E_API_URL } from './stack'

export interface Endpoint {
    method: string
    path: string
    operationId: string
}

/** `cookie` values to replay on the next call; the client is stateful on purpose. */
export interface Session {
    cookie: string
    userId?: string
}

interface OpenApiDocument {
    paths: Record<string, Record<string, { operationId?: string }>>
}

const trimSlash = (value: string): string => value.replace(/\/+$/, '')

export function apiURL(): string {
    return trimSlash(E2E_API_URL)
}

export async function signIn(
    email: string,
    password: string
): Promise<Session> {
    const response = await fetch(`${apiURL()}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: apiURL() },
        body: JSON.stringify({ email, password }),
    })
    if (!response.ok) {
        throw new Error(
            `sign-in failed for ${email}: HTTP ${String(response.status)} ${await response.text()}`
        )
    }
    const cookies = response.headers.getSetCookie()
    if (cookies.length === 0) {
        throw new Error(`sign-in for ${email} set no cookie`)
    }
    const body = (await response.json().catch(() => ({}))) as {
        user?: { id?: string }
    }
    return {
        cookie: cookies.map((entry) => entry.split(';')[0]).join('; '),
        userId: body.user?.id,
    }
}

/** Sign-up is closed in production config; a 4xx here is the expected answer. */
export async function signUp(
    email: string,
    password: string,
    name = 'E2E User'
): Promise<Response> {
    return fetch(`${apiURL()}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: apiURL() },
        body: JSON.stringify({ email, password, name }),
    })
}

let cache: Endpoint[] | undefined

export async function endpoints(): Promise<Endpoint[]> {
    if (cache !== undefined) return cache
    const response = await fetch(`${apiURL()}/openapi.json`)
    if (!response.ok) {
        throw new Error(
            `GET /openapi.json -> HTTP ${String(response.status)}; the BFF must be up for the journey specs`
        )
    }
    const document = (await response.json()) as OpenApiDocument
    cache = Object.entries(document.paths).flatMap(([path, operations]) =>
        Object.entries(operations).map(([method, operation]) => ({
            method: method.toUpperCase(),
            path,
            operationId: operation.operationId ?? `${method} ${path}`,
        }))
    )
    return cache
}

/**
 * Resolve one operation by method and path suffix.
 *
 * `pattern` is matched against the concrete path (`/deployments/{id}/rollback`
 * style templates are what the document contains, so anchor on the literal
 * tail: `/rollback$`).
 */
export async function endpoint(
    method: string,
    pattern: RegExp
): Promise<Endpoint> {
    const all = await endpoints()
    const matches = all.filter(
        (entry) =>
            entry.method === method.toUpperCase() && pattern.test(entry.path)
    )
    const [match, ...rest] = matches
    if (match !== undefined && rest.length === 0) return match
    if (matches.length > 1) {
        throw new Error(
            `${method} ${String(pattern)} is ambiguous: ${matches.map((entry) => entry.path).join(', ')}`
        )
    }
    const sameMethod = all.filter(
        (entry) => entry.method === method.toUpperCase()
    )
    throw new Error(
        `No ${method} route matching ${String(pattern)}. ${String(sameMethod.length)} ${method.toUpperCase()} routes are mounted:\n` +
            sameMethod
                .map((entry) => `  ${entry.path}  (${entry.operationId})`)
                .join('\n')
    )
}

export interface CallOptions {
    session?: Session
    params?: Record<string, string | number>
    query?: Record<string, string | number | boolean | undefined>
    body?: unknown
    /** Extra headers, e.g. a webhook signature. */
    headers?: Record<string, string>
}

export interface CallResult<T = unknown> {
    status: number
    headers: Headers
    body: T
}

function fillPath(
    path: string,
    params: Record<string, string | number>
): string {
    return path.replaceAll(/\{([^}]+)\}/g, (_, key: string) => {
        const value = params[key]
        if (value === undefined) {
            throw new Error(`Missing path parameter "${key}" for ${path}`)
        }
        return encodeURIComponent(String(value))
    })
}

/**
 * Call a mounted operation. `pattern` is the same suffix rule as `endpoint`,
 * so a spec never repeats a literal route.
 */
export async function call<T = unknown>(
    method: string,
    pattern: RegExp,
    options: CallOptions = {}
): Promise<CallResult<T>> {
    const route = await endpoint(method, pattern)
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(options.query ?? {})) {
        if (value !== undefined) query.set(key, String(value))
    }
    const path = fillPath(route.path, options.params ?? {})
    const url = `${apiURL()}${path}${query.size > 0 ? `?${query.toString()}` : ''}`
    const headers: Record<string, string> = { ...options.headers }
    if (options.body !== undefined) headers['content-type'] = 'application/json'
    if (options.session !== undefined) headers.cookie = options.session.cookie

    const response = await fetch(url, {
        method: route.method,
        headers,
        body:
            options.body === undefined
                ? undefined
                : JSON.stringify(options.body),
    })
    const text = await response.text()
    const body = text.length > 0 ? (JSON.parse(text) as T) : (undefined as T)
    return { status: response.status, headers: response.headers, body }
}

/** Same as `call`, but fails with the response body attached when the status is unexpected. */
export async function expectCall<T = unknown>(
    method: string,
    pattern: RegExp,
    expected: number | number[],
    options: CallOptions = {}
): Promise<T> {
    const result = await call<T>(method, pattern, options)
    const allowed = Array.isArray(expected) ? expected : [expected]
    if (!allowed.includes(result.status)) {
        throw new Error(
            `${method} ${String(pattern)} -> HTTP ${String(result.status)} (expected ${allowed.join('/')}): ${JSON.stringify(result.body)}`
        )
    }
    return result.body
}
