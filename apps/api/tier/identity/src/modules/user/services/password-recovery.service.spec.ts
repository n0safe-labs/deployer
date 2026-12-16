import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
} from '@n0safe-labs/effect-core'

import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { EmailOutboxService } from '@identity/modules/role/invitations/email/email-outbox.service'
import { AttemptThrottle } from '@identity/modules/role/invitations/identity-attempt-throttle.service'

import {
    PasswordRecoveryRateLimited,
    PasswordResetInvalid,
} from '../domain/recovery.errors'
import { UserRepository } from '../repositories/user.repository'

import {
    PasswordRecoveryService,
    resolveRecoveryMailTransport,
} from './password-recovery.service'

function makeDb(rows: { value: string; expiresAt: Date }[] = []) {
    const tx = {
        delete: vi.fn(() => ({
            where: vi.fn(() => Promise.resolve()),
        })),
        insert: vi.fn(() => ({
            values: vi.fn(() => Promise.resolve()),
        })),
    }
    const limit = vi.fn(() => Promise.resolve(rows))
    const where = vi.fn(() => ({ limit }))
    const from = vi.fn(() => ({ where }))
    const db = {
        transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
            fn(tx)
        ),
        select: vi.fn(() => ({ from })),
        delete: vi.fn(() => ({
            where: vi.fn(() => Promise.resolve()),
        })),
    }
    return { db, tx, where, from, limit }
}

function setup(
    options: {
        foundUser?: { id: string; email: string } | null
        throttle?: (input: unknown) => {
            allowed: boolean
            remaining?: number
            retryAfterSeconds?: number
        }
        verificationRows?: { value: string; expiresAt: Date }[]
        resetPassword?: () => Promise<void>
        queueResult?: {
            outboxId: string
            delivered: boolean
            reason: string | null
        }
    } = {}
) {
    const database = makeDb(options.verificationRows ?? [])
    const repo = {
        findByEmail: vi.fn(() =>
            Effect.succeed(
                options.foundUser === null
                    ? null
                    : (options.foundUser ?? {
                          id: 'user-1',
                          email: 'ada@example.com',
                      })
            )
        ),
        revokeCredentials: vi.fn(() => Effect.void),
    }
    const consume = vi.fn((input: unknown) =>
        Effect.succeed(
            options.throttle?.(input) ?? { allowed: true, remaining: 4 }
        )
    )
    const queueMessage = vi.fn((_input: unknown) =>
        Effect.succeed(
            options.queueResult ?? {
                outboxId: 'outbox-1',
                delivered: false,
                reason: 'mail_transport_missing: test',
            }
        )
    )
    const resetPassword = vi.fn(
        options.resetPassword ?? (() => Promise.resolve())
    )
    const core = { api: { resetPassword } }

    const service = new PasswordRecoveryService.live()

    const provide = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | DatabasePort
            | UserRepository
            | AttemptThrottle
            | EmailOutboxService
            | AuthCoreService
            | CurrentActor
            | Correlation
            | HttpRequest
        >
    ) =>
        effect.pipe(
            Effect.provideService(DatabasePort, { db: database.db } as never),
            Effect.provideService(UserRepository, repo as never),
            Effect.provideService(AttemptThrottle, { consume } as never),
            Effect.provideService(EmailOutboxService, {
                queueMessage,
                queueInvitation: vi.fn(),
            } as never),
            Effect.provideService(AuthCoreService, core as never),
            Effect.provideService(CurrentActor, {
                kind: 'system',
                id: 'system',
            } as never),
            Effect.provideService(Correlation, { id: 'test' }),
            Effect.provideService(HttpRequest, systemRequest)
        )

    return {
        service,
        provide,
        database,
        repo,
        consume,
        queueMessage,
        resetPassword,
    }
}

describe('resolveRecoveryMailTransport', () => {
    it('prefers a configured webhook, then SMTP, else names the missing transport', () => {
        expect(
            resolveRecoveryMailTransport({
                MAIL_WEBHOOK_URL: 'https://mail.example/send',
                SMTP_HOST: 'smtp.example.com',
            })
        ).toEqual({ transport: 'webhook', reason: null })
        expect(
            resolveRecoveryMailTransport({
                SMTP_HOST: 'smtp.example.com',
                SMTP_FROM: 'alerts@example.com',
            })
        ).toEqual({ transport: 'smtp', reason: null })
        const unavailable = resolveRecoveryMailTransport({})
        expect(unavailable.transport).toBeNull()
        expect(unavailable.reason).toContain('smtp_not_configured')
    })
})

describe('PasswordRecoveryService', () => {
    const savedEnv = {
        MAIL_WEBHOOK_URL: process.env.MAIL_WEBHOOK_URL,
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- spec restores the runtime SMTP env it mutates
        SMTP_HOST: process.env.SMTP_HOST,
        APP_URL: process.env.APP_URL,
        NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    }

    beforeEach(() => {
        delete process.env.MAIL_WEBHOOK_URL
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- spec restores the runtime SMTP env it mutates
        delete process.env.SMTP_HOST
        delete process.env.APP_URL
        delete process.env.NEXT_PUBLIC_APP_URL
    })

    afterEach(() => {
        for (const [key, value] of Object.entries(savedEnv)) {
            if (value === undefined) Reflect.deleteProperty(process.env, key)
            else process.env[key] = value
        }
    })

    it('reports transport capability honestly and ties email-change to it', () => {
        const { service } = setup()
        const unavailable = Effect.runSync(service.status())
        expect(unavailable).toMatchObject({
            mailTransport: 'unavailable',
            emailChangeAvailable: false,
        })
        expect(unavailable.reason).toContain('mail_transport_missing')

        process.env.MAIL_WEBHOOK_URL = 'https://mail.example/send'
        expect(Effect.runSync(service.status())).toEqual({
            mailTransport: 'configured',
            reason: null,
            emailChangeAvailable: true,
        })
    })

    it('stores a hashed-token-compatible verification row and queues the reset email', async () => {
        process.env.MAIL_WEBHOOK_URL = 'https://mail.example/send'
        process.env.APP_URL = 'https://web.example.com'
        const ctx = setup()
        const result = await Effect.runPromise(
            ctx.provide(
                ctx.service.requestPasswordReset({
                    email: 'Ada@Example.com',
                    ip: '10.0.0.1',
                })
            )
        )

        expect(result).toEqual({
            accepted: true,
            delivery: 'queued',
            reason: null,
            manualPath: null,
        })
        expect(ctx.database.db.transaction).toHaveBeenCalled()
        expect(ctx.database.tx.insert).toHaveBeenCalled()
        expect(ctx.repo.findByEmail).toHaveBeenCalledWith('ada@example.com')
        expect(ctx.queueMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'password-reset',
                template: 'password-reset',
                recipient: 'ada@example.com',
                bodyText: expect.stringContaining(
                    'https://web.example.com/reset-password?token='
                ),
            })
        )
        const payload = ctx.queueMessage.mock.calls[0]?.[0] as {
            payload?: Record<string, unknown>
            bodyText: string
        }
        expect(JSON.stringify(payload.payload)).not.toContain('token')
        expect(ctx.consume).toHaveBeenCalledTimes(2)
    })

    it('answers identically for an unknown email (anti-enumeration)', async () => {
        process.env.MAIL_WEBHOOK_URL = 'https://mail.example/send'
        process.env.APP_URL = 'https://web.example.com'
        const known = setup()
        const unknown = setup({ foundUser: null })

        const knownAnswer = await Effect.runPromise(
            known.provide(
                known.service.requestPasswordReset({
                    email: 'ada@example.com',
                })
            )
        )
        const unknownAnswer = await Effect.runPromise(
            unknown.provide(
                unknown.service.requestPasswordReset({
                    email: 'nobody@example.com',
                })
            )
        )

        expect(unknownAnswer).toEqual(knownAnswer)
        expect(unknown.queueMessage).not.toHaveBeenCalled()
        expect(unknown.database.db.transaction).not.toHaveBeenCalled()
    })

    it('reports unavailable without pretending delivery when no transport exists', async () => {
        const ctx = setup()
        const result = await Effect.runPromise(
            ctx.provide(
                ctx.service.requestPasswordReset({ email: 'ada@example.com' })
            )
        )
        expect(result.delivery).toBe('unavailable')
        expect(result.reason).toContain('mail_transport_missing')
        expect(result.manualPath).not.toBeNull()
        expect(ctx.queueMessage).toHaveBeenCalled()
    })

    it('refuses too many requests with the typed rate-limit error', async () => {
        const ctx = setup({
            throttle: () => ({ allowed: false, retryAfterSeconds: 300 }),
        })
        const failure = await Effect.runPromise(
            Effect.flip(
                ctx.provide(
                    ctx.service.requestPasswordReset({
                        email: 'ada@example.com',
                    })
                )
            )
        )
        expect(failure).toBeInstanceOf(PasswordRecoveryRateLimited)
        expect(ctx.repo.findByEmail).not.toHaveBeenCalled()
        expect(ctx.queueMessage).not.toHaveBeenCalled()
    })

    it('confirms a reset through Better Auth and revokes remaining credentials', async () => {
        const ctx = setup({
            verificationRows: [
                {
                    value: 'user-1',
                    expiresAt: new Date(Date.now() + 60_000),
                },
            ],
        })
        const result = await Effect.runPromise(
            ctx.provide(
                ctx.service.confirmPasswordReset({
                    token: 't'.repeat(40),
                    newPassword: 'correct horse battery',
                })
            )
        )

        expect(result).toEqual({ reset: true })
        expect(ctx.resetPassword).toHaveBeenCalledWith({
            body: {
                newPassword: 'correct horse battery',
                token: 't'.repeat(40),
            },
        })
        expect(ctx.repo.revokeCredentials).toHaveBeenCalledWith('user-1')
    })

    it('refuses an expired or missing reset token', async () => {
        const expired = setup({
            verificationRows: [
                {
                    value: 'user-1',
                    expiresAt: new Date(Date.now() - 1000),
                },
            ],
        })
        const failure = await Effect.runPromise(
            Effect.flip(
                expired.provide(
                    expired.service.confirmPasswordReset({
                        token: 't'.repeat(40),
                        newPassword: 'correct horse battery',
                    })
                )
            )
        )
        expect(failure).toBeInstanceOf(PasswordResetInvalid)
        expect(expired.resetPassword).not.toHaveBeenCalled()

        const missing = setup({ verificationRows: [] })
        await expect(
            Effect.runPromise(
                Effect.flip(
                    missing.provide(
                        missing.service.confirmPasswordReset({
                            token: 't'.repeat(40),
                            newPassword: 'correct horse battery',
                        })
                    )
                )
            )
        ).resolves.toBeInstanceOf(PasswordResetInvalid)
    })

    it('maps Better Auth invalid-token and password-policy refusals to typed errors', async () => {
        const invalid = setup({
            verificationRows: [
                {
                    value: 'user-1',
                    expiresAt: new Date(Date.now() + 60_000),
                },
            ],
            resetPassword: () =>
                Promise.reject(
                    Object.assign(new Error('invalid token'), {
                        status: 'BAD_REQUEST',
                        body: { code: 'INVALID_TOKEN' },
                    })
                ),
        })
        await expect(
            Effect.runPromise(
                Effect.flip(
                    invalid.provide(
                        invalid.service.confirmPasswordReset({
                            token: 't'.repeat(40),
                            newPassword: 'correct horse battery',
                        })
                    )
                )
            )
        ).resolves.toBeInstanceOf(PasswordResetInvalid)

        const policy = setup({
            verificationRows: [
                {
                    value: 'user-1',
                    expiresAt: new Date(Date.now() + 60_000),
                },
            ],
            resetPassword: () =>
                Promise.reject(
                    Object.assign(new Error('password too short'), {
                        status: 'BAD_REQUEST',
                        body: { code: 'PASSWORD_TOO_SHORT' },
                    })
                ),
        })
        const failure = await Effect.runPromise(
            Effect.flip(
                policy.provide(
                    policy.service.confirmPasswordReset({
                        token: 't'.repeat(40),
                        newPassword: 'short',
                    })
                )
            )
        )
        expect(failure).toBeInstanceOf(PasswordResetInvalid)
        expect(failure.publicMessage()).toContain('policy')
    })

    it('rate-limits reset confirmation attempts', async () => {
        const ctx = setup({
            throttle: () => ({ allowed: false, retryAfterSeconds: 120 }),
        })
        await expect(
            Effect.runPromise(
                Effect.flip(
                    ctx.provide(
                        ctx.service.confirmPasswordReset({
                            token: 't'.repeat(40),
                            newPassword: 'correct horse battery',
                        })
                    )
                )
            )
        ).resolves.toBeInstanceOf(PasswordRecoveryRateLimited)
    })
})
