/**
 * The session's active organization, stored where the BFF reads it.
 *
 * The `deployer.organization` cookie is not a UI preference: the BFF forwards it to every
 * service as `x-organization-id`, and each repository filters by that tenant. Keeping the
 * selection only in localStorage would leave every request on the default organization, so the
 * cookie is the source of truth and the query cache follows it.
 *
 * `SameSite=Lax` is deliberate: the cookie has to survive a top-level navigation (an invitation
 * link, a bookmark) and is only meaningful to this origin.
 */
export const ACTIVE_ORGANIZATION_COOKIE = 'deployer.organization'

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365

function currentDocument(): Document | null {
    return typeof document === 'undefined' ? null : document
}

/** The organization id the browser is currently sending, or `null` when none is selected. */
export function readActiveOrganizationCookie(): string | null {
    const doc = currentDocument()
    if (doc === null) return null
    const prefix = `${ACTIVE_ORGANIZATION_COOKIE}=`
    for (const part of doc.cookie.split(';')) {
        const entry = part.trim()
        if (!entry.startsWith(prefix)) continue
        const raw = entry.slice(prefix.length)
        try {
            return decodeURIComponent(raw) || null
        } catch {
            // A malformed escape is still the value the browser sent; the id is opaque text.
            return raw || null
        }
    }
    return null
}

/**
 * Select `organizationId` for every request the BFF serves.
 *
 * One year, path `/`, `SameSite=Lax`. The value is an opaque id; the BFF validates its shape and
 * identity validates membership before any organization data is returned.
 */
export function writeActiveOrganizationCookie(organizationId: string): void {
    const doc = currentDocument()
    if (doc === null || organizationId === '') return
    doc.cookie = `${ACTIVE_ORGANIZATION_COOKIE}=${encodeURIComponent(organizationId)}; Path=/; Max-Age=${String(ONE_YEAR_SECONDS)}; SameSite=Lax`
}

/** Forget the selection, so the next request falls back to the server's default organization. */
export function clearActiveOrganizationCookie(): void {
    const doc = currentDocument()
    if (doc === null) return
    doc.cookie = `${ACTIVE_ORGANIZATION_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`
}
