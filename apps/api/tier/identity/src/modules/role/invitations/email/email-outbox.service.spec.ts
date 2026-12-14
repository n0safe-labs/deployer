import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    EmailOutboxService,
    type EmailTransport,
    backoffFor,
    invitationUrl,
} from './email-outbox.service'

import type {
    EmailOutboxRepositoryShape,
    EnqueueEmailInput,
} from './email-outbox.repository'

const invitation = {
    invitationId: '11111111-1111-4111-8111-111111111111',
    email: 'new@example.com',
    role: 'operator',
    invitedBy: 'admin-1',
    expiresAt: new Date('2026-12-10T12:00:00Z'),
    token: ['tok_1234', '5678901234567890'].join(''),
}

const repository = () => ({
    enqueue: vi.fn((_input: EnqueueEmailInput) =>
        Effect.succeed({ id: 'outbox-1' })
    ),
    markSending: vi.fn(() => Effect.void),
    markSent: vi.fn(() => Effect.void),
    markFailed: vi.fn(() => Effect.void),
    recordDelivery: vi.fn(() => Effect.void),
    due: vi.fn(() => Effect.succeed([])),
})

const run = <A, E>(
    service: EmailOutboxService['Service'],
    effect: Effect.Effect<A, E, DatabasePort>
) =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, {} as never))
    ).then((value) => ({ value, service }))

describe('invitation URL', () => {
    const original = process.env.APP_URL
    const originalPublic = process.env.NEXT_PUBLIC_APP_URL
    afterEach(() => {
        if (original === undefined) delete process.env.APP_URL
        else process.env.APP_URL = original
        if (originalPublic === undefined) delete process.env.NEXT_PUBLIC_APP_URL
        else process.env.NEXT_PUBLIC_APP_URL = originalPublic
    })

    it('builds from APP_URL and refuses without one', () => {
        process.env.APP_URL = 'https://deployer.example.com/'
        delete process.env.NEXT_PUBLIC_APP_URL
        expect(invitationUrl('a b')).toBe(
            'https://deployer.example.com/invite/a%20b'
        )
        delete process.env.APP_URL
        expect(invitationUrl('x')).toBeNull()
    })
})

describe('EmailOutboxService', () => {
    const original = process.env.APP_URL
    beforeEach(() => {
        process.env.APP_URL = 'https://deployer.example.com'
    })
    afterEach(() => {
        if (original === undefined) delete process.env.APP_URL
        else process.env.APP_URL = original
    })

    it('renders, queues and records a delivered invitation', async () => {
        const repo = repository()
        const transport: EmailTransport = {
            resolveConfig: () => ({
                status: 'configured',
                config: {} as never,
            }),
            send: vi.fn(() => Promise.resolve({ delivered: true })),
        }
        const service = new EmailOutboxService.live(
            repo as unknown as EmailOutboxRepositoryShape,
            transport
        )
        const result = await run(service, service.queueInvitation(invitation))

        expect(result.value).toMatchObject({
            outboxId: 'outbox-1',
            delivered: true,
            reason: null,
        })
        expect(repo.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'invite',
                recipient: 'new@example.com',
                dedupeKey: `invite:${invitation.invitationId}:new@example.com`,
            })
        )
        expect(repo.markSent).toHaveBeenCalledWith('outbox-1')
        expect(repo.recordDelivery).toHaveBeenCalledWith({
            outboxId: 'outbox-1',
            status: 'sent',
        })
        expect(transport.send).toHaveBeenCalled()
    })

    it('keeps the message queued with a named reason when SMTP is not configured', async () => {
        const repo = repository()
        const transport: EmailTransport = {
            resolveConfig: () => ({
                status: 'not_configured',
                reason: 'SMTP_HOST is not set',
            }),
            send: vi.fn(),
        }
        const service = new EmailOutboxService.live(
            repo as unknown as EmailOutboxRepositoryShape,
            transport
        )
        const result = await run(service, service.queueInvitation(invitation))

        expect(result.value.delivered).toBe(false)
        expect(result.value.reason).toContain('smtp_not_configured')
        expect(repo.markFailed).toHaveBeenCalledWith(
            'outbox-1',
            expect.objectContaining({
                error: expect.stringContaining('smtp_not_configured'),
            })
        )
        expect(repo.markSent).not.toHaveBeenCalled()
    })

    it('uses the copy-link fallback when APP_URL is absent', async () => {
        delete process.env.APP_URL
        delete process.env.NEXT_PUBLIC_APP_URL
        const repo = repository()
        const service = new EmailOutboxService.live(
            repo as unknown as EmailOutboxRepositoryShape,
            {
                resolveConfig: () => ({
                    status: 'unconfigured',
                    reason: 'no smtp configured',
                }),
                send: vi.fn(),
            } as never
        )
        const result = await run(service, service.queueInvitation(invitation))

        expect(result.value).toMatchObject({
            outboxId: null,
            delivered: false,
        })
        expect(result.value.reason).toContain('APP_URL')
        expect(repo.enqueue).not.toHaveBeenCalled()
    })

    it('grows the retry delay and caps it', () => {
        const first = backoffFor(1).getTime() - Date.now()
        expect(first).toBeGreaterThan(30_000)
        const capped = backoffFor(100).getTime() - Date.now()
        expect(capped).toBeLessThanOrEqual(60 * 60_000 + 1_000)
    })
})
