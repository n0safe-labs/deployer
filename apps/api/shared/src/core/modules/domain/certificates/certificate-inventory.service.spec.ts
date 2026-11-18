import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '../../database/storage'

import {
    CERTIFICATE_EXPIRING_WINDOW_MS,
    CertificateInventoryService,
    certificateStatus,
} from './certificate-inventory.service'

const now = new Date('2026-11-18T10:00:00.000Z')

const domain = {
    id: 'd1',
    projectId: 'p1',
    domain: 'app.example.com',
    verificationStatus: 'verified' as const,
}

function world(
    probeResult: unknown,
    previous: Record<string, unknown> | null = null
) {
    const upsert = vi.fn((data: Record<string, unknown>) =>
        Effect.succeed({
            id: 'c1',
            ...data,
            lastCheckedAt: now,
        })
    )
    const find = vi.fn(() => Effect.succeed(previous))
    const enqueue = vi.fn(() => Effect.succeed(undefined))
    const service = new CertificateInventoryService.live(
        {
            findVerified: () => Effect.succeed([domain]),
        } as never,
        { upsert, find, list: vi.fn(() => Effect.succeed([])) } as never,
        {} as never,
        { enqueue },
        { probe: () => Effect.succeed(probeResult as never) },
        0,
        () => now
    )
    return { upsert, find, enqueue, service }
}

const run = <A, E>(effect: Effect.Effect<A, E, DatabasePort>): Promise<A> =>
    Effect.runPromise(Effect.provideService(effect, DatabasePort, {} as never))

describe('certificateStatus', () => {
    it('is missing without an expiry', () => {
        expect(certificateStatus(null, now)).toBe('missing')
    })
    it('is valid outside the expiry window', () => {
        expect(
            certificateStatus(
                new Date(now.getTime() + CERTIFICATE_EXPIRING_WINDOW_MS + 1),
                now
            )
        ).toBe('valid')
    })
    it('is expiring inside the window', () => {
        expect(
            certificateStatus(
                new Date(now.getTime() + CERTIFICATE_EXPIRING_WINDOW_MS - 1),
                now
            )
        ).toBe('expiring')
    })
    it('is expired in the past', () => {
        expect(certificateStatus(new Date(now.getTime() - 1), now)).toBe(
            'expired'
        )
    })
})

describe('CertificateInventoryService.refresh', () => {
    it('records the certificate a real handshake returned', async () => {
        const t = world({
            status: 'present',
            issuer: "Let's Encrypt",
            subject: 'app.example.com',
            notBefore: new Date(now.getTime() - 1000),
            notAfter: new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000),
        })
        await run(t.service.refresh())

        expect(t.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                projectDomainId: 'd1',
                host: 'app.example.com',
                status: 'valid',
                issuer: "Let's Encrypt",
            })
        )
        expect(t.enqueue).not.toHaveBeenCalled()
    })

    it('reports a host that presented no certificate as missing, with the reason', async () => {
        const t = world({
            status: 'absent',
            reason: 'ECONNREFUSED',
        })
        await run(t.service.refresh())

        expect(t.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'missing',
                notAfter: null,
                issuer: null,
                lastError: 'ECONNREFUSED',
            })
        )
        expect(t.enqueue).not.toHaveBeenCalled()
    })

    it('alerts when a certificate is inside the expiry window', async () => {
        const t = world({
            status: 'present',
            issuer: 'LE',
            subject: 'app.example.com',
            notBefore: new Date(now.getTime() - 1000),
            notAfter: new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000),
        })
        await run(t.service.refresh())

        expect(t.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({ topic: 'certificate.expiring' })
        )
        expect(t.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({
                payload: expect.objectContaining({
                    eventType: 'certificate.expiring',
                    payload: expect.objectContaining({
                        host: 'app.example.com',
                    }),
                }),
            })
        )
    })

    it('alerts with certificate.expired once the certificate is past', async () => {
        const t = world({
            status: 'present',
            issuer: 'LE',
            subject: 'app.example.com',
            notBefore: new Date(now.getTime() - 1000),
            notAfter: new Date(now.getTime() - 1000),
        })
        await run(t.service.refresh())

        expect(t.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({ topic: 'certificate.expired' })
        )
    })

    it('resolves an expiry alert when the renewed certificate is valid again', async () => {
        const t = world(
            {
                status: 'present',
                issuer: 'LE',
                subject: 'app.example.com',
                notBefore: new Date(now.getTime() - 1000),
                notAfter: new Date(
                    now.getTime() + 90 * 24 * 60 * 60 * 1000
                ),
            },
            { id: 'c1', status: 'expiring' }
        )
        await run(t.service.refresh())

        // Same aggregate id as the fire, so the dispatcher closes the open incident.
        expect(t.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({
                topic: 'certificate.renewed',
                payload: expect.objectContaining({
                    aggregateId: 'c1',
                    eventType: 'certificate.renewed',
                }),
            })
        )
    })

    it('does not announce a recovery for a certificate that never alerted', async () => {
        const t = world(
            {
                status: 'present',
                issuer: 'LE',
                subject: 'app.example.com',
                notBefore: new Date(now.getTime() - 1000),
                notAfter: new Date(
                    now.getTime() + 90 * 24 * 60 * 60 * 1000
                ),
            },
            { id: 'c1', status: 'valid' }
        )
        await run(t.service.refresh())

        expect(t.enqueue).not.toHaveBeenCalled()
    })
})
