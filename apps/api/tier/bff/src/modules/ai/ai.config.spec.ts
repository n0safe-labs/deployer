import { describe, expect, it } from 'vitest'

import {
    callableAiConfig,
    resolveAiConfig,
    type AiEnvSource,
} from './ai.config'

function env(values: Record<string, string>): AiEnvSource {
    return { get: (key) => values[key] }
}

const HOSTED = {
    AI_PROVIDER: 'openai',
    AI_MODEL: 'gpt-test',
    AI_API_KEY: 'sk-test-key',
}

describe('the AI configuration resolver', () => {
    it('is not configured when nothing is set, and names what is missing', () => {
        const config = resolveAiConfig(env({}))
        expect(config.provider).toBeNull()
        expect(config.model).toBeNull()
        expect(config.apiKey).toBeNull()
        expect(callableAiConfig(config)).toBeNull()
        expect(config.problems.join(' ')).toContain('AI_PROVIDER')
        expect(config.problems.join(' ')).toContain('AI_MODEL')
    })

    it('resolves the openai defaults and never requires a base URL', () => {
        const config = resolveAiConfig(env(HOSTED))
        expect(config.provider).toBe('openai')
        expect(config.model).toBe('gpt-test')
        expect(config.baseUrl).toBe('https://api.openai.com/v1')
        expect(config.timeoutMs).toBe(20_000)
        expect(config.maxOutputTokens).toBe(800)
        expect(config.problems).toEqual([])
        expect(callableAiConfig(config)).not.toBeNull()
    })

    it('refuses a hosted provider without a key', () => {
        const config = resolveAiConfig(env({ ...HOSTED, AI_API_KEY: '' }))
        expect(config.apiKey).toBeNull()
        expect(config.problems.join(' ')).toContain('AI_API_KEY')
        expect(callableAiConfig(config)).toBeNull()
    })

    it('accepts local without a key and requires its base URL', () => {
        const withoutUrl = resolveAiConfig(
            env({ AI_PROVIDER: 'local', AI_MODEL: 'llama' })
        )
        expect(withoutUrl.problems.join(' ')).toContain('AI_BASE_URL')
        expect(callableAiConfig(withoutUrl)).toBeNull()

        const withUrl = resolveAiConfig(
            env({
                AI_PROVIDER: 'local',
                AI_MODEL: 'llama',
                AI_BASE_URL: 'http://127.0.0.1:11434/v1/',
            })
        )
        expect(withUrl.problems).toEqual([])
        expect(withUrl.baseUrl).toBe('http://127.0.0.1:11434/v1')
        expect(callableAiConfig(withUrl)).not.toBeNull()
    })

    it('names an unknown provider instead of guessing one', () => {
        const config = resolveAiConfig(
            env({ ...HOSTED, AI_PROVIDER: 'openrouter' })
        )
        expect(config.provider).toBeNull()
        expect(config.problems.join(' ')).toContain('AI_PROVIDER')
    })

    it('treats AI_DISABLED=true as the deployment-level stop', () => {
        expect(
            resolveAiConfig(env({ ...HOSTED, AI_DISABLED: 'true' })).envDisabled
        ).toBe(true)
        expect(
            resolveAiConfig(env({ ...HOSTED, AI_DISABLED: '1' })).envDisabled
        ).toBe(true)
        expect(
            resolveAiConfig(env({ ...HOSTED, AI_DISABLED: 'false' }))
                .envDisabled
        ).toBe(false)
    })

    it('reports an invalid numeric setting rather than silently using another', () => {
        const config = resolveAiConfig(env({ ...HOSTED, AI_TIMEOUT_MS: '0' }))
        expect(config.problems.join(' ')).toContain('AI_TIMEOUT_MS')
        expect(callableAiConfig(config)).toBeNull()
    })

    it('keeps prices optional and parsed as numbers', () => {
        const config = resolveAiConfig(
            env({
                ...HOSTED,
                AI_INPUT_PRICE_PER_1M_USD: '3',
                AI_OUTPUT_PRICE_PER_1M_USD: '15',
            })
        )
        expect(config.inputPer1mUsd).toBe(3)
        expect(config.outputPer1mUsd).toBe(15)

        const unpriced = resolveAiConfig(env(HOSTED))
        expect(unpriced.inputPer1mUsd).toBeNull()
        expect(unpriced.outputPer1mUsd).toBeNull()
    })

    it('treats a bad price as absent, never as zero', () => {
        const config = resolveAiConfig(
            env({ ...HOSTED, AI_INPUT_PRICE_PER_1M_USD: 'free' })
        )
        expect(config.inputPer1mUsd).toBeNull()
    })
})
