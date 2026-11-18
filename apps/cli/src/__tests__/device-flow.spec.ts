import { describe, expect, it } from 'vitest'

import { ApiError, request } from '../api'
import { loginWithDeviceFlow } from '../device-flow'

function urlOf(input: RequestInfo | URL): string {
    if (typeof input === 'string') return input
    if (input instanceof URL) return input.href
    return input.url
}

function jsonResponse(body: unknown, headers: Record<string, string> = {}) {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json', ...headers },
    })
}

describe('loginWithDeviceFlow', () => {
    it('prompts, polls while pending, then stores the session cookie', async () => {
        const calls: string[] = []
        let tokenPolls = 0
        const fetchImpl = ((input: RequestInfo | URL) => {
            const url = urlOf(input)
            calls.push(url)
            if (url.endsWith('/device/code')) {
                return Promise.resolve(
                    jsonResponse({
                        device_code: 'dev-1',
                        user_code: 'ABCD',
                        verification_uri: 'https://api/device',
                        expires_in: 600,
                        interval: 1,
                    })
                )
            }
            tokenPolls += 1
            if (tokenPolls === 1) {
                return Promise.resolve(
                    jsonResponse({ error: 'authorization_pending' })
                )
            }
            return Promise.resolve(
                jsonResponse(
                    { access_token: 'tok' },
                    {
                        'set-cookie':
                            'better-auth.session=sess-1; Path=/; HttpOnly',
                    }
                )
            )
        }) as typeof fetch

        const prompts: string[] = []
        const credentials = await loginWithDeviceFlow({
            apiUrl: 'https://api',
            fetchImpl,
            sleep: () => Promise.resolve(),
            onPrompt: (grant) => prompts.push(grant.user_code),
        })

        expect(prompts).toEqual(['ABCD'])
        expect(
            calls.filter((url) => url.endsWith('/device/token'))
        ).toHaveLength(2)
        expect(credentials.token).toBe('tok')
        expect(credentials.cookie).toBe('better-auth.session=sess-1')
    })

    it('refuses a denied grant', async () => {
        const fetchImpl = ((input: RequestInfo | URL) =>
            urlOf(input).endsWith('/device/code')
                ? Promise.resolve(
                      jsonResponse({
                          device_code: 'dev-1',
                          user_code: 'ABCD',
                          verification_uri: 'https://api/device',
                          expires_in: 600,
                          interval: 1,
                      })
                  )
                : Promise.resolve(
                      jsonResponse({ error: 'access_denied' })
                  )) as typeof fetch

        await expect(
            loginWithDeviceFlow({
                apiUrl: 'https://api',
                fetchImpl,
                sleep: () => Promise.resolve(),
            })
        ).rejects.toThrow(/denied/)
    })
})

describe('request', () => {
    it('sends the stored credentials and surfaces the API message', async () => {
        const seen: { url: string; headers: Headers }[] = []
        const originalFetch = globalThis.fetch
        globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
            Promise.resolve(
                new Response(JSON.stringify({ message: 'not allowed' }), {
                    status: 403,
                    headers: { 'content-type': 'application/json' },
                })
            ).then((response) => {
                seen.push({
                    url: urlOf(input),
                    headers: new Headers(init?.headers),
                })
                return response
            })) as typeof fetch

        try {
            await expect(
                request(
                    {
                        apiUrl: 'https://api',
                        token: 'tok',
                        cookie: 'session=1',
                        loggedInAt: '',
                    },
                    '/projects'
                )
            ).rejects.toBeInstanceOf(ApiError)
            expect(seen[0]?.url).toBe('https://api/projects')
            expect(seen[0]?.headers.get('authorization')).toBe('Bearer tok')
            expect(seen[0]?.headers.get('cookie')).toBe('session=1')
        } finally {
            globalThis.fetch = originalFetch
        }
    })
})
