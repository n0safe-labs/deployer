import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const BEARER = /^Bearer\s+(.+)$/i

/** `dcli_<43 base64url chars>`: 256 bits, one session, one active tunnel. */
export function mintTunnelCredential(): string {
    return `dcli_${randomBytes(32).toString('base64url')}`
}

/** 256-bit opaque browser ticket. The relay stores only its HMAC. */
export function mintBrowserTicket(): string {
    return randomBytes(32).toString('base64url')
}

/**
 * The only form in which a credential, cookie or claim commitment is stored.
 * A store dump without the pepper cannot recover or verify a credential.
 */
export function hashSecret(pepper: string, value: string): string {
    return createHmac('sha256', pepper).update(value).digest('base64url')
}

/** Constant-time comparison for two HMAC strings of the same length. */
export function hashesMatch(left: string, right: string): boolean {
    const a = Buffer.from(left)
    const b = Buffer.from(right)
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
}

/** Read one cookie from the raw `Cookie` header. */
export function readCookie(
    header: string | string[] | undefined,
    name: string
): string | undefined {
    const raw = Array.isArray(header) ? header.join('; ') : header
    if (raw === undefined) return undefined
    for (const part of raw.split(';')) {
        const separator = part.indexOf('=')
        if (separator === -1) continue
        if (part.slice(0, separator).trim() !== name) continue
        return part.slice(separator + 1).trim()
    }
    return undefined
}

/** Extract a bearer credential. Never accepts a query parameter. */
export function readBearer(
    header: string | string[] | undefined
): string | undefined {
    const raw = Array.isArray(header) ? header[0] : header
    if (raw === undefined) return undefined
    return BEARER.exec(raw.trim())?.[1]
}

/**
 * The `__Host-` cookie. `Secure`, `Path=/`, no `Domain`; the browser cannot
 * set it from JavaScript (HttpOnly) and it is scoped to this origin.
 */
export function browserCookie(
    name: string,
    ticket: string,
    maxAgeSeconds: number
): string {
    return [
        `${name}=${ticket}`,
        'Path=/',
        'HttpOnly',
        'Secure',
        'SameSite=Lax',
        `Max-Age=${String(Math.max(0, Math.floor(maxAgeSeconds)))}`,
    ].join('; ')
}
