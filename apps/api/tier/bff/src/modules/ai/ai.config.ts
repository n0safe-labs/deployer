import type { AiProvider } from '@deployer/bff-contracts/modules/ai'

/**
 * The AI provider configuration, resolved from the environment ONCE per read.
 *
 * ── WHY THIS IS A PURE RESOLVER ────────────────────────────────────────────
 * "Is the assistant configured?" is the difference between a typed refusal and
 * a request to a provider that does not exist. The answer is a function of the
 * environment only, so it is testable without Nest, without a database and
 * without a network, and the module injects a narrow `get` rather than reading
 * the process environment in business code.
 *
 * ── WHY AN UNKNOWN PROVIDER IS A PROBLEM AND NOT A CRASH ───────────────────
 * A typo in `AI_PROVIDER` must make `ai.status` say what is wrong and
 * `ai.suggest` refuse with `AI_NOT_CONFIGURED`. The screen then offers the
 * manual path instead of a 500 it cannot explain. The problems list never
 * echoes a value: the key could be in it.
 *
 * ── WHY THE KEY IS REQUIRED FOR HOSTED PROVIDERS AND OPTIONAL FOR LOCAL ────
 * OpenAI and Anthropic reject an unauthenticated call, so a missing key is
 * misconfiguration. A local OpenAI-compatible server (Ollama, llama.cpp,
 * vLLM) usually has no key; requiring one would make the honest local lane
 * unusable. `AI_DISABLED=true` is parsed here as the deployment-level hard stop.
 */

/** The narrow environment read the resolver needs; the module binds it to `EnvService`. */
export type AiEnvSource = {
    readonly get: (key: string) => string | undefined
}

/** What the resolver knows, configured or not. The key is present here but never in a contract view. */
export type AiRuntimeConfig = {
    readonly provider: AiProvider | null
    readonly model: string | null
    readonly baseUrl: string | null
    /** The secret, server-side only. Never serialized into a status payload. */
    readonly apiKey: string | null
    readonly timeoutMs: number
    readonly maxOutputTokens: number
    readonly inputPer1mUsd: number | null
    readonly outputPer1mUsd: number | null
    /** `AI_DISABLED=true`: a hard stop that no runtime-control row can override. */
    readonly envDisabled: boolean
    /** Human-safe configuration problems; empty when the provider can be called. */
    readonly problems: readonly string[]
}

/** A config that can actually call a provider. */
export type AiCallableConfig = AiRuntimeConfig & {
    readonly provider: AiProvider
    readonly model: string
    readonly baseUrl: string
}

export const AI_DEFAULT_TIMEOUT_MS = 20_000
export const AI_DEFAULT_MAX_OUTPUT_TOKENS = 800
export const AI_MIN_TIMEOUT_MS = 1_000
export const AI_MAX_TIMEOUT_MS = 120_000
export const AI_MIN_OUTPUT_TOKENS = 1
export const AI_MAX_OUTPUT_TOKENS = 4_096

/** The public endpoints; a deployment only overrides them for a gateway or a proxy. */
const DEFAULT_BASE_URLS: Partial<Record<AiProvider, string>> = {
    openai: 'https://api.openai.com/v1',
    anthropic: 'https://api.anthropic.com',
}

const PROVIDERS: readonly AiProvider[] = ['openai', 'anthropic', 'local']

const trimmed = (value: string | undefined): string | null => {
    if (value === undefined) return null
    const text = value.trim()
    return text === '' ? null : text
}

/**
 * Parse a bounded integer.
 *
 * Returns the default when the variable is absent, and null when it is present
 * but invalid. The caller turns null into a named problem, so a typo is visible
 * instead of silently using a different timeout.
 */
function integerEnv(
    raw: string | null,
    fallback: number,
    min: number,
    max: number
): number | null {
    if (raw === null) return fallback
    const parsed = Number(raw)
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null
    return parsed
}

/** A price is optional; an unparsable one is treated as "not configured", never as zero. */
function priceEnv(raw: string | null): number | null {
    if (raw === null) return null
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed < 0) return null
    return parsed
}

/** `true`, `1` and `yes` are the documented spellings; anything else leaves the switch alone. */
function booleanEnv(raw: string | null): boolean {
    if (raw === null) return false
    const value = raw.trim().toLowerCase()
    return value === 'true' || value === '1' || value === 'yes'
}

function providerOf(raw: string | null): AiProvider | null {
    if (raw === null) return null
    const value = raw.trim().toLowerCase()
    return PROVIDERS.find((provider) => provider === value) ?? null
}

function baseUrlOf(provider: AiProvider, raw: string | null): string | null {
    const configured = raw ?? DEFAULT_BASE_URLS[provider] ?? null
    return configured === null ? null : configured.replace(/\/+$/, '')
}

/** Resolve every AI setting from the environment. Pure and total. */
export function resolveAiConfig(env: AiEnvSource): AiRuntimeConfig {
    const problems: string[] = []

    const rawProvider = trimmed(env.get('AI_PROVIDER'))
    const provider = providerOf(rawProvider)
    if (provider === null) {
        problems.push(
            rawProvider === null
                ? 'AI_PROVIDER is not set (expected openai, anthropic or local).'
                : 'AI_PROVIDER must be openai, anthropic or local.'
        )
    }

    const model = trimmed(env.get('AI_MODEL'))
    if (model === null) problems.push('AI_MODEL is required.')

    const baseUrl =
        provider === null
            ? null
            : baseUrlOf(provider, trimmed(env.get('AI_BASE_URL')))
    if (provider !== null && baseUrl === null) {
        problems.push('AI_BASE_URL is required for the local provider.')
    }

    const apiKey = trimmed(env.get('AI_API_KEY'))
    if (provider !== null && provider !== 'local' && apiKey === null) {
        problems.push(`AI_API_KEY is required for the ${provider} provider.`)
    }

    const timeoutMs = integerEnv(
        trimmed(env.get('AI_TIMEOUT_MS')),
        AI_DEFAULT_TIMEOUT_MS,
        AI_MIN_TIMEOUT_MS,
        AI_MAX_TIMEOUT_MS
    )
    if (timeoutMs === null) {
        problems.push(
            `AI_TIMEOUT_MS must be an integer between ${String(AI_MIN_TIMEOUT_MS)} and ${String(AI_MAX_TIMEOUT_MS)}.`
        )
    }

    const maxOutputTokens = integerEnv(
        trimmed(env.get('AI_MAX_OUTPUT_TOKENS')),
        AI_DEFAULT_MAX_OUTPUT_TOKENS,
        AI_MIN_OUTPUT_TOKENS,
        AI_MAX_OUTPUT_TOKENS
    )
    if (maxOutputTokens === null) {
        problems.push(
            `AI_MAX_OUTPUT_TOKENS must be an integer between ${String(AI_MIN_OUTPUT_TOKENS)} and ${String(AI_MAX_OUTPUT_TOKENS)}.`
        )
    }

    return {
        provider,
        model,
        baseUrl,
        apiKey,
        timeoutMs: timeoutMs ?? AI_DEFAULT_TIMEOUT_MS,
        maxOutputTokens: maxOutputTokens ?? AI_DEFAULT_MAX_OUTPUT_TOKENS,
        inputPer1mUsd: priceEnv(trimmed(env.get('AI_INPUT_PRICE_PER_1M_USD'))),
        outputPer1mUsd: priceEnv(
            trimmed(env.get('AI_OUTPUT_PRICE_PER_1M_USD'))
        ),
        envDisabled: booleanEnv(trimmed(env.get('AI_DISABLED'))),
        problems,
    }
}

/**
 * The config when it can call a provider, null otherwise.
 *
 * A type guard rather than a second boolean: the service's send path takes the
 * narrowed value, so "checked configured" and "used as configured" cannot drift.
 */
export function callableAiConfig(
    config: AiRuntimeConfig
): AiCallableConfig | null {
    if (
        config.provider === null ||
        config.model === null ||
        config.baseUrl === null ||
        config.problems.length > 0
    ) {
        return null
    }
    if (config.provider !== 'local' && config.apiKey === null) return null
    return config as AiCallableConfig
}
