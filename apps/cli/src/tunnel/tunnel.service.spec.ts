import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { TunnelService } from './tunnel.service'

const originalFetch = globalThis.fetch

afterEach(() => {
    globalThis.fetch = originalFetch
})

describe('TunnelService.createSession', () => {
    it('creates the relay session through the Effect control client', async () => {
        const calls: { url: string; init: RequestInit }[] = []
        globalThis.fetch = ((input, init) => {
            const url =
                input instanceof Request ? input.url : String(input)
            calls.push({ url, init: init ?? {} })
            return Promise.resolve(
                new Response(
                    JSON.stringify({
                        sessionId: 'session-1',
                        browserUrl: 'https://setup.example/s/session-1',
                        tunnelUrl: 'wss://relay.example/tunnel',
                        tunnelCredential: 'credential-'.repeat(4),
                        expiresAt: Date.now() + 60_000,
                    }),
                    {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    }
                )
            )
        }) as typeof globalThis.fetch

        const session = await Effect.runPromise(
            new TunnelService.live().createSession({
                relayUrl: 'https://relay.example',
                sessionId: 'session-1',
                claimToken: 'claim-token',
                pairingCode: '7H4K-92PD',
            })
        )

        expect(session.sessionId).toBe('session-1')
        expect(session.browserUrl).toContain(
            '#s=session-1&pair=claim-token&fp='
        )
        const call = calls[0]
        expect(call?.url).toBe(
            'https://relay.example/setup/control/session/create'
        )
        expect(call?.init.method).toBe('POST')
        expect(new Headers(call?.init.headers).get('content-type')).toBe(
            'application/json'
        )
        const body = JSON.parse(String(call?.init.body)) as {
            readonly sessionId: string
            readonly keyMac: string
        }
        expect(body.sessionId).toBe('session-1')
        expect(body.keyMac.length).toBeGreaterThan(0)
    })
})
