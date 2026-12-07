import { normaliseOrigin } from './credential-store'

export type AuthHttpResult = {
    readonly ok: boolean
    readonly status: number
}

export type AuthSession = {
    readonly ok: boolean
    readonly status: number
    readonly user?: {
        readonly id: string
        readonly email: string
        readonly name?: string
    }
    readonly expiresAt?: string
}

/**
 * The ONLY raw `fetch` surface in the CLI.
 *
 * Better Auth owns device approval, session introspection and revocation;
 * those endpoints have no platform oRPC contract, and wrapping them would
 * duplicate the auth stack.
 */
export async function signOut(
    apiUrl: string,
    token: string,
    fetchImpl: typeof fetch = fetch
): Promise<AuthHttpResult> {
    return postAuth(apiUrl, '/api/auth/sign-out', token, fetchImpl)
}

export async function revokeSessions(
    apiUrl: string,
    token: string,
    fetchImpl: typeof fetch = fetch
): Promise<AuthHttpResult> {
    return postAuth(apiUrl, '/api/auth/revoke-sessions', token, fetchImpl)
}

export async function getSession(
    apiUrl: string,
    token: string,
    fetchImpl: typeof fetch = fetch
): Promise<AuthSession> {
    const origin = normaliseOrigin(apiUrl)
    const response = await fetchImpl(`${origin}/api/auth/get-session`, {
        headers: {
            accept: 'application/json',
            authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
        return { ok: false, status: response.status }
    }
    const body: unknown = await response.json().catch(() => null)
    if (typeof body !== 'object' || body === null) {
        return { ok: true, status: response.status }
    }
    const record = body as {
        readonly user?: {
            readonly id?: unknown
            readonly email?: unknown
            readonly name?: unknown
        }
        readonly session?: { readonly expiresAt?: unknown }
    }
    if (
        typeof record.user?.id !== 'string' ||
        typeof record.user.email !== 'string'
    ) {
        return { ok: true, status: response.status }
    }
    return {
        ok: true,
        status: response.status,
        user: {
            id: record.user.id,
            email: record.user.email,
            ...(typeof record.user.name === 'string'
                ? { name: record.user.name }
                : {}),
        },
        ...(typeof record.session?.expiresAt === 'string'
            ? { expiresAt: record.session.expiresAt }
            : {}),
    }
}

async function postAuth(
    apiUrl: string,
    path: string,
    token: string,
    fetchImpl: typeof fetch
): Promise<AuthHttpResult> {
    const origin = normaliseOrigin(apiUrl)
    const response = await fetchImpl(`${origin}${path}`, {
        method: 'POST',
        headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            authorization: `Bearer ${token}`,
        },
        body: '{}',
        signal: AbortSignal.timeout(10_000),
    })
    return { ok: response.ok, status: response.status }
}
