import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { appConfig } from '@deployer/nest-schema/global/platform/app-config'
import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/**
 * Per-user attention state: the seen watermark and the quieted rows.
 *
 * ── WHY ONE ROW PER USER ────────────────────────────────────────────────────
 * `seen` is a WATERMARK, not a per-row flag (46:130-132), so remembering it is one
 * value, written once per "mark all read". Snooze and dismiss are still per user
 * and keyed by FINGERPRINT: a row whose evidence changes has a different
 * fingerprint, so the stored entry stops matching and the row reopens by itself —
 * no cleanup job.
 *
 * ── WHY `app_config` AND NOT A NEW TABLE ────────────────────────────────────
 * The BFF must persist this and the owned paths of this change do not include the
 * shared schema or its migrations. `app_config` is the platform's key-value store
 * and already backs runtime settings, so a namespaced key is a correct store with
 * no migration. The ceiling is one JSON blob per user and no cross-user query;
 * when the inbox gains history/filters that need one, add an
 * `attention_user_state` table and migrate these keys.
 */
const attentionStateSchema = z.object({
    /** ISO watermark: every row created at or before it has been seen. */
    seenAt: z.string().nullable(),
    /** fingerprint → ISO until. */
    snoozed: z.record(z.string(), z.string()),
    /** fingerprints quieted until their evidence changes. */
    dismissed: z.array(z.string()),
})

export type AttentionState = z.output<typeof attentionStateSchema>

const EMPTY_STATE: AttentionState = {
    seenAt: null,
    snoozed: {},
    dismissed: [],
}

const KEY_PREFIX = 'attention.user.'

const describe = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

class AttentionStateServiceImpl {
    /** Constructor state so a spec can pass its own; the module wires the default. */
    constructor(private readonly empty: AttentionState = EMPTY_STATE) {}

    private key(userId: string): string {
        return `${KEY_PREFIX}${userId}`
    }

    /** The user's state, or the empty state when absent/unreadable. Never fails. */
    load(userId: string): Effect.Effect<AttentionState, never, DatabasePort> {
        return this.read(userId).pipe(
            Effect.catch((cause: unknown) =>
                Effect.logWarning(
                    `Ignoring unreadable attention state: ${describe(cause)}`
                ).pipe(Effect.as(this.empty))
            )
        )
    }

    /**
     * The same read with the failure kept.
     *
     * A write must not proceed on a state it could not read: overwriting the stored
     * blob with the empty state would silently erase the user's dismissals.
     */
    private read(
        userId: string
    ): Effect.Effect<AttentionState, StorageFailure, DatabasePort> {
        return Effect.gen({ self: this }, function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select({ value: appConfig.value })
                    .from(appConfig)
                    .where(eq(appConfig.key, this.key(userId)))
                    .limit(1)
            )

            const value = rows[0]?.value
            if (value === undefined) return this.empty
            return yield* Effect.try({
                try: () => attentionStateSchema.parse(JSON.parse(value)),
                catch: (cause) => new StorageFailure({ cause }),
            })
        })
    }

    private save(
        userId: string,
        state: AttentionState
    ): Effect.Effect<void, StorageFailure, DatabasePort> {
        return Effect.gen({ self: this }, function* () {
            const database = yield* DatabasePort
            const value = JSON.stringify(state)
            yield* storage(database, (db) =>
                db
                    .insert(appConfig)
                    .values({
                        key: this.key(userId),
                        value,
                        description: 'Operations inbox state (per user)',
                        updatedBy: userId,
                    })
                    .onConflictDoUpdate({
                        target: appConfig.key,
                        set: {
                            value,
                            updatedAt: new Date(),
                            updatedBy: userId,
                        },
                    })
            )
        })
    }

    /** One write: the new watermark for the whole queue. */
    markSeen(
        userId: string
    ): Effect.Effect<string, StorageFailure, DatabasePort> {
        return Effect.gen({ self: this }, function* () {
            const seenAt = new Date().toISOString()
            const state = yield* this.read(userId)
            yield* this.save(userId, { ...state, seenAt })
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
            const state = yield* this.read(userId)
            const now = Date.now()
            const snoozed = Object.fromEntries(
                Object.entries(state.snoozed).filter(
                    ([, value]) => Date.parse(value) > now
                )
            )
            yield* this.save(userId, {
                ...state,
                snoozed: { ...snoozed, [fingerprint]: until },
            })
        })
    }

    /** Dismiss one fingerprint until its evidence changes. */
    dismiss(
        userId: string,
        fingerprint: string
    ): Effect.Effect<void, StorageFailure, DatabasePort> {
        return Effect.gen({ self: this }, function* () {
            const state = yield* this.read(userId)
            if (state.dismissed.includes(fingerprint)) return
            yield* this.save(userId, {
                ...state,
                dismissed: [...state.dismissed, fingerprint],
            })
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
        return Effect.gen({ self: this }, function* () {
            const state = yield* this.read(userId)
            const snoozed = Object.fromEntries(
                Object.entries(state.snoozed).filter(
                    ([key]) => key !== fingerprint
                )
            )
            const dismissed = state.dismissed.filter(
                (key) => key !== fingerprint
            )
            if (
                dismissed.length === state.dismissed.length &&
                Object.keys(snoozed).length ===
                    Object.keys(state.snoozed).length
            ) {
                return
            }
            yield* this.save(userId, { ...state, snoozed, dismissed })
        })
    }
}

export type AttentionStateServiceShape = AttentionStateServiceImpl

export class AttentionStateService extends Context.Service<
    AttentionStateService,
    AttentionStateServiceShape
>()('bff/AttentionStateService') {
    static readonly live = AttentionStateServiceImpl
}
