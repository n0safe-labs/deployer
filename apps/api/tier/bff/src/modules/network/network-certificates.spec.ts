import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { readCertificateInventory } from './network-certificates'

const NOW = new Date('2026-01-01T00:00:00.000Z')

describe('readCertificateInventory', () => {
    it('names a refusal as denied, and an outage as not checked', async () => {
        const denied = await Effect.runPromise(
            readCertificateInventory(
                Effect.fail({ code: 'FORBIDDEN', status: 403 }),
                NOW
            )
        )
        expect(denied.certificates).toEqual([])
        expect(denied.denied).toEqual(['certificates'])
        expect(denied.notChecked).toEqual([])

        const outage = await Effect.runPromise(
            readCertificateInventory(Effect.fail(new Error('boom')), NOW)
        )
        expect(outage.notChecked).toEqual(['certificates'])
        expect(outage.denied).toEqual([])
        expect(outage.detail).toBe('boom')
    })

    it('maps the fleet rows and keeps the probe time', async () => {
        const answer = await Effect.runPromise(
            readCertificateInventory(
                Effect.succeed({
                    certificates: [
                        {
                            id: 'cert-1',
                            projectDomainId: 'domain-1',
                            host: 'app.example.com',
                            status: 'valid' as const,
                            issuer: 'CA',
                            subject: 'CN=app.example.com',
                            notBefore: '2025-12-01T00:00:00.000Z',
                            notAfter: '2026-03-01T00:00:00.000Z',
                            lastError: null,
                            lastCheckedAt: NOW.toISOString(),
                        },
                    ],
                }),
                NOW
            )
        )
        expect(answer.certificates).toHaveLength(1)
        expect(answer.certificates[0]?.host).toBe('app.example.com')
        expect(answer.notChecked).toEqual([])
        expect(answer.denied).toEqual([])
        expect(answer.generatedAt).toBe(NOW.toISOString())
    })
})
