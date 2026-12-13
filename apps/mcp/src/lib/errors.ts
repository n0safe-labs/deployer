import { redactSecrets, safeMessage } from './redact'

export type BffErrorKind = 'http' | 'network' | 'timeout' | 'invalid-response'

/**
 * A failed upstream request. The message is already safe to show: it never
 * carries the token, the Authorization header or the raw upstream body.
 */
export class BffError extends Error {
    constructor(
        readonly kind: BffErrorKind,
        message: string,
        readonly status?: number,
        readonly upstreamMessage?: string
    ) {
        super(message)
        this.name = 'BffError'
    }
}

/** The status-dependent sentence, before any upstream detail is considered. */
export function describeBffError(error: BffError): string {
    if (error.kind === 'network') {
        return 'Could not reach the Deployer API. Check DEPLOYER_API_URL and that the BFF is running.'
    }
    if (error.kind === 'timeout') {
        return 'The Deployer API did not answer before the timeout.'
    }
    if (error.kind === 'invalid-response') {
        return 'The Deployer API returned a response this server could not read.'
    }

    const status = error.status ?? 0
    if (status === 401) {
        return 'The Deployer API rejected the credential (401). Check DEPLOYER_API_TOKEN.'
    }
    if (status === 403) {
        return 'The Deployer API refused this request (403): the token lacks access to that resource or action.'
    }
    if (status === 404) {
        return 'The Deployer API has no such resource (404). The id may be wrong, or the token may not be allowed to see it.'
    }
    if (status === 409) {
        return 'The Deployer API reported a conflict (409): the resource changed or the action is not allowed in its current state. Re-read it and try again.'
    }
    if (status === 429) {
        return 'The Deployer API is rate-limiting requests (429). Wait and try again.'
    }
    if (status >= 500) {
        return `The Deployer API failed (${String(status)}). Try again; if it persists, check the API's logs.`
    }
    if (error.upstreamMessage !== undefined) {
        return `The Deployer API refused the request (${String(status)}): ${error.upstreamMessage}`
    }
    return `The Deployer API refused the request (${String(status)}).`
}

/** A JSON message field, redacted and bounded. The body itself is never echoed. */
export function messageFromBody(body: unknown): string | null {
    if (typeof body !== 'object' || body === null) return null
    const record = body as Record<string, unknown>
    for (const key of ['message', 'error', 'reason']) {
        const value = record[key]
        const message = safeMessage(value)
        if (message !== null) return message
        if (typeof value === 'object' && value !== null) {
            const nested = safeMessage(
                (value as Record<string, unknown>).message
            )
            if (nested !== null) return nested
        }
    }
    return null
}

export function redactForOutput(value: string): string {
    return redactSecrets(value)
}
