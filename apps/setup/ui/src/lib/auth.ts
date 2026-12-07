/**
 * Local-mode sign-in at the end of setup.
 *
 * The local host serves the same-origin `/api/auth/*` proxy, so the Better Auth
 * session cookie is first-party on the setup host and remains valid on the
 * dashboard's host after the handover. Hosted mode must NOT call this: it has
 * no auth proxy and cannot write a cookie for the platform's domain.
 *
 * Raw fetch is deliberate and narrow: this is a Better Auth endpoint with no
 * platform contract. The request carries the password the operator typed into
 * this tab; it is never persisted.
 */
export async function signInWithEmail(
    authProxy: string,
    identity: { email: string; password: string }
): Promise<void> {
    const base = authProxy.replace(/\/$/, '')
    const response = await fetch(`${base}/sign-in/email`, {
        method: 'POST',
        headers: {
            accept: 'application/json',
            'content-type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(identity),
    })
    if (response.ok) return
    const body: unknown = await response.json().catch(() => null)
    const message =
        typeof body === 'object' &&
        body !== null &&
        typeof (body as { message?: unknown }).message === 'string'
            ? (body as { message: string }).message
            : `Sign-in answered HTTP ${String(response.status)}`
    throw new Error(message)
}
