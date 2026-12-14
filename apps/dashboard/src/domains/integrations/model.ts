import type {
    IntegrationChannelAttempt,
    IntegrationChannelKind,
} from '@deployer/bff-contracts'

/**
 * The pure parts of the integrations screens: wording, parsing and the few rules a screen needs.
 * No React, no `next/*`, so each can be tested on its own.
 */

/**
 * Was this failure a 401/403 refusal? A refusal is not an outage and must not
 * be rendered as "not checked" or as an empty list.
 */
export function isAccessDenied(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    const denied = (value: unknown): boolean =>
        value === 401 ||
        value === 403 ||
        value === 'UNAUTHORIZED' ||
        value === 'FORBIDDEN'
    return (
        denied(candidate.code) ||
        denied(candidate.status) ||
        denied(candidate.data?.status) ||
        denied(candidate.data?.code)
    )
}

/** The operator's word for each channel kind. */
export const CHANNEL_KIND_LABEL: Record<IntegrationChannelKind, string> = {
    slack: 'Slack',
    discord: 'Discord',
    webhook: 'Webhook',
    push: 'Web push',
    email: 'Email',
    ntfy: 'ntfy',
    gotify: 'Gotify',
    pushover: 'Pushover',
    mattermost: 'Mattermost',
    teams: 'Microsoft Teams',
    lark: 'Lark',
    resend: 'Resend',
    apprise: 'Apprise',
}

/** Kinds whose adapter posts to an operator-supplied target URL. */
const URL_KINDS: ReadonlySet<IntegrationChannelKind> = new Set([
    'slack',
    'discord',
    'webhook',
    'ntfy',
    'gotify',
    'mattermost',
    'teams',
    'lark',
    'apprise',
])

/**
 * Does a row's status match the search needle? "active" must not match an
 * inactive row just because the word contains it.
 */
export function matchesActiveWord(active: boolean, needle: string): boolean {
    if (needle === '') return true
    const word = active ? 'active' : 'inactive'
    return word.startsWith(needle)
}

export function requiresUrl(kind: IntegrationChannelKind): boolean {
    return URL_KINDS.has(kind)
}

/**
 * Account ids typed in one box: separated by commas, spaces or new lines, with
 * duplicates and blanks dropped.
 */
export function parseRecipients(text: string): string[] {
    const seen = new Set<string>()
    for (const part of text.split(/[\s,]+/)) {
        const id = part.trim()
        if (id !== '') seen.add(id)
    }
    return [...seen]
}

/**
 * Run an async worker over `items` with at most `limit` in flight.
 *
 * "Test all channels" used to await one test at a time, so a slow target made the
 * button wait N × the service deadline. Results stay in input order.
 */
export async function mapWithConcurrency<T, R>(
    items: readonly T[],
    limit: number,
    worker: (item: T) => Promise<R>
): Promise<R[]> {
    const results = new Array<R>(items.length)
    let next = 0
    const runners = Array.from(
        { length: Math.min(Math.max(1, Math.floor(limit)), items.length) },
        async () => {
            for (;;) {
                const index = next
                next += 1
                const item = items[index]
                if (item === undefined) return
                results[index] = await worker(item)
            }
        }
    )
    await Promise.all(runners)
    return results
}

/**
 * The events a channel receives after one box is ticked or cleared.
 *
 * The API cannot store "no events" (an empty filter means every event), so the last
 * ticked box cannot be cleared: the list is returned unchanged.
 */
export function toggleEvent(
    chosen: readonly string[],
    type: string,
    on: boolean
): string[] {
    if (on) return chosen.includes(type) ? [...chosen] : [...chosen, type]
    if (!chosen.includes(type)) return [...chosen]
    if (chosen.length === 1) return [...chosen]
    return chosen.filter((entry) => entry !== type)
}

/** "Every event", or "3 of 9 events". */
export function describeEvents(
    allEvents: boolean,
    received: number,
    switchable: number
): string {
    if (allEvents) return 'Every event'
    return `${String(received)} of ${String(switchable)} events`
}

export type AttemptTone = 'live' | 'fault' | 'idle'

/** An attempt as a tone and a word: delivered, failed or suppressed. */
export function attemptMark(
    attempt: Pick<IntegrationChannelAttempt, 'status' | 'kind'>
): {
    tone: AttemptTone
    word: string
} {
    if (attempt.status === 'delivered') {
        return {
            tone: 'live',
            word: attempt.kind === 'test' ? 'Test delivered' : 'Delivered',
        }
    }
    if (attempt.status === 'failed') {
        return {
            tone: 'fault',
            word: attempt.kind === 'test' ? 'Test failed' : 'Failed',
        }
    }
    return { tone: 'idle', word: 'Suppressed' }
}

/** "HTTP 200", or null when the target never answered. */
export function httpLabel(statusCode: number | null): string | null {
    return statusCode === null ? null : `HTTP ${String(statusCode)}`
}

/** A browser name from its user agent. Edge and Chrome both say "Chrome", so Edge is asked first. */
export function browserName(userAgent: string | null): string {
    if (userAgent === null) return 'Unknown browser'
    if (userAgent.includes('Edg/')) return 'Edge'
    if (userAgent.includes('Firefox')) return 'Firefox'
    if (userAgent.includes('Chrome')) return 'Chrome'
    if (userAgent.includes('Safari')) return 'Safari'
    return 'Unknown browser'
}

/** The VAPID key as the push API wants it: URL-safe base64 turned into bytes. */
export function urlBase64ToBytes(value: string): Uint8Array {
    const padded = value + '='.repeat((4 - (value.length % 4)) % 4)
    const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = new Uint8Array(raw.length)
    for (let index = 0; index < raw.length; index += 1) {
        bytes[index] = raw.charCodeAt(index)
    }
    return bytes
}

/** The page GitHub sends the browser back to after it creates an app. */
export function githubCallbackUrl(origin: string): string {
    return `${origin.replace(/\/+$/, '')}/settings/integrations/github/callback`
}

/** An address that is https, which is all a channel target may be. */
export function isHttpsUrl(value: string): boolean {
    try {
        return new URL(value).protocol === 'https:'
    } catch {
        return false
    }
}
