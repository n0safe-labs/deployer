import { createHash } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { verification } from '@deployer/schema/global/identity/auth'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

export type AttemptThrottleResult =
    | { readonly allowed: true; readonly remaining: number }
    | { readonly allowed: false; readonly retryAfterSeconds: number }

export interface AttemptThrottleInput {
    /** Logical bucket, e.g. `password-reset:email:<hash>`. Never store raw emails or tokens. */
    readonly key: string
    readonly limit: number
    readonly windowMs: number
    readonly now?: Date
}

/**
 * Pure window arithmetic over a bucketed counter. `count` is the count BEFORE
 * this attempt; `expiresAt <= now` starts a fresh window.
 */
export function evaluateAttempt(input: {
    readonly now: Date
    readonly expiresAt: Date
    readonly count: number
    readonly limit: number
    readonly windowMs: number
}): {
    readonly result: AttemptThrottleResult
    readonly nextCount: number
    readonly nextExpiresAt: Date
} {
    const nowMs = input.now.getTime()
    const expired = input.expiresAt.getTime() <= nowMs
    if (expired) {
        return {
            result:
                input.limit > 0
                    ? {
                          allowed: true,
                          remaining: Math.max(0, input.limit - 1),
                      }
                    : {
                          allowed: false,
                          retryAfterSeconds: Math.max(
                              1,
                              Math.ceil(input.windowMs / 1000)
                          ),
                      },
            nextCount: 1,
            nextExpiresAt: new Date(nowMs + input.windowMs),
        }
    }
    if (input.count >= input.limit) {
        return {
            result: {
                allowed: false,
                retryAfterSeconds: Math.max(
                    1,
                    Math.ceil((input.expiresAt.getTime() - nowMs) / 1000)
                ),
            },
            nextCount: input.count,
            nextExpiresAt: input.expiresAt,
        }
    }
    const next = input.count + 1
    return {
        result: { allowed: true, remaining: Math.max(0, input.limit - next) },
        nextCount: next,
        nextExpiresAt: input.expiresAt,
    }
}

export function throttleBucketId(key: string): string {
    return `auth-throttle:${createHash('sha256').update(key, 'utf8').digest('hex')}`
}

export type AttemptThrottleShape = {
    readonly consume: (
        input: AttemptThrottleInput
    ) => Effect.Effect<AttemptThrottleResult, never, DatabasePort>
}

/**
 * Persisted, cross-replica attempt counter stored in the existing Better Auth
 * `verification` table under a deterministic primary-key id. A database failure
 * fails CLOSED (refuses the attempt) rather than opening a brute-force window.
 */
export class AttemptThrottle extends Context.Service<
    AttemptThrottle,
    AttemptThrottleShape
>()('identity/AttemptThrottle') {
    static readonly live = class AttemptThrottleImpl implements AttemptThrottleShape {
        consume(
            input: AttemptThrottleInput
        ): ReturnType<AttemptThrottleShape['consume']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const now = input.now ?? new Date()
                const id = throttleBucketId(input.key)
                const identifier = `auth-throttle:${id}`
                const denied: AttemptThrottleResult = {
                    allowed: false,
                    retryAfterSeconds: Math.max(
                        1,
                        Math.ceil(input.windowMs / 1000)
                    ),
                }
                const outcome = yield* fromAbortable(
                    (signal) =>
                        db.transaction(async (tx) => {
                            // Drizzle's builder takes no signal; check around each
                            // database round-trip so an interrupted fiber stops here.
                            signal.throwIfAborted()
                            const find = () =>
                                tx
                                    .select()
                                    .from(verification)
                                    .where(eq(verification.id, id))
                                    .limit(1)
                                    .for('update')
                            let row = (await find())[0]
                            signal.throwIfAborted()
                            if (row === undefined) {
                                const inserted = await tx
                                    .insert(verification)
                                    .values({
                                        id,
                                        identifier,
                                        value: '1',
                                        expiresAt: new Date(
                                            now.getTime() + input.windowMs
                                        ),
                                        createdAt: now,
                                        updatedAt: now,
                                    })
                                    .onConflictDoNothing({
                                        target: verification.id,
                                    })
                                    .returning({ id: verification.id })
                                signal.throwIfAborted()
                                if (inserted.length > 0) {
                                    return input.limit > 0
                                        ? {
                                              allowed: true as const,
                                              remaining: Math.max(
                                                  0,
                                                  input.limit - 1
                                              ),
                                          }
                                        : {
                                              allowed: false as const,
                                              retryAfterSeconds: Math.max(
                                                  1,
                                                  Math.ceil(
                                                      input.windowMs / 1000
                                                  )
                                              ),
                                          }
                                }
                                row = (await find())[0]
                                signal.throwIfAborted()
                                if (row === undefined) return denied
                            }
                            const parsed = Number.parseInt(row.value, 10)
                            const decision = evaluateAttempt({
                                now,
                                expiresAt: row.expiresAt,
                                count: Number.isFinite(parsed) ? parsed : 0,
                                limit: input.limit,
                                windowMs: input.windowMs,
                            })
                            if (decision.result.allowed) {
                                await tx
                                    .update(verification)
                                    .set({
                                        value: String(decision.nextCount),
                                        expiresAt: decision.nextExpiresAt,
                                        updatedAt: now,
                                    })
                                    .where(eq(verification.id, row.id))
                                signal.throwIfAborted()
                            }
                            return decision.result
                        }),
                    (cause) => cause
                ).pipe(Effect.catch(() => Effect.succeed(denied)))
                return outcome
            })
        }
    }
}
