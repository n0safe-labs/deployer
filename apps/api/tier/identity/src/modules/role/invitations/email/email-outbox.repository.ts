import { and, desc, eq, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    authEmailDeliveries,
    authEmailOutbox,
    type AuthEmailOutboxRow,
} from '@deployer/schema/global/identity/auth-email'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

/** A durable failure of the outbox store, not of a delivery. */
export class EmailOutboxFailure {
    readonly cause: unknown

    constructor(cause: unknown) {
        this.cause = cause
    }
}

export type PendingEmail = {
    readonly id: string
    readonly kind: string
    readonly recipient: string
    readonly subject: string
    readonly bodyText: string
    readonly bodyHtml: string
    readonly attempts: number
}

function toPending(row: AuthEmailOutboxRow): PendingEmail {
    return {
        id: row.id,
        kind: row.kind,
        recipient: row.recipient,
        subject: row.subject,
        bodyText: row.bodyText,
        bodyHtml: row.bodyHtml,
        attempts: row.attempts,
    }
}

function attempt<T>(
    operation: () => Promise<T>
): Effect.Effect<T, EmailOutboxFailure> {
    return fromAbortable(operation, (cause) => new EmailOutboxFailure(cause))
}

export type EnqueueEmailInput = {
    readonly kind: string
    readonly template: string
    readonly recipient: string
    readonly subject: string
    readonly bodyText: string
    readonly bodyHtml: string
    readonly payload?: Readonly<Record<string, unknown>>
    /** One message per key: a retried invitation create does not send twice. */
    readonly dedupeKey: string
    /** Replace an existing outbox row (invitation resend rotates the link and re-sends). */
    readonly refresh?: boolean
}

export type EmailOutboxRepositoryShape = {
    /** Idempotent on `dedupeKey`; returns the existing row's id when the message was already queued. */
    readonly enqueue: (
        input: EnqueueEmailInput
    ) => Effect.Effect<
        { readonly id: string },
        EmailOutboxFailure,
        DatabasePort
    >
    readonly due: (
        limit: number,
        now: Date
    ) => Effect.Effect<PendingEmail[], EmailOutboxFailure, DatabasePort>
    readonly markSending: (
        id: string
    ) => Effect.Effect<void, EmailOutboxFailure, DatabasePort>
    readonly markSent: (
        id: string
    ) => Effect.Effect<void, EmailOutboxFailure, DatabasePort>
    readonly markFailed: (
        id: string,
        input: {
            readonly error: string
            readonly nextAttemptAt: Date
            /** False once the attempt budget is spent: the row stays `failed` and is not retried. */
            readonly retry: boolean
        }
    ) => Effect.Effect<void, EmailOutboxFailure, DatabasePort>
    readonly recordDelivery: (input: {
        readonly outboxId: string
        readonly status: 'sent' | 'failed'
        readonly error?: string
    }) => Effect.Effect<void, EmailOutboxFailure, DatabasePort>
    readonly recent: (limit: number) => Effect.Effect<
        readonly {
            readonly id: string
            readonly kind: string
            readonly recipient: string
            readonly subject: string
            readonly status: string
            readonly attempts: number
            readonly lastError: string | null
            readonly sentAt: Date | null
            readonly createdAt: Date
        }[],
        EmailOutboxFailure,
        DatabasePort
    >
}

/** The outbox and delivery ledger (`AUTH-015`): this is a queue, the SMTP client is the transport. */
export class EmailOutboxRepository extends Context.Service<
    EmailOutboxRepository,
    EmailOutboxRepositoryShape
>()('identity/EmailOutboxRepository') {
    static readonly live = class EmailOutboxRepositoryImpl implements EmailOutboxRepositoryShape {
        enqueue(
            input: EnqueueEmailInput
        ): ReturnType<EmailOutboxRepositoryShape['enqueue']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const values = {
                    kind: input.kind,
                    template: input.template,
                    recipient: input.recipient,
                    subject: input.subject,
                    bodyText: input.bodyText,
                    bodyHtml: input.bodyHtml,
                    ...(input.payload === undefined
                        ? {}
                        : { payload: input.payload }),
                    dedupeKey: input.dedupeKey,
                }
                if (input.refresh === true) {
                    const refreshed = yield* attempt(() =>
                        db
                            .insert(authEmailOutbox)
                            .values(values)
                            .onConflictDoUpdate({
                                target: authEmailOutbox.dedupeKey,
                                set: {
                                    ...values,
                                    status: 'pending',
                                    attempts: 0,
                                    nextAttemptAt: new Date(),
                                    lastError: null,
                                    sentAt: null,
                                },
                            })
                            .returning({ id: authEmailOutbox.id })
                    )
                    return { id: refreshed[0]?.id ?? '' }
                }
                const rows = yield* attempt(() =>
                    db
                        .insert(authEmailOutbox)
                        .values(values)
                        .onConflictDoNothing({
                            target: authEmailOutbox.dedupeKey,
                        })
                        .returning({ id: authEmailOutbox.id })
                )
                const created = rows[0]
                if (created !== undefined) return { id: created.id }
                const existing = yield* attempt(() =>
                    db
                        .select({ id: authEmailOutbox.id })
                        .from(authEmailOutbox)
                        .where(eq(authEmailOutbox.dedupeKey, input.dedupeKey))
                        .limit(1)
                )
                return { id: existing[0]?.id ?? '' }
            })
        }

        due(
            limit: number,
            now: Date
        ): ReturnType<EmailOutboxRepositoryShape['due']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select()
                        .from(authEmailOutbox)
                        .where(
                            and(
                                eq(authEmailOutbox.status, 'pending'),
                                lte(authEmailOutbox.nextAttemptAt, now)
                            )
                        )
                        .orderBy(authEmailOutbox.nextAttemptAt)
                        .limit(Math.min(Math.max(limit, 1), 100))
                )
                return rows.map(toPending)
            })
        }

        markSending(
            id: string
        ): ReturnType<EmailOutboxRepositoryShape['markSending']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                yield* attempt(() =>
                    db
                        .update(authEmailOutbox)
                        .set({
                            status: 'sending',
                            attempts: sql`${authEmailOutbox.attempts} + 1`,
                        })
                        .where(eq(authEmailOutbox.id, id))
                )
            })
        }

        markSent(
            id: string
        ): ReturnType<EmailOutboxRepositoryShape['markSent']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                yield* attempt(() =>
                    db
                        .update(authEmailOutbox)
                        .set({
                            status: 'sent',
                            sentAt: new Date(),
                            lastError: null,
                        })
                        .where(eq(authEmailOutbox.id, id))
                )
            })
        }

        markFailed(
            id: string,
            input: {
                readonly error: string
                readonly nextAttemptAt: Date
                readonly retry: boolean
            }
        ): ReturnType<EmailOutboxRepositoryShape['markFailed']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                yield* attempt(() =>
                    db
                        .update(authEmailOutbox)
                        .set({
                            status: input.retry ? 'pending' : 'failed',
                            lastError: input.error,
                            nextAttemptAt: input.nextAttemptAt,
                        })
                        .where(eq(authEmailOutbox.id, id))
                )
            })
        }

        recordDelivery(
            input: Parameters<EmailOutboxRepositoryShape['recordDelivery']>[0]
        ): ReturnType<EmailOutboxRepositoryShape['recordDelivery']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                yield* attempt(() =>
                    db.insert(authEmailDeliveries).values({
                        outboxId: input.outboxId,
                        status: input.status,
                        ...(input.error === undefined
                            ? {}
                            : { error: input.error }),
                    })
                )
            })
        }

        recent(
            limit: number
        ): ReturnType<EmailOutboxRepositoryShape['recent']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .select({
                            id: authEmailOutbox.id,
                            kind: authEmailOutbox.kind,
                            recipient: authEmailOutbox.recipient,
                            subject: authEmailOutbox.subject,
                            status: authEmailOutbox.status,
                            attempts: authEmailOutbox.attempts,
                            lastError: authEmailOutbox.lastError,
                            sentAt: authEmailOutbox.sentAt,
                            createdAt: authEmailOutbox.createdAt,
                        })
                        .from(authEmailOutbox)
                        .orderBy(desc(authEmailOutbox.createdAt))
                        .limit(Math.min(Math.max(limit, 1), 100))
                )
                return rows
            })
        }
    }
}
