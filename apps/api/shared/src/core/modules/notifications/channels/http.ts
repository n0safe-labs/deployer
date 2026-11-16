import { assertSafeNotificationUrl, type TargetGuardOptions } from '../ssrf'

/** A short-lived JSON POST with every SSRF and resource-abuse guard in one place. */
export type PostResult = {
    readonly delivered: boolean
    readonly statusCode?: number
    readonly error?: string
}

const TIMEOUT_MS = 10_000
/** A notification is a few hundred bytes; a target may not stream a large body back at us. */
const MAX_RESPONSE_BYTES = 16_384

async function readCapped(response: Response): Promise<string> {
    const body = response.body
    if (body === null) return ''
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let bytes = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            const remaining = MAX_RESPONSE_BYTES - bytes
            if (remaining <= 0) break
            chunks.push(value.subarray(0, remaining))
            bytes += Math.min(value.byteLength, remaining)
        }
    } finally {
        await reader.cancel().catch(() => undefined)
    }
    return new TextDecoder().decode(
        chunks.reduce((all, chunk) => {
            const merged = new Uint8Array(all.length + chunk.length)
            merged.set(all)
            merged.set(chunk, all.length)
            return merged
        }, new Uint8Array())
    )
}

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/**
 * POST JSON to a validated target.
 *
 * Failures are RETURNED, not thrown: a channel that answers 500 or a host that does
 * not resolve is a delivery outcome the dispatcher records and retries through the
 * outbox, not a defect that should escape the consumer.
 */
export async function postJson(
    url: string,
    payload: unknown,
    headers: Record<string, string> = {},
    options: TargetGuardOptions = {}
): Promise<PostResult> {
    try {
        await assertSafeNotificationUrl(url, options)
    } catch (error) {
        return { delivered: false, error: describe(error) }
    }

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'user-agent': 'deployer-notifications/1',
                ...headers,
            },
            body: JSON.stringify(payload),
            // A redirect is an SSRF bypass: the second hop was never validated.
            redirect: 'manual',
            signal: AbortSignal.timeout(TIMEOUT_MS),
        })

        if (response.status >= 300 && response.status < 400)
            return {
                delivered: false,
                statusCode: response.status,
                error: 'redirect refused',
            }

        const body = await readCapped(response)
        if (response.ok) return { delivered: true, statusCode: response.status }
        return {
            delivered: false,
            statusCode: response.status,
            error: `HTTP ${String(response.status)}${
                body.length > 0 ? `: ${body.slice(0, 200)}` : ''
            }`,
        }
    } catch (error) {
        return { delivered: false, error: describe(error) }
    }
}
