/**
 * Hosted pairing identity, read once from the URL fragment.
 *
 * The CLI prints `#s=<sessionId>&pair=<claimToken>&fp=<fingerprint>`. The
 * fragment is never sent to a server; this module reads it, keeps it in memory,
 * and strips it from the address bar so it cannot leak through screenshots,
 * bookmarks, `Referer` or history.
 */
import { nonEmptyString } from '@n0safe-labs/type-guards'

export interface SetupPairingFragment {
    readonly sessionId: string
    readonly claim: string | null
    readonly fingerprint: string | null
}

let held: SetupPairingFragment | null = null
let read = false

const nonEmpty = (value: string | null): string | null =>
    nonEmptyString(value)

/** Read the fragment once. Subsequent calls return the in-memory identity. */
export function readSetupPairingFragment(): SetupPairingFragment | null {
    if (read) return held
    read = true
    if (typeof window === 'undefined') return null

    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const sessionId = nonEmpty(params.get('s'))
    if (sessionId === null) return null

    held = {
        sessionId,
        claim: nonEmpty(params.get('pair')),
        fingerprint: nonEmpty(params.get('fp')),
    }

    try {
        const url = new URL(window.location.href)
        url.hash = ''
        window.history.replaceState(
            null,
            '',
            `${url.pathname}${url.search}${url.hash}`
        )
    } catch {
        // No history API: the fragment remains. The identity is still held.
    }

    return held
}

/** The in-memory pair identity, or null when this is not a hosted session. */
export function getHeldPairingFragment(): SetupPairingFragment | null {
    return read ? held : readSetupPairingFragment()
}

function decode(value: string | null): string | null {
    const nonEmptyValue = nonEmpty(value)
    if (nonEmptyValue === null) return null
    try {
        return decodeURIComponent(nonEmptyValue)
    } catch {
        return nonEmptyValue
    }
}

/**
 * The relay session id carried by the hosted link's path (`/s/<id>`) or
 * query. It survives a lost fragment, so the code-entry fallback can call
 * `session.describe` without asking the operator for the id again.
 */
export function readSetupSessionId(): string | null {
    if (typeof window === 'undefined') return null

    const path = /\/s\/([^/?#]+)/.exec(window.location.pathname)
    const fromPath = decode(path?.[1] ?? null)
    if (fromPath !== null) return fromPath

    const params = new URLSearchParams(window.location.search)
    return (
        decode(params.get('s')) ??
        decode(params.get('session')) ??
        decode(params.get('sessionId'))
    )
}
