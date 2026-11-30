/**
 * Sample data for the Access screens whose backend does not exist yet: multi-factor status and
 * last activity (the people list has neither), key usage, sign-in history, project access
 * requests. Deterministic, so a preview never contradicts itself between renders.
 *
 * Swap-to-real: each function here is read by exactly one hook in `./hooks.ts`; replace that
 * hook's body with the procedure and nothing in the screens changes.
 */

import { hexId, int, pick, rng, series } from '@/mocks/random'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** A stable "now" for sample timestamps, so relative times do not jump on every render. */
function anchor(): number {
    return Math.floor(Date.now() / HOUR_MS) * HOUR_MS
}

// ── People: last activity and multi-factor status ────────────────────────────

export interface PersonSecurity {
    lastActiveAt: string
    mfa: boolean
}

/** Sample last-active time and multi-factor status. The person looking is always active, with MFA. */
export function personSecurity(id: string, isYou: boolean): PersonSecurity {
    const now = anchor()
    if (isYou) return { lastActiveAt: new Date(now).toISOString(), mfa: true }
    const random = rng(`security:${id}`)
    const skew = random() ** 2
    const days = Math.floor(skew * 150)
    return {
        lastActiveAt: new Date(now - days * DAY_MS - int(random, 0, 20) * HOUR_MS).toISOString(),
        mfa: random() < 0.7,
    }
}

// ── API keys ─────────────────────────────────────────────────────────────────

/** Requests per day for the last 14 days; flat zero for a key that was never used. */
export function keyUsage(keyId: string, lastUsedAt: string | null): number[] {
    if (lastUsedAt === null) return Array.from({ length: 14 }, () => 0)
    return series(`usage:${keyId}`, 14, { base: 40, swing: 25, jitter: 12, min: 0 }).map(
        Math.round
    )
}

/** A sample replacement secret for a rotated key. */
export function sampleSecret(seed: string): string {
    return `dpl_${hexId(seed, 40)}`
}

// ── Sign-in history ──────────────────────────────────────────────────────────

export interface LoginEvent {
    id: string
    at: string
    outcome: 'success' | 'failed'
    method: 'Passkey' | 'Password' | 'Password and code'
    address: string
    device: string
}

const DEVICES = ['Chrome on Linux', 'Firefox on macOS', 'Safari on iOS', 'Edge on Windows']

export function loginHistory(userId: string): LoginEvent[] {
    const random = rng(`logins:${userId}`)
    let at = anchor() - int(random, 1, 6) * HOUR_MS
    const events: LoginEvent[] = []
    for (let index = 0; index < 8; index += 1) {
        const failed = random() < 0.2
        events.push({
            id: `${userId}-${String(index)}`,
            at: new Date(at).toISOString(),
            outcome: failed ? 'failed' : 'success',
            method: pick(random, ['Passkey', 'Password', 'Password and code'] as const),
            address: `203.0.113.${String(int(random, 2, 250))}`,
            device: pick(random, DEVICES),
        })
        at -= int(random, 5, 70) * HOUR_MS
    }
    return events
}

// ── Project access requests ──────────────────────────────────────────────────

export type RequestedRole = 'maintainer' | 'deployer' | 'member'

export interface AccessRequest {
    id: string
    name: string
    email: string
    role: RequestedRole
    reason: string
    requestedAt: string
    status: 'pending' | 'approved' | 'declined'
    /** The role granted on approval. */
    grantedRole?: RequestedRole
}

const REQUESTERS: readonly { name: string; email: string; role: RequestedRole; reason: string }[] = [
    {
        name: 'Noor Haddad',
        email: 'noor.haddad@example.com',
        role: 'deployer',
        reason: 'I take over the Friday releases from next week.',
    },
    {
        name: 'Jules Marchetti',
        email: 'jules.marchetti@example.com',
        role: 'member',
        reason: 'I need to read the logs while I debug the checkout flow.',
    },
    {
        name: 'Priya Raman',
        email: 'priya.raman@example.com',
        role: 'maintainer',
        reason: 'I am the new on-call lead for this project.',
    },
]

export function seedAccessRequests(projectId: string): AccessRequest[] {
    const random = rng(`requests:${projectId}`)
    const count = int(random, 2, 3)
    const now = anchor()
    return REQUESTERS.slice(0, count).map((requester, index) => ({
        id: `req-${projectId}-${String(index)}`,
        ...requester,
        requestedAt: new Date(now - (index + 1) * int(random, 3, 30) * HOUR_MS).toISOString(),
        status: 'pending' as const,
    }))
}
