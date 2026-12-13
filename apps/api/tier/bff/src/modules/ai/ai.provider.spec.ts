import { describe, expect, it } from 'vitest'

import { buildAiProviderRequest, parseAiProviderResponse } from './ai.provider'

import type { AiCallableConfig } from './ai.config'

const PROMPT = { system: 'SYSTEM', user: 'USER' }

function config(overrides: Partial<AiCallableConfig> = {}): AiCallableConfig {
    return {
        provider: 'openai',
        model: 'gpt-test',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test-key',
        timeoutMs: 5_000,
        maxOutputTokens: 128,
        inputPer1mUsd: null,
        outputPer1mUsd: null,
        envDisabled: false,
        problems: [],
        ...overrides,
    }
}

const OPENAI_OK = JSON.stringify({
    choices: [
        {
            message: { content: 'Roll back the release.' },
            finish_reason: 'stop',
        },
    ],
    usage: { prompt_tokens: 120, completion_tokens: 30 },
})

const ANTHROPIC_OK = JSON.stringify({
    content: [
        { type: 'text', text: 'Check the health gate.' },
        { type: 'tool_use', id: 'x', input: {} },
    ],
    stop_reason: 'end_turn',
    usage: { input_tokens: 90, output_tokens: 12 },
})

describe('the OpenAI-compatible adapter', () => {
    it('builds a chat-completions request with the key only in the header', () => {
        const request = buildAiProviderRequest(config(), PROMPT)
        expect(request.url).toBe('https://api.openai.com/v1/chat/completions')
        expect(request.headers.authorization).toBe('Bearer sk-test-key')
        expect(request.body).not.toContain('sk-test-key')
        const body = JSON.parse(request.body) as {
            model: string
            max_tokens: number
            messages: { role: string; content: string }[]
        }
        expect(body.model).toBe('gpt-test')
        expect(body.max_tokens).toBe(128)
        expect(body.messages[0]).toEqual({ role: 'system', content: 'SYSTEM' })
        expect(body.messages[1]).toEqual({ role: 'user', content: 'USER' })
    })

    it('omits the auth header for a local endpoint', () => {
        const request = buildAiProviderRequest(
            config({
                provider: 'local',
                baseUrl: 'http://127.0.0.1:11434/v1',
                apiKey: null,
            }),
            PROMPT
        )
        expect(request.url).toBe('http://127.0.0.1:11434/v1/chat/completions')
        expect(request.headers.authorization).toBeUndefined()
    })

    it('parses text and usage', () => {
        const result = parseAiProviderResponse(config(), 200, OPENAI_OK)
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.answer.text).toBe('Roll back the release.')
            expect(result.answer.usage).toEqual({
                inputTokens: 120,
                outputTokens: 30,
            })
        }
    })

    it('joins array-shaped content', () => {
        const result = parseAiProviderResponse(
            config(),
            200,
            JSON.stringify({
                choices: [
                    {
                        message: {
                            content: [
                                { type: 'text', text: 'one ' },
                                { type: 'text', text: 'two' },
                            ],
                        },
                        finish_reason: 'stop',
                    },
                ],
            })
        )
        expect(result.ok && result.answer.text).toBe('one two')
    })

    it('reports unknown usage as null, not zero', () => {
        const result = parseAiProviderResponse(
            config(),
            200,
            JSON.stringify({
                choices: [
                    { message: { content: 'ok' }, finish_reason: 'stop' },
                ],
            })
        )
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.answer.usage).toEqual({
                inputTokens: null,
                outputTokens: null,
            })
        }
    })

    it('treats a content filter as a refusal', () => {
        const result = parseAiProviderResponse(
            config(),
            200,
            JSON.stringify({
                choices: [
                    {
                        message: { content: '' },
                        finish_reason: 'content_filter',
                    },
                ],
            })
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.kind).toBe('refused')
            expect(result.detail).toBe('provider_refusal')
        }
    })
})

describe('the Anthropic adapter', () => {
    it('builds /v1/messages with x-api-key and the version header', () => {
        const request = buildAiProviderRequest(
            config({
                provider: 'anthropic',
                baseUrl: 'https://api.anthropic.com',
                apiKey: 'sk-ant-test',
            }),
            PROMPT
        )
        expect(request.url).toBe('https://api.anthropic.com/v1/messages')
        expect(request.headers['x-api-key']).toBe('sk-ant-test')
        expect(request.headers['anthropic-version']).toBe('2023-06-01')
        const body = JSON.parse(request.body) as {
            system: string
            messages: { role: string; content: string }[]
        }
        expect(body.system).toBe('SYSTEM')
        expect(body.messages).toEqual([{ role: 'user', content: 'USER' }])
    })

    it('does not double a base URL that already ends in /v1', () => {
        const request = buildAiProviderRequest(
            config({
                provider: 'anthropic',
                baseUrl: 'https://gateway.internal/v1',
            }),
            PROMPT
        )
        expect(request.url).toBe('https://gateway.internal/v1/messages')
    })

    it('joins text blocks and ignores other blocks', () => {
        const result = parseAiProviderResponse(
            config({ provider: 'anthropic' }),
            200,
            ANTHROPIC_OK
        )
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.answer.text).toBe('Check the health gate.')
            expect(result.answer.usage).toEqual({
                inputTokens: 90,
                outputTokens: 12,
            })
        }
    })

    it('treats stop_reason=refusal as a refusal', () => {
        const result = parseAiProviderResponse(
            config({ provider: 'anthropic' }),
            200,
            JSON.stringify({
                content: [{ type: 'text', text: 'no' }],
                stop_reason: 'refusal',
            })
        )
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.kind).toBe('refused')
    })
})

describe('provider failures', () => {
    it('maps a non-2xx to a structural failure without echoing the body', () => {
        const result = parseAiProviderResponse(
            config(),
            500,
            'SECRET-INTERNAL-DETAIL sk-leaked'
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.kind).toBe('http')
            expect(result.status).toBe(500)
            expect(result.detail).toBe('http_500')
            expect(JSON.stringify(result)).not.toContain(
                'SECRET-INTERNAL-DETAIL'
            )
            expect(JSON.stringify(result)).not.toContain('sk-leaked')
        }
    })

    it('maps invalid JSON to malformed', () => {
        const result = parseAiProviderResponse(config(), 200, '<html>')
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.kind).toBe('malformed')
    })

    it('maps an empty answer to empty', () => {
        const result = parseAiProviderResponse(
            config(),
            200,
            JSON.stringify({ choices: [{ message: { content: '  ' } }] })
        )
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.kind).toBe('empty')
    })
})
