import type { Auth } from '../../../../../auth'
import type { UserSession } from '../auth-utils/auth-utils'

/**
 * Better Auth's three answer shapes, read as one session or null.
 *
 * `getSession` may hand back a wrapped `{ response }`, a bare `Response`, or
 * the session itself. A non-ok `Response` is "no session", never an error.
 */
export async function readBetterAuthSession(
    auth: Auth,
    headers: Headers
): Promise<UserSession | null> {
    const raw: unknown = await auth.api.getSession({
        headers,
        asResponse: false,
    })
    if (raw === null || typeof raw !== 'object') return null

    const response =
        raw instanceof Response
            ? raw
            : 'response' in raw && raw.response instanceof Response
              ? raw.response
              : null
    if (response !== null) {
        return response.ok
            ? ((await response.json().catch(() => null)) as UserSession | null)
            : null
    }
    return 'session' in raw && 'user' in raw ? (raw as UserSession) : null
}
