import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { and, eq, like } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable, type Ambient } from '@n0safe-labs/effect-core'

import { renderPasswordResetEmail } from '@deployer/auth/server'
import { verification } from '@deployer/schema/global/identity/auth'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { resolveSmtpConfig } from '@deployer/shared/core/modules/notifications/channels/smtp/smtp'

import { EmailOutboxService } from '@identity/modules/role/invitations/email/email-outbox.service'
import { AttemptThrottle } from '@identity/modules/role/invitations/identity-attempt-throttle.service'

import {
    PasswordRecoveryRateLimited,
    PasswordResetInvalid,
    type PasswordRecoveryFailure,
} from '../domain/recovery.errors'
import { UserRepository } from '../repositories/user.repository'

/** How long a reset link lives. Matches Better Auth's default `resetPasswordTokenExpiresIn`. */
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000
export const PASSWORD_RESET_REQUEST_LIMIT = 5
export const PASSWORD_RESET_REQUEST_WINDOW_MS = 15 * 60 * 1000
export const PASSWORD_RESET_CONFIRM_LIMIT = 10
export const PASSWORD_RESET_CONFIRM_WINDOW_MS = 15 * 60 * 1000

export type RecoveryMailTransport =
    | { readonly transport: 'webhook' | 'smtp'; readonly reason: null }
    | { readonly transport: null; readonly reason: string }

/**
 * The same transport resolution as `makeMailSink`: a configured webhook wins,
 * otherwise SMTP. A dev-only log sink is not a deliverable mail transport, so it
 * does not enable recovery/email-change claims.
 */
export function resolveRecoveryMailTransport(
    env: Readonly<Record<string, string | undefined>>
): RecoveryMailTransport {
    const webhook = env.MAIL_WEBHOOK_URL?.trim()
    if (webhook !== undefined && webhook.length > 0) {
        return { transport: 'webhook', reason: null }
    }
    const smtp = resolveSmtpConfig(env)
    if (smtp.status === 'configured') {
        return { transport: 'smtp', reason: null }
    }
    return {
        transport: null,
        reason: `smtp_${smtp.status}: ${smtp.reason}`,
    }
}

export type PasswordRecoveryStatusResult = {
    readonly mailTransport: 'configured' | 'unavailable'
    readonly reason: string | null
    readonly emailChangeAvailable: boolean
}

export type PasswordResetRequestResult = {
    readonly accepted: true
    readonly delivery: 'sent' | 'queued' | 'unavailable'
    readonly reason: string | null
    readonly manualPath: string | null
}

export type PasswordRecoveryServiceShape = {
    readonly status: () => Effect.Effect<PasswordRecoveryStatusResult>
    readonly requestPasswordReset: (input: {
        readonly email: string
        readonly ip?: string | null
    }) => Effect.Effect<
        PasswordResetRequestResult,
        PasswordRecoveryFailure,
        | Ambient
        | DatabasePort
        | UserRepository
        | AttemptThrottle
        | EmailOutboxService
    >
    readonly confirmPasswordReset: (input: {
        readonly token: string
        readonly newPassword: string
        readonly ip?: string | null
    }) => Effect.Effect<
        { readonly reset: true },
        PasswordRecoveryFailure,
        | Ambient
        | DatabasePort
        | UserRepository
        | AttemptThrottle
        | AuthCoreService
    >
}

const sha256 = (value: string): string =>
    createHash('sha256').update(value, 'utf8').digest('hex')

function publicAppBaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
    const base = env.APP_URL ?? env.NEXT_PUBLIC_APP_URL
    return base === undefined || base.trim() === ''
        ? null
        : base.replace(/\/+$/, '')
}

const MANUAL_PATH =
    'ask an administrator to set a temporary password from Access → People'

type ResetFailureCode = 'invalid_token' | 'password_policy' | 'internal'

function resetFailureCode(error: unknown): ResetFailureCode {
    const body = (
        error as { body?: { code?: unknown; message?: unknown } } | null
    )?.body
    const code = typeof body?.code === 'string' ? body.code : ''
    if (code === 'PASSWORD_TOO_SHORT' || code === 'PASSWORD_TOO_LONG') {
        return 'password_policy'
    }
    if (
        code === 'INVALID_TOKEN' ||
        code === 'USER_NOT_FOUND' ||
        error instanceof Error
    ) {
        if (code === 'INVALID_TOKEN' || code === 'USER_NOT_FOUND') {
            return 'invalid_token'
        }
    }
    return 'internal'
}

/**
 * Account recovery: persisted reset tokens in Better Auth's `verification`
 * table, honest outbox delivery, persisted attempt throttling and atomic reset
 * through Better Auth's own `/reset-password` handler (which hashes with its
 * crypto, consumes the token and honours `revokeSessionsOnPasswordReset`).
 */
export class PasswordRecoveryService extends Context.Service<
    PasswordRecoveryService,
    PasswordRecoveryServiceShape
>()('identity/PasswordRecoveryService') {
    static readonly live = class PasswordRecoveryServiceImpl implements PasswordRecoveryServiceShape {
        status(): ReturnType<PasswordRecoveryServiceShape['status']> {
            const transport = resolveRecoveryMailTransport(process.env)
            return Effect.succeed({
                mailTransport:
                    transport.transport === null
                        ? ('unavailable' as const)
                        : ('configured' as const),
                reason:
                    transport.transport === null
                        ? `mail_transport_missing: ${transport.reason}`
                        : null,
                emailChangeAvailable: transport.transport !== null,
            })
        }

        requestPasswordReset(
            input: Parameters<
                PasswordRecoveryServiceShape['requestPasswordReset']
            >[0]
        ): ReturnType<PasswordRecoveryServiceShape['requestPasswordReset']> {
            return Effect.gen(function* () {
                const email = input.email.trim().toLowerCase()
                const now = new Date()
                const throttle = yield* AttemptThrottle

                const emailAttempt = yield* throttle.consume({
                    key: `password-reset-request:email:${sha256(email)}`,
                    limit: PASSWORD_RESET_REQUEST_LIMIT,
                    windowMs: PASSWORD_RESET_REQUEST_WINDOW_MS,
                    now,
                })
                if (!emailAttempt.allowed) {
                    return yield* new PasswordRecoveryRateLimited({
                        retryAfterSeconds: emailAttempt.retryAfterSeconds,
                        reason: `too many reset requests; retry in ${String(emailAttempt.retryAfterSeconds)} seconds`,
                    })
                }
                const ip = input.ip?.trim()
                if (ip !== undefined && ip.length > 0) {
                    const ipAttempt = yield* throttle.consume({
                        key: `password-reset-request:ip:${sha256(ip)}`,
                        limit: 20,
                        windowMs: PASSWORD_RESET_REQUEST_WINDOW_MS,
                        now,
                    })
                    if (!ipAttempt.allowed) {
                        return yield* new PasswordRecoveryRateLimited({
                            retryAfterSeconds: ipAttempt.retryAfterSeconds,
                            reason: `too many reset requests; retry in ${String(ipAttempt.retryAfterSeconds)} seconds`,
                        })
                    }
                }

                const transport = resolveRecoveryMailTransport(process.env)
                const base = publicAppBaseUrl()
                const unavailableReason =
                    transport.transport === null
                        ? `mail_transport_missing: ${transport.reason}`
                        : base === null
                          ? 'app_url_missing: APP_URL is not set, so the reset link cannot be built'
                          : null

                // Anti-enumeration: the returned shape depends only on deployment
                // configuration, never on whether the address exists.
                const answer: PasswordResetRequestResult =
                    unavailableReason === null
                        ? {
                              accepted: true,
                              delivery: 'queued',
                              reason: null,
                              manualPath: null,
                          }
                        : {
                              accepted: true,
                              delivery: 'unavailable',
                              reason: unavailableReason,
                              manualPath: MANUAL_PATH,
                          }

                const users = yield* UserRepository
                const account = yield* users
                    .findByEmail(email)
                    .pipe(
                        Effect.catch(() =>
                            Effect.die(
                                new Error(
                                    'could not read the account for password recovery'
                                )
                            )
                        )
                    )
                if (account === null) return answer

                const token = randomBytes(32).toString('base64url')
                const expiresAt = new Date(
                    now.getTime() + PASSWORD_RESET_TTL_MS
                )
                const { db } = yield* DatabasePort
                yield* fromAbortable(
                    (signal) =>
                        db.transaction(async (tx) => {
                            // Drizzle's builder takes no signal; check around each
                            // database round-trip so an interrupted fiber stops here.
                            signal.throwIfAborted()
                            await tx
                                .delete(verification)
                                .where(
                                    and(
                                        eq(verification.value, account.id),
                                        like(
                                            verification.identifier,
                                            'reset-password:%'
                                        )
                                    )
                                )
                            signal.throwIfAborted()
                            await tx.insert(verification).values({
                                id: randomUUID(),
                                identifier: `reset-password:${token}`,
                                value: account.id,
                                expiresAt,
                                createdAt: now,
                                updatedAt: now,
                            })
                            signal.throwIfAborted()
                        }),
                    (cause) => cause
                ).pipe(
                    Effect.catch(() =>
                        Effect.die(
                            new Error(
                                'could not persist the password reset token'
                            )
                        )
                    )
                )

                const url =
                    base === null
                        ? `/reset-password?token=${encodeURIComponent(token)}`
                        : `${base}/reset-password?token=${encodeURIComponent(token)}`
                const rendered = renderPasswordResetEmail({ url })
                const mailer = yield* EmailOutboxService
                yield* mailer
                    .queueMessage({
                        kind: 'password-reset',
                        template: 'password-reset',
                        recipient: email,
                        subject: rendered.subject,
                        bodyText: rendered.text,
                        bodyHtml: rendered.html,
                        payload: { purpose: 'password-reset' },
                        dedupeKey: `password-reset:${sha256(token)}`,
                    })
                    .pipe(
                        Effect.catch(() =>
                            Effect.die(
                                new Error(
                                    'could not queue the password reset email'
                                )
                            )
                        )
                    )
                return answer
            })
        }

        confirmPasswordReset(
            input: Parameters<
                PasswordRecoveryServiceShape['confirmPasswordReset']
            >[0]
        ): ReturnType<PasswordRecoveryServiceShape['confirmPasswordReset']> {
            return Effect.gen(function* () {
                const now = new Date()
                const throttle = yield* AttemptThrottle
                const tokenAttempt = yield* throttle.consume({
                    key: `password-reset-confirm:token:${sha256(input.token)}`,
                    limit: PASSWORD_RESET_CONFIRM_LIMIT,
                    windowMs: PASSWORD_RESET_CONFIRM_WINDOW_MS,
                    now,
                })
                if (!tokenAttempt.allowed) {
                    return yield* new PasswordRecoveryRateLimited({
                        retryAfterSeconds: tokenAttempt.retryAfterSeconds,
                        reason: `too many reset attempts; retry in ${String(tokenAttempt.retryAfterSeconds)} seconds`,
                    })
                }

                const { db } = yield* DatabasePort
                const rows = yield* fromAbortable(
                    async (signal) => {
                        // Drizzle's builder takes no signal; check before and after
                        // the read so an interrupted fiber stops here.
                        signal.throwIfAborted()
                        const found = await db
                            .select({
                                value: verification.value,
                                expiresAt: verification.expiresAt,
                            })
                            .from(verification)
                            .where(
                                eq(
                                    verification.identifier,
                                    `reset-password:${input.token}`
                                )
                            )
                            .limit(1)
                        signal.throwIfAborted()
                        return found
                    },
                    (cause) => cause
                ).pipe(Effect.catch(() => Effect.succeed([])))
                const record = rows[0]
                if (
                    record === undefined ||
                    record.expiresAt.getTime() <= now.getTime()
                ) {
                    return yield* new PasswordResetInvalid({
                        reason: 'this reset link is invalid or has expired',
                    })
                }
                const userId = record.value

                const core = yield* AuthCoreService
                const api = core.api as unknown as {
                    resetPassword: (args: {
                        body: { newPassword: string; token: string }
                    }) => Promise<unknown>
                }
                const outcome = yield* Effect.promise(async () => {
                    try {
                        await api.resetPassword({
                            body: {
                                newPassword: input.newPassword,
                                token: input.token,
                            },
                        })
                        return { ok: true as const }
                    } catch (error) {
                        return { ok: false as const, error }
                    }
                })
                if (!outcome.ok) {
                    const code = resetFailureCode(outcome.error)
                    if (code === 'internal') {
                        return yield* Effect.die(
                            new Error('password reset failed')
                        )
                    }
                    return yield* new PasswordResetInvalid({
                        reason:
                            code === 'password_policy'
                                ? 'the new password does not meet the policy'
                                : 'this reset link is invalid or has expired',
                    })
                }

                // Clear the remaining reset links for this account, and remove
                // API keys as well as sessions (Better Auth already removed
                // sessions via revokeSessionsOnPasswordReset).
                yield* fromAbortable(
                    async (signal) => {
                        // Drizzle's builder takes no signal; check before and after
                        // the delete so an interrupted fiber stops here.
                        signal.throwIfAborted()
                        await db
                            .delete(verification)
                            .where(
                                and(
                                    eq(verification.value, userId),
                                    like(
                                        verification.identifier,
                                        'reset-password:%'
                                    )
                                )
                            )
                        signal.throwIfAborted()
                    },
                    (cause) => cause
                ).pipe(Effect.catch(() => Effect.succeed(undefined)))
                const users = yield* UserRepository
                yield* users
                    .revokeCredentials(userId)
                    .pipe(Effect.catch(() => Effect.succeed(undefined)))

                // Audit is recorded by Better Auth's `onPasswordReset` hook
                // (wired in `packages/auth`), so the service does not add a
                // second `password-changed` row.
                return { reset: true as const }
            })
        }
    }
}
