import { describe, expect, it } from 'vitest'

import { BffError, describeBffError } from '../lib/errors'
import { redactSecrets, safeMessage } from '../lib/redact'

import { BffClient } from './bff-client'

import type { FetchLike } from './bff-client'

function recordingFetch(handler: (url: URL, init: RequestInit) => Response): {
    fetchImpl: FetchLike
    calls: { url: URL; init: RequestInit }[]
} {
    const calls: { url: URL; init: RequestInit }[] = []
    return {
        calls,
        fetchImpl: (input, init) => {
            const url = new URL(input)
            calls.push({ url, init })
            return Promise.resolve(handler(url, init))
        },
    }
}

describe('BffClient', () => {
    it('sends the bearer token and an API-key header for a dk_ token', async () => {
        const { fetchImpl, calls } = recordingFetch(
            () => new Response('{"ok":true}', { status: 200 })
        )
        const client = new BffClient({
            apiUrl: 'https://bff.example/api/',
            token: 'dk_abcdefghijklmnop',
            fetchImpl,
        })

        await expect(
            client.getJson('/projects', { limit: 2, search: 'shop' })
        ).resolves.toEqual({ ok: true })

        const call = calls[0]
        expect(call?.url.toString()).toBe(
            'https://bff.example/api/projects?limit=2&search=shop'
        )
        expect(call?.init.method).toBe('GET')
        expect(call?.init.redirect).toBe('error')
        const headers = call?.init.headers as Record<string, string>
        expect(headers.authorization).toBe('Bearer dk_abcdefghijklmnop')
        expect(headers['x-api-key']).toBe('dk_abcdefghijklmnop')
    })

    it('posts a JSON body with the bearer token and redirect refusal', async () => {
        const { fetchImpl, calls } = recordingFetch(
            () =>
                new Response('{"releaseId":"r1","status":"queued"}', {
                    status: 201,
                })
        )
        const client = new BffClient({
            apiUrl: 'https://bff.example/api',
            token: 'session-token',
            fetchImpl,
        })

        await expect(
            client.postJson('/releases', { serviceId: 's1', branch: 'main' })
        ).resolves.toEqual({ releaseId: 'r1', status: 'queued' })

        const call = calls[0]
        expect(call?.url.toString()).toBe('https://bff.example/api/releases')
        expect(call?.init.method).toBe('POST')
        expect(call?.init.redirect).toBe('error')
        expect(call?.init.body).toBe(
            JSON.stringify({ serviceId: 's1', branch: 'main' })
        )
        const headers = call?.init.headers as Record<string, string>
        expect(headers.authorization).toBe('Bearer session-token')
        expect(headers['content-type']).toBe('application/json')
        expect(headers['x-api-key']).toBeUndefined()
    })

    it('does not send x-api-key for a non-key bearer token', async () => {
        const { fetchImpl, calls } = recordingFetch(
            () => new Response('{"ok":true}', { status: 200 })
        )
        const client = new BffClient({
            apiUrl: 'https://bff.example',
            token: 'session-token',
            fetchImpl,
        })
        await client.getJson('/projects')
        const headers = calls[0]?.init.headers as Record<string, string>
        expect(headers.authorization).toBe('Bearer session-token')
        expect(headers['x-api-key']).toBeUndefined()
    })

    it('maps 401 and 500 to safe errors without the body', async () => {
        const unauthorized = new BffClient({
            apiUrl: 'https://bff.example',
            token: 'tok',
            fetchImpl: () =>
                Promise.resolve(
                    new Response(
                        JSON.stringify({
                            message: 'Authorization: Bearer leaked',
                        }),
                        { status: 401 }
                    )
                ),
        })
        const error = await unauthorized
            .getJson('/projects')
            .catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(BffError)
        if (!(error instanceof BffError)) throw new Error('expected BffError')
        expect(describeBffError(error)).toContain('401')
        expect(describeBffError(error)).not.toContain('leaked')

        const failed = new BffClient({
            apiUrl: 'https://bff.example',
            token: 'tok',
            fetchImpl: () =>
                Promise.resolve(new Response('secret=leaked', { status: 500 })),
        })
        const failure = await failed
            .getJson('/projects')
            .catch((caught: unknown) => caught)
        if (!(failure instanceof BffError)) throw new Error('expected BffError')
        expect(describeBffError(failure)).toContain('500')
        expect(describeBffError(failure)).not.toContain('leaked')
    })

    it('maps a network failure without echoing the cause', async () => {
        const client = new BffClient({
            apiUrl: 'https://bff.example',
            token: 'tok',
            fetchImpl: () => Promise.reject(new Error('ECONNREFUSED')),
        })
        const error = await client
            .getJson('/projects')
            .catch((caught: unknown) => caught)
        if (!(error instanceof BffError)) throw new Error('expected BffError')
        expect(describeBffError(error)).toContain('Could not reach')
        expect(describeBffError(error)).not.toContain('ECONNREFUSED')
    })
})

describe('redaction', () => {
    it('redacts bearer tokens, API keys and key=value secrets', () => {
        const text = redactSecrets(
            'Authorization: Bearer abcdefghijk token=super-secret password="hunter2" key dk_abcdefghijklmnop'
        )
        expect(text).not.toContain('abcdefghijk')
        expect(text).not.toContain('super-secret')
        expect(text).not.toContain('hunter2')
        expect(text).not.toContain('dk_abcdefghijklmnop')
        expect(text).toContain('[REDACTED]')
    })

    it('bounds and flattens an upstream message', () => {
        expect(safeMessage('two\nlines', 100)).toBe('two lines')
        expect(safeMessage('x'.repeat(20), 10)).toHaveLength(10)
        expect(safeMessage(42)).toBeNull()
    })
})
