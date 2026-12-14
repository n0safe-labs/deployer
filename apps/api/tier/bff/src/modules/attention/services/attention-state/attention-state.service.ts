import { Context, Effect } from 'effect'

import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import {
    AttentionItemRepository,
    type AttentionItemRepositoryShape,
} from '../../repositories/attention-item.repository'

import type {
    AttentionRow,
    AttentionUserWrite,
} from '../../attention-item.model'

/**
 * Per-user attention state, read from the `attention_items` overrides.
 *
 * ── WHY THIS SHAPE STILL EXISTS ────────────────────────────────────────────
 * The Board (`BoardModule`) reads the old `AttentionStateService` shape and its
 * module declares the provider; that module is not part of this change. Keeping
 * the shape while moving the STORAGE to `attention_items` means one durable source
 * of truth for the Board and the inbox, no second state store, and no edit to a
 * module this workstream does not own.
 *
 * ── WHY A CONSTRUCTOR-DEFAULTED REPOSITORY ─────────────────────────────────
 * The tag is a stateless constant: Nest instantiates it with no arguments and a
 * spec passes its own fake. The repository is the only collaborator, so a default
 * instance is enough; nothing is built at the composition root.
 *
 * ── WHY `seenAt` IS THE MAX OF THE PER-ROW STAMPS ──────────────────────────
 * A watermark is only ever asked one question by the old shape: was this row new
 * when the person last marked the queue seen? The newest per-row stamp answers it,
 * and because the derived row's fingerprint moves with its evidence, a new
 * generation is newer than the watermark and reopens.
 */
const EMPTY_STATE: AttentionState = {
    seenAt: null,
    snoozed: {},
    dismissed: [],
}

export type AttentionState = {
    /** ISO watermark: every row whose `createdAt` is at or before it was seen. */
    readonly seenAt: string | null
    /** fingerprint → ISO until. */
    readonly snoozed: Record<string, string>
    /** fingerprints quieted until their evidence changes. */
    readonly dismissed: string[]
}

/** A row of a person's override, copied from the shared condition it overrides. */
export function attentionUserWriteOf(
    shared: AttentionRow,
    state: {
        readonly userId: string
        readonly seenAt: string | null
        readonly snoozedUntil: string | null
        readonly dismissedAt: string | null
        readonly snoozedByUserId?: string | null | undefined
        readonly snoozeReason?: string | null | undefined
        readonly ownerUserId?: string | null | undefined
    }
): AttentionUserWrite {
    return {
        userId: state.userId,
        conditionId: shared.conditionId,
        fingerprint: shared.fingerprint,
        kind: shared.kind,
        sourceType: shared.sourceType,
        sourceId: shared.sourceId,
        projectId: shared.projectId,
        serviceId: shared.serviceId,
        severity: shared.severity,
        title: shared.title,
        detail: shared.detail,
        href: shared.href,
        ownerCapability: shared.ownerCapability,
        ownerUserId:
            state.ownerUserId !== undefined
                ? state.ownerUserId
                : shared.ownerUserId,
        firstSeenAt: shared.firstSeenAt,
        lastSeenAt: shared.lastSeenAt,
        resolvedAt: shared.resolvedAt,
        seenAt: state.seenAt,
        snoozedUntil: state.snoozedUntil,
        snoozedByUserId: state.snoozedByUserId ?? null,
        snoozeReason: state.snoozeReason ?? null,
        dismissedAt: state.dismissedAt,
    }
}

const describe = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

class AttentionStateServiceImpl {
    /** Constructor state so a spec can pass its own; the module wires the default. */
    constructor(
        private readonly repository: AttentionItemRepositoryShape = new AttentionItemRepository.live()
    ) {}

    /** The user's state, or the empty state when absent/unreadable. Never fails. */
    load(userId: string): Effect.Effect<AttentionState, never, DatabasePort> {
        return this.read(userId).pipe(
            Effect.catch((cause: unknown) =>
                Effect.logWarning(
                    `Ignoring unreadable attention state: ${describe(cause)}`
                ).pipe(Effect.as(EMPTY_STATE))
            )
        )
    }

    /**
     * The same read with the failure kept.
     *
     * A write must not proceed on a state it could not read: overwriting the stored
     * rows with the empty state would silently erase the user's dismissals.
     */
    private read(
        userId: string
    ): Effect.Effect<AttentionState, StorageFailure, DatabasePort> {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* this.repository.listUserRows(userId)
            const seenAt = rows
                .map((row) => row.seenAt)
                .filter((value): value is string => value !== null)
                .sort()
                .at(-1)
            return {
                seenAt: seenAt ?? null,
                snoozed: Object.fromEntries(
                    rows.flatMap((row) =>
                        row.snoozedUntil === null
                            ? []
                            : [[row.fingerprint, row.snoozedUntil] as const]
                    )
                ),
                dismissed: rows.flatMap((row) =>
                    row.dismissedAt === null ? [] : [row.fingerprint]
                ),
            }
        })
    }

    /**
     * One write for the whole queue: stamp every open shared row as seen.
     *
     * A row that appears after this call has no stamp, which is what makes it
     * new. Rows already dismissed keep their dismissal — the upsert touches only
     * `seen_at` on conflict.
     */
    markSeen(
        userId: string
    ): Effect.Effect<string, StorageFailure, DatabasePort> {
        return Effect.gen({ self: this }, function* () {
            const seenAt = new Date().toISOString()
            const shared = yield* this.repository.listShared()
            yield* this.repository.upsertUserRows(
                shared.map((row) =>
                    attentionUserWriteOf(row, {
                        userId,
                        seenAt,
                        snoozedUntil: null,
                        dismissedAt: null,
                    })
                ),
                { seenAt }
            )
            return seenAt
        })
    }

    /** Quiet one fingerprint until `until` (already capped by the caller). */
    snooze(
        userId: string,
        fingerprint: string,
        until: string
    ): Effect.Effect<void, StorageFailure, DatabasePort> {
        return Effect.gen({ self: this }, function* () {
            const shared = yield* this.repository.findShared(fingerprint)
            // A fingerprint no open condition matches is inert: storing an override
            // for it would never render and would resurrect a stale quiet entry.
            if (shared === null) return
            yield* this.repository.upsertUserRows(
                [
                    attentionUserWriteOf(shared, {
                        userId,
                        seenAt: null,
                        snoozedUntil: until,
                        // The legacy path is reason-less: clear any owned
                        // snooze actor so a stale who/why cannot outlive it.
                        snoozedByUserId: null,
                        snoozeReason: null,
                        dismissedAt: null,
                    }),
                ],
                {
                    snoozedUntil: until,
                    snoozedByUserId: null,
                    snoozeReason: null,
                }
            )
        })
    }

    /** Dismiss one fingerprint until its evidence changes. */
    dismiss(
        userId: string,
        fingerprint: string
    ): Effect.Effect<void, StorageFailure, DatabasePort> {
        return Effect.gen({ self: this }, function* () {
            const shared = yield* this.repository.findShared(fingerprint)
            if (shared === null) return
            const dismissedAt = new Date().toISOString()
            yield* this.repository.upsertUserRows(
                [
                    attentionUserWriteOf(shared, {
                        userId,
                        seenAt: null,
                        snoozedUntil: null,
                        dismissedAt,
                    }),
                ],
                { dismissedAt }
            )
        })
    }

    /**
     * Put one fingerprint back in the open list: remove it from both quieted sets.
     *
     * Both are cleared in ONE write: a fingerprint can be snoozed and dismissed at
     * different times, and restoring must not leave the other entry behind.
     */
    restore(
        userId: string,
        fingerprint: string
    ): Effect.Effect<void, StorageFailure, DatabasePort> {
        return this.repository.updateUserState(userId, fingerprint, {
            snoozedUntil: null,
            // Who/why may only exist with a snooze (schema check): clear them.
            snoozedByUserId: null,
            snoozeReason: null,
            dismissedAt: null,
        })
    }

    /**
     * Assign a row (or unassign with null). The repository decides the
     * target: the shared row when one exists, else this person's own row.
     */
    assign(
        userId: string,
        fingerprint: string,
        ownerUserId: string | null
    ): Effect.Effect<
        'shared' | 'personal' | 'missing',
        StorageFailure,
        DatabasePort
    > {
        return this.repository.assignOwner(userId, fingerprint, ownerUserId)
    }

    /** Snooze with who-and-why; also works when only a personal row exists. */
    snoozeWithReason(
        userId: string,
        fingerprint: string,
        snooze: {
            readonly until: string
            readonly byUserId: string
            readonly reason: string
        }
    ): Effect.Effect<
        'shared' | 'personal' | 'missing',
        StorageFailure,
        DatabasePort
    > {
        return this.repository.setSnooze(userId, fingerprint, snooze)
    }
}

export type AttentionStateServiceShape = AttentionStateServiceImpl

export class AttentionStateService extends Context.Service<
    AttentionStateService,
    AttentionStateServiceShape
>()('bff/AttentionStateService') {
    static readonly live = AttentionStateServiceImpl
}
