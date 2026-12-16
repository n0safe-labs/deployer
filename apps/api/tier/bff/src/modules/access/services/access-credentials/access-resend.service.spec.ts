import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    IdentityReadsPort,
    ProjectReadsPort,
} from '@/clients/service-clients.clients.port'

import { AccessCredentialsService } from './access-credentials.service'

function makeService(resend: ReturnType<typeof vi.fn>) {
    const service = new AccessCredentialsService.live()
    const provide = <A, E>(effect: Effect.Effect<A, E, IdentityReadsPort>) =>
        effect.pipe(
            Effect.provideService(IdentityReadsPort, {
                effect: { invitation: { resend } },
            } as unknown as IdentityReadsPort['Service']),
            Effect.provideService(
                ProjectReadsPort,
                {} as ProjectReadsPort['Service']
            )
        )
    return { service, provide }
}

describe('AccessCredentialsService.resendInvitation', () => {
    it('forwards the resend, returns the rotated token once and reports mail state honestly', async () => {
        const resend = vi.fn(() =>
            Effect.succeed({
                invitation: {
                    id: '11111111-1111-4111-8111-111111111111',
                    email: 'new@example.com',
                    role: 'operator',
                    createdAt: new Date('2026-12-15T12:00:00Z'),
                    expiresAt: new Date('2026-12-18T12:00:00Z'),
                    usedAt: null,
                    revokedAt: null,
                    status: 'pending',
                    invitedBy: 'Ada',
                    emailDelivered: false,
                },
                token: 'new-token-value-1234567890',
                emailDelivered: false,
                emailReason: 'smtp_not_configured: SMTP_HOST is not set',
            })
        )
        const { service, provide } = makeService(resend)

        const answer = await Effect.runPromise(
            provide(
                service.resendInvitation('11111111-1111-4111-8111-111111111111')
            )
        )

        expect(resend).toHaveBeenCalledWith({
            params: { id: '11111111-1111-4111-8111-111111111111' },
        })
        expect(answer.token).toBe('new-token-value-1234567890')
        expect(answer.emailDelivered).toBe(false)
        expect(answer.emailReason).toContain('smtp_not_configured')
        expect(answer.invitation).toMatchObject({
            id: '11111111-1111-4111-8111-111111111111',
            status: 'pending',
            emailDelivered: false,
        })
    })

    it('propagates identity rate-limit or authority refusals', async () => {
        const limited = new Error('wait 45 seconds before resending')
        const resend = vi.fn(() => Effect.fail(limited))
        const { service, provide } = makeService(resend)

        await expect(
            Effect.runPromise(
                Effect.flip(
                    provide(
                        service.resendInvitation(
                            '11111111-1111-4111-8111-111111111111'
                        )
                    )
                )
            )
        ).resolves.toBe(limited)
    })
})
