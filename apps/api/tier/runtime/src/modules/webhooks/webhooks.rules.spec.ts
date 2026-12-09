import { describe, expect, it, vi } from 'vitest'

import type { WebhookRetryPolicy } from '@deployer/runtime-contracts/modules/webhooks'

import { WebhookValidationError } from './webhooks.errors'
import {
    decodeWebhookDeliveryCursor,
    encodeWebhookDeliveryCursor,
    generateWebhookSecret,
    normalizeWebhookEventTypes,
    normalizeWebhookRetryPatch,
    normalizeWebhookRetryPolicy,
    normalizeWebhookTimeout,
    resolveWebhookSecret,
    sanitizeWebhookHeaders,
    validateWebhookUrl,
    webhookBackoffMs,
} from './webhooks.rules'
import { pinnedWebhookLookup, resolveWebhookTarget } from './webhooks.target'

const addresses = (...values: readonly string[]) =>
    values.map((address) => ({
        address,
        family: address.includes(':') ? 6 : 4,
    }))

const resolver =
    (...values: readonly string[]) =>
    () =>
        Promise.resolve(addresses(...values))

describe('delivery cursor', () => {
    it('round-trips the creation time and id', () => {
        const createdAt = new Date('2026-12-09T10:00:00.000Z')
        const cursor = encodeWebhookDeliveryCursor({
            createdAt,
            id: 'delivery-1',
        })
        expect(cursor).toBe('2026-12-09T10:00:00.000Z|delivery-1')
        expect(decodeWebhookDeliveryCursor(cursor)).toEqual({
            createdAt,
            id: 'delivery-1',
        })
    })

    it('rejects a cursor it did not mint', () => {
        expect(decodeWebhookDeliveryCursor('not-a-cursor')).toBeNull()
        expect(decodeWebhookDeliveryCursor('nope|')).toBeNull()
    })
})

describe('webhook URL safety', () => {
    it('accepts a public https target', async () => {
        await expect(
            validateWebhookUrl('https://hooks.example.com/deployer', {
                resolve: resolver('93.184.216.34'),
            })
        ).resolves.toBe('https://hooks.example.com/deployer')
    })

    it('accepts plain http for a self-hosted collector', async () => {
        await expect(
            validateWebhookUrl('http://collector.example.com/hook', {
                resolve: resolver('93.184.216.34'),
            })
        ).resolves.toBe('http://collector.example.com/hook')
    })

    it('refuses loopback, private, link-local and metadata literals', async () => {
        for (const target of [
            'http://127.0.0.1/hook',
            'http://10.1.2.3/hook',
            'http://192.168.1.10/hook',
            'http://172.16.0.9/hook',
            'http://169.254.169.254/latest/meta-data',
            'http://[::1]/hook',
            'http://[fe80::1]/hook',
            'http://[fd00::1]/hook',
        ]) {
            await expect(validateWebhookUrl(target)).rejects.toBeInstanceOf(
                WebhookValidationError
            )
        }
    })

    it('refuses a host that resolves to a private or link-local address', async () => {
        await expect(
            validateWebhookUrl('https://internal.example.com/hook', {
                resolve: resolver('10.0.0.5'),
            })
        ).rejects.toThrow(/non-public/)
        await expect(
            validateWebhookUrl('https://metadata.example.com/hook', {
                resolve: resolver('169.254.169.254'),
            })
        ).rejects.toThrow(/non-public/)
    })

    it('refuses a mixed public/private answer set rather than racing it', async () => {
        await expect(
            validateWebhookUrl('https://mixed.example.com/hook', {
                resolve: resolver('93.184.216.34', '10.0.0.5'),
            })
        ).rejects.toThrow(/non-public/)
    })

    it('refuses local names, credentials and non-http schemes', async () => {
        for (const target of [
            'http://localhost:3000/hook',
            'http://deployer.internal/hook',
            'https://user:password@hooks.example.com/hook',
            'file:///etc/passwd',
            'ftp://hooks.example.com/hook',
        ]) {
            await expect(
                validateWebhookUrl(target, {
                    resolve: resolver('93.184.216.34'),
                })
            ).rejects.toBeInstanceOf(WebhookValidationError)
        }
    })

    it('refuses a host that does not resolve', async () => {
        await expect(
            validateWebhookUrl('https://missing.example.com/hook', {
                resolve: () => Promise.reject(new Error('ENOTFOUND')),
            })
        ).rejects.toBeInstanceOf(WebhookValidationError)
    })
})

describe('DNS rebinding pinning', () => {
    it('pins the addresses the guard approved and never re-resolves in the transport lookup', async () => {
        const lookup = vi.fn(resolver('93.184.216.34'))
        const target = await resolveWebhookTarget(
            'https://hooks.example.com/hook',
            { resolve: lookup }
        )
        expect(lookup).toHaveBeenCalledTimes(1)
        expect(target.addresses).toEqual(addresses('93.184.216.34'))

        // A hostile DNS server answers public for the guard, then private. The
        // transport lookup uses only the captured answer.
        lookup.mockResolvedValue(addresses('10.0.0.5'))
        const pinned = pinnedWebhookLookup(target.addresses)
        const answer = await new Promise<unknown>((resolve, reject) => {
            pinned('hooks.example.com', { all: true }, (error, value) => {
                if (error !== null) reject(error)
                else resolve(value)
            })
        })
        expect(answer).toEqual([{ address: '93.184.216.34', family: 4 }])
    })

    it('chooses among the approved addresses when the socket asks for a family', async () => {
        const pinned = pinnedWebhookLookup(
            addresses('93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946')
        )
        const answer = await new Promise<{ address: string; family: number }>(
            (resolve, reject) => {
                pinned(
                    'hooks.example.com',
                    { all: true, family: 6 },
                    (error, value) => {
                        if (error !== null) reject(error)
                        else
                            resolve(
                                value as unknown as {
                                    address: string
                                    family: number
                                }
                            )
                    }
                )
            }
        )
        expect(answer).toBeInstanceOf(Array)
        expect((answer as unknown as unknown[])[0]).toEqual({
            address: '2606:2800:220:1:248:1893:25c8:1946',
            family: 6,
        })
    })
})

describe('headers', () => {
    it('keeps valid names, collapses case-insensitive duplicates and returns null when empty', () => {
        expect(
            sanitizeWebhookHeaders({
                'X-Custom': 'one',
                'x-custom': 'two',
                Authorization: 'Bearer value',
            })
        ).toEqual({ 'x-custom': 'two', Authorization: 'Bearer value' })
        expect(sanitizeWebhookHeaders({})).toBeNull()
        expect(sanitizeWebhookHeaders(null)).toBeNull()
    })

    it('refuses framing, signing and line-breaking headers', () => {
        expect(() =>
            sanitizeWebhookHeaders({ 'Content-Type': 'text/plain' })
        ).toThrow(/set by the sender/)
        expect(() =>
            sanitizeWebhookHeaders({ 'X-Deployer-Signature': 'forged' })
        ).toThrow(/set by the sender/)
        expect(() =>
            sanitizeWebhookHeaders({ 'X-Custom': 'line\nbreak' })
        ).toThrow(/line break/)
        expect(() => sanitizeWebhookHeaders({ 'bad name': 'v' })).toThrow(
            /not valid/
        )
    })
})

describe('event vocabulary', () => {
    it('deduplicates the selected types and preserves order', () => {
        expect(
            normalizeWebhookEventTypes([
                'deployment.failed',
                'node.down',
                'deployment.failed',
            ])
        ).toEqual(['deployment.failed', 'node.down'])
    })

    it('refuses an empty or unknown selection', () => {
        expect(() => normalizeWebhookEventTypes([])).toThrow(/at least one/)
        expect(() =>
            normalizeWebhookEventTypes(['deployment.exploded'])
        ).toThrow(/not a platform event/)
    })
})

describe('retry policy', () => {
    const current: WebhookRetryPolicy = {
        maxAttempts: 4,
        backoffBaseMs: 500,
        backoffMaxMs: 30_000,
    }

    it('applies the documented defaults', () => {
        expect(normalizeWebhookRetryPolicy(undefined)).toEqual({
            maxAttempts: 5,
            backoffBaseMs: 1000,
            backoffMaxMs: 60_000,
        })
    })

    it('merges a patch without resetting omitted fields', () => {
        expect(normalizeWebhookRetryPatch(current, { maxAttempts: 8 })).toEqual(
            { ...current, maxAttempts: 8 }
        )
    })

    it('refuses a maximum below the base and out-of-range values', () => {
        expect(() =>
            normalizeWebhookRetryPolicy({
                backoffBaseMs: 5000,
                backoffMaxMs: 1000,
            })
        ).toThrow(/at least/)
        expect(() => normalizeWebhookRetryPolicy({ maxAttempts: 0 })).toThrow()
        expect(() => normalizeWebhookTimeout(500)).toThrow()
    })

    it('computes bounded exponential backoff', () => {
        expect(
            webhookBackoffMs({ backoffBaseMs: 100, backoffMaxMs: 350 }, 1)
        ).toBe(100)
        expect(
            webhookBackoffMs({ backoffBaseMs: 100, backoffMaxMs: 350 }, 2)
        ).toBe(200)
        expect(
            webhookBackoffMs({ backoffBaseMs: 100, backoffMaxMs: 350 }, 3)
        ).toBe(350)
    })
})

describe('secrets', () => {
    it('generates 32 random bytes as hex and never returns a supplied short key', () => {
        const generated = generateWebhookSecret()
        expect(generated).toMatch(/^[0-9a-f]{64}$/)
        expect(generateWebhookSecret()).not.toBe(generated)
        expect(resolveWebhookSecret(undefined)).toMatch(/^[0-9a-f]{64}$/)
        expect(resolveWebhookSecret('  a-very-long-signing-secret  ')).toBe(
            'a-very-long-signing-secret'
        )
        expect(() => resolveWebhookSecret('short')).toThrow(/16 and 256/)
    })
})
