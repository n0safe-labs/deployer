import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { AuthRecoveryService } from './auth-recovery.service'

function makeService(security: Record<string, ReturnType<typeof vi.fn>>) {
    const service = new AuthRecoveryService.live()
    const provide = <A, E>(effect: Effect.Effect<A, E, IdentityReadsPort>) =>
        effect.pipe(
            Effect.provideService(IdentityReadsPort, {
                effect: { security },
            } as unknown as IdentityReadsPort['Service'])
        )
    return { service, provide }
}

describe('AuthRecoveryService', () => {
    it('forwards status, forgot and reset to identity untouched', async () => {
        const calls: Record<string, unknown>[] = []
        const security = {
            passwordRecoveryStatus: vi.fn((input: unknown) => {
                calls.push(input as Record<string, unknown>)
                return Effect.succeed({
                    mailTransport: 'unavailable' as const,
                    reason: 'mail_transport_missing: smtp_not_configured',
                    emailChangeAvailable: false,
                })
            }),
            requestPasswordReset: vi.fn((input: unknown) => {
                calls.push(input as Record<string, unknown>)
                return Effect.succeed({
                    accepted: true as const,
                    delivery: 'unavailable' as const,
                    reason: 'mail_transport_missing: smtp_not_configured',
                    manualPath: 'ask an administrator',
                })
            }),
            confirmPasswordReset: vi.fn((input: unknown) => {
                calls.push(input as Record<string, unknown>)
                return Effect.succeed({ reset: true as const })
            }),
        }
        const { service, provide } = makeService(security)

        const status = await Effect.runPromise(provide(service.status()))
        expect(status.mailTransport).toBe('unavailable')
        expect(security.passwordRecoveryStatus).toHaveBeenCalledWith({})

        const forgot = await Effect.runPromise(
            provide(service.forgotPassword('ada@example.com'))
        )
        expect(forgot.delivery).toBe('unavailable')
        expect(security.requestPasswordReset).toHaveBeenCalledWith({
            email: 'ada@example.com',
        })

        const reset = await Effect.runPromise(
            provide(service.resetPassword('token-1234567890', 'new password'))
        )
        expect(reset).toEqual({ reset: true })
        expect(security.confirmPasswordReset).toHaveBeenCalledWith({
            token: 'token-1234567890',
            newPassword: 'new password',
        })
        expect(calls.length).toBe(3)
    })

    it('propagates identity refusals instead of inventing success', async () => {
        const denied = new Error('too many attempts')
        const security = {
            passwordRecoveryStatus: vi.fn(),
            requestPasswordReset: vi.fn(() => Effect.fail(denied)),
            confirmPasswordReset: vi.fn(),
        }
        const { service, provide } = makeService(security)

        await expect(
            Effect.runPromise(
                provide(service.forgotPassword('ada@example.com'))
            )
        ).rejects.toThrow('too many attempts')
    })
})
