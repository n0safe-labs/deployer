import type { AiCallableConfig } from './ai.config'
import type { AiBuiltPrompt } from './ai.prompt'

/**
 * The three provider adapters, as pure request builders and response parsers.
 *
 * ── WHY PURE ──────────────────────────────────────────────────────────────
 * The wire shape is the part of a provider integration that changes: a new
 * field name, a different usage key, a different refusal marker. Keeping the
 * mapping pure lets every adapter be tested against a recorded body without a
 * network, and keeps the one place that performs I/O (`ai.transport.ts`) tiny.
 *
 * ── WHY FAILURES ARE STRUCTURAL ───────────────────────────────────────────
 * A provider's error body can repeat the request (including a key) or contain
 * HTML. Nothing from the body crosses this boundary: the result names the
 * failure kind and an HTTP status, never the provider's text or headers.
 *
 * ── WHY ANTHROPIC'S BASE URL IS TOLERATED BOTH WAYS ───────────────────────
 * Its public root is `https://api.anthropic.com` and the endpoint is
 * `/v1/messages`, but an operator pointing at a gateway often sets the base to
 * `…/v1` because that is how OpenAI-compatible gateways are configured. Both
 * spellings must work, so the builder appends `/v1` only when it is absent.
 */

export type AiHttpRequest = {
    readonly url: string
    readonly headers: Readonly<Record<string, string>>
    readonly body: string
    readonly timeoutMs: number
}

export type AiProviderUsage = {
    /** Null when the provider reported no usage, never 0 as a stand-in. */
    readonly inputTokens: number | null
    readonly outputTokens: number | null
}

export type AiProviderAnswer = {
    readonly text: string
    readonly usage: AiProviderUsage
    /** The provider's stop/finish reason, for the ledger's refusal code. */
    readonly finishReason: string | null
}

/** `refused` is a deliberate provider refusal (a content filter), not a transport error. */
export type AiProviderFailureKind = 'http' | 'malformed' | 'empty' | 'refused'

export type AiProviderFailure = {
    readonly ok: false
    readonly kind: AiProviderFailureKind
    /** The HTTP status when one was received. */
    readonly status: number | null
    /** A machine-safe detail such as `http_502`, never provider text. */
    readonly detail: string
}

export type AiProviderResult =
    { readonly ok: true; readonly answer: AiProviderAnswer } | AiProviderFailure

const ANTHROPIC_VERSION = '2023-06-01'

const tokensOf = (value: unknown): number | null => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        return null
    }
    return Math.trunc(value)
}

const recordOf = (value: unknown): Record<string, unknown> | null =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null

/** OpenAI's `content` may be a string or an array of text parts. */
function openAiTextOf(content: unknown): string {
    if (typeof content === 'string') return content
    if (!Array.isArray(content)) return ''
    return content
        .map((part) => {
            const record = recordOf(part)
            const text = record?.text
            return typeof text === 'string' ? text : ''
        })
        .join('')
}

/** Anthropic's content is always an array of typed blocks. */
function anthropicTextOf(content: unknown): string {
    if (!Array.isArray(content)) return ''
    return content
        .map((part) => {
            const record = recordOf(part)
            if (record?.type !== 'text') return ''
            const text = record.text
            return typeof text === 'string' ? text : ''
        })
        .join('')
}

function anthropicEndpoint(baseUrl: string): string {
    return baseUrl.endsWith('/v1')
        ? `${baseUrl}/messages`
        : `${baseUrl}/v1/messages`
}

/**
 * Build the one HTTP request an adapter sends.
 *
 * The key is only ever in a header, never in the body: a request body is the
 * part that gets logged by proxies and captured in traces.
 */
export function buildAiProviderRequest(
    config: AiCallableConfig,
    prompt: Pick<AiBuiltPrompt, 'system' | 'user'>
): AiHttpRequest {
    if (config.provider === 'anthropic') {
        return {
            url: anthropicEndpoint(config.baseUrl),
            headers: {
                'content-type': 'application/json',
                'anthropic-version': ANTHROPIC_VERSION,
                ...(config.apiKey === null
                    ? {}
                    : { 'x-api-key': config.apiKey }),
            },
            body: JSON.stringify({
                model: config.model,
                max_tokens: config.maxOutputTokens,
                temperature: 0,
                system: prompt.system,
                messages: [{ role: 'user', content: prompt.user }],
            }),
            timeoutMs: config.timeoutMs,
        }
    }

    // `openai` and `local` share the OpenAI chat-completions shape; the local
    // server is the same protocol without a key.
    return {
        url: `${config.baseUrl}/chat/completions`,
        headers: {
            'content-type': 'application/json',
            ...(config.apiKey === null
                ? {}
                : { authorization: `Bearer ${config.apiKey}` }),
        },
        body: JSON.stringify({
            model: config.model,
            max_tokens: config.maxOutputTokens,
            temperature: 0,
            stream: false,
            messages: [
                { role: 'system', content: prompt.system },
                { role: 'user', content: prompt.user },
            ],
        }),
        timeoutMs: config.timeoutMs,
    }
}

function parseOpenAiBody(body: Record<string, unknown>): AiProviderResult {
    const choices = body.choices
    const choice = Array.isArray(choices) ? recordOf(choices[0]) : null
    const message = recordOf(choice?.message)
    const text = openAiTextOf(message?.content).trim()
    const finishReason =
        typeof choice?.finish_reason === 'string' ? choice.finish_reason : null
    const usage = recordOf(body.usage)

    if (finishReason === 'content_filter') {
        return {
            ok: false,
            kind: 'refused',
            status: 200,
            detail: 'provider_refusal',
        }
    }
    if (text === '') {
        return { ok: false, kind: 'empty', status: 200, detail: 'empty_answer' }
    }
    return {
        ok: true,
        answer: {
            text,
            usage: {
                inputTokens: tokensOf(usage?.prompt_tokens),
                outputTokens: tokensOf(usage?.completion_tokens),
            },
            finishReason,
        },
    }
}

function parseAnthropicBody(body: Record<string, unknown>): AiProviderResult {
    const text = anthropicTextOf(body.content).trim()
    const stopReason =
        typeof body.stop_reason === 'string' ? body.stop_reason : null
    const usage = recordOf(body.usage)

    if (stopReason === 'refusal') {
        return {
            ok: false,
            kind: 'refused',
            status: 200,
            detail: 'provider_refusal',
        }
    }
    if (text === '') {
        return { ok: false, kind: 'empty', status: 200, detail: 'empty_answer' }
    }
    return {
        ok: true,
        answer: {
            text,
            usage: {
                inputTokens: tokensOf(usage?.input_tokens),
                outputTokens: tokensOf(usage?.output_tokens),
            },
            finishReason: stopReason,
        },
    }
}

/**
 * Map one response to an answer or a structural failure.
 *
 * The body text is parsed and discarded; only the answer text, the usage
 * numbers and a safe stop reason leave this function.
 */
export function parseAiProviderResponse(
    config: AiCallableConfig,
    status: number,
    bodyText: string
): AiProviderResult {
    if (status < 200 || status >= 300) {
        return {
            ok: false,
            kind: 'http',
            status,
            detail: `http_${String(status)}`,
        }
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(bodyText)
    } catch {
        return {
            ok: false,
            kind: 'malformed',
            status,
            detail: 'malformed_response',
        }
    }
    const body = recordOf(parsed)
    if (body === null) {
        return {
            ok: false,
            kind: 'malformed',
            status,
            detail: 'malformed_response',
        }
    }

    return config.provider === 'anthropic'
        ? parseAnthropicBody(body)
        : parseOpenAiBody(body)
}
