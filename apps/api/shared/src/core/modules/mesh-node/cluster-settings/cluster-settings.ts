/**
 * ClusterSettings — the cluster-wide key/value store, as the API reads it.
 *
 * The settings live in the mesh roster: every agent holds all of them, any member may write one, and gossip converges them.
 * That makes them the right home for every fact that belongs to the CLUSTER rather than to the node the API happens to run
 * on (ingress lanes, the public edge's state, node doors): the API is a replicated swarm service and can be rescheduled
 * anywhere.
 *
 * The store is reached through this node's agent node door, served on a local socket, so a read never leaves the machine.
 * Every plane that keeps cluster state goes through here, so the parsing, the caller's default and the validation are
 * written once:
 *
 *   - no agent, or an agent in no cluster yet, reads as the caller's default; and writes FAIL: an operator's choice is
 *     never silently dropped;
 *   - a write is a compare-and-set on the key's revision (NET-049). A writer that supplies a stale revision is refused
 *     with the value it missed, so two concurrent writers cannot silently lose one write.
 */

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type {
    NodeDoorClient,
    NodeDoorSetting,
    NodeDoorWriteResult,
} from '@deployer/mesh-client'

import type z from 'zod/v4'

/** The cluster store could not be reached (the door failed) or refused a write (no agent on this node); the cause stays server-side. */
export class ClusterSettingsUnavailable extends domainError(
    'ClusterSettingsUnavailable',
    'dependency_missing'
)<{
    readonly operation: string
}>() {
    override publicMessage() {
        return `The cluster settings are unavailable (${this.operation}).`
    }
}

/** The writer's revision was stale: the value below is what the key holds now. */
export class ClusterSettingsConflict extends domainError(
    'ClusterSettingsConflict',
    'conflict'
)<{
    readonly key: string
    readonly expectedRevision: number | null
    readonly current: ClusterSettingEntry | null
}>() {
    override publicMessage() {
        return `The cluster setting ${this.key} changed since revision ${String(this.expectedRevision)}; reload and try again.`
    }
}

/** One setting as stored: the decoded value plus the stamp a compare-and-set writer needs. */
export type ClusterSettingEntry = {
    readonly value: unknown
    /** Zero on a key that predates compare-and-set. */
    readonly revision: number
    readonly updatedAt: number
    readonly writer: string
}

export type ClusterSettingsShape = {
    /** Whether the cluster store is reachable at all (an agent in a cluster). */
    readonly available: () => Effect.Effect<boolean, ClusterSettingsUnavailable>
    /** Every setting, decoded. A value that is not JSON is skipped and logged. */
    readonly readAll: () => Effect.Effect<
        Record<string, unknown>,
        ClusterSettingsUnavailable
    >
    /**
     * One setting with its revision, decoded. `null` when it is unset, when there is no cluster yet, or when the stored
     * value is not JSON (logged: a malformed value must not take a plane down).
     */
    readonly readEntry: (
        key: string
    ) => Effect.Effect<ClusterSettingEntry | null, ClusterSettingsUnavailable>
    /**
     * One setting, validated when a schema is given. `fallback` when it is unset, when there is no cluster yet, or when the
     * stored value does not match `schema` (logged: a malformed value must not take a plane down).
     */
    readonly read: <T>(
        key: string,
        schema: z.ZodType<T> | null,
        fallback: T
    ) => Effect.Effect<T, ClusterSettingsUnavailable>
    /**
     * Compare-and-set one setting. `expectedRevision` is the revision the caller read (`null` when the key must not
     * exist). Fails with `ClusterSettingsConflict` — carrying the current value — when it changed meanwhile, and with
     * `ClusterSettingsUnavailable` when there is no agent to write to, so a choice is never dropped.
     */
    readonly write: (
        key: string,
        value: unknown,
        expectedRevision: number | null
    ) => Effect.Effect<
        void,
        ClusterSettingsUnavailable | ClusterSettingsConflict
    >
}

export class ClusterSettings extends Context.Service<
    ClusterSettings,
    ClusterSettingsShape
>()('shared/ClusterSettings') {
    /**
     * The door is a constructor argument: it is a Promise-based client of the mesh package, not an
     * Effect tag, so the service that owns this node's door builds this one over it.
     */
    static readonly live = class ClusterSettingsImpl implements ClusterSettingsShape {
        constructor(private readonly door: NodeDoorClient) {}

        /** The node door is still a Promise-based client of the mesh package, so every call is lifted. */
        private lift<A>(
            operation: string,
            run: () => Promise<A>
        ): Effect.Effect<A, ClusterSettingsUnavailable> {
            return Effect.tryPromise({
                try: run,
                catch: (error) =>
                    new ClusterSettingsUnavailable({
                        operation:
                            error instanceof Error && error.message !== ''
                                ? `${operation}: ${error.message}`
                                : operation,
                    }),
            })
        }

        private readEntries(): Effect.Effect<
            Record<string, ClusterSettingEntry>,
            ClusterSettingsUnavailable
        > {
            return Effect.gen({ self: this }, function* () {
                const entries: Record<string, ClusterSettingEntry> = {}
                for (const setting of (yield* this.lift('read', () =>
                    this.door.settings()
                )) ?? []) {
                    const decoded = yield* Effect.try({
                        try: () => JSON.parse(setting.value) as unknown,
                        catch: (cause) => cause,
                    }).pipe(
                        Effect.map((value) => ({ ok: true as const, value })),
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `Ignoring malformed cluster setting ${setting.key}: ${cause instanceof Error ? cause.message : String(cause)}`
                            ).pipe(Effect.as({ ok: false as const }))
                        )
                    )
                    if (decoded.ok) {
                        entries[setting.key] = {
                            value: decoded.value,
                            revision: setting.revision ?? 0,
                            updatedAt: setting.updatedAt,
                            writer: setting.writer ?? '',
                        }
                    }
                }
                return entries
            })
        }

        /** A refusal arrives as a stored row, so the conflict can carry the value the writer missed. */
        private decodeCurrent(
            setting: NodeDoorSetting | null
        ): ClusterSettingEntry | null {
            if (setting === null) return null
            let value: unknown = setting.value
            try {
                value = JSON.parse(setting.value) as unknown
            } catch {
                // A malformed stored value is reported as the raw string: the conflict still tells the writer what won.
            }
            return {
                value,
                revision: setting.revision ?? 0,
                updatedAt: setting.updatedAt,
                writer: setting.writer ?? '',
            }
        }

        available(): Effect.Effect<boolean, ClusterSettingsUnavailable> {
            return this.lift('probe', () => this.door.settings()).pipe(
                Effect.map((settings) => settings !== null)
            )
        }

        readAll(): Effect.Effect<
            Record<string, unknown>,
            ClusterSettingsUnavailable
        > {
            return this.readEntries().pipe(
                Effect.map((entries) =>
                    Object.fromEntries(
                        Object.entries(entries).map(([key, entry]) => [
                            key,
                            entry.value,
                        ])
                    )
                )
            )
        }

        readEntry(
            key: string
        ): Effect.Effect<
            ClusterSettingEntry | null,
            ClusterSettingsUnavailable
        > {
            return this.readEntries().pipe(
                Effect.map((entries) => entries[key] ?? null)
            )
        }

        read<T>(
            key: string,
            schema: z.ZodType<T> | null,
            fallback: T
        ): Effect.Effect<T, ClusterSettingsUnavailable> {
            return Effect.gen({ self: this }, function* () {
                const entry = (yield* this.readEntries())[key]
                if (entry === undefined) return fallback
                if (schema === null) return entry.value as T
                const parsed = schema.safeParse(entry.value)
                if (parsed.success) return parsed.data
                yield* Effect.logError(
                    `Ignoring malformed cluster setting ${key}: ${parsed.error.message}`
                )
                return fallback
            })
        }

        write(
            key: string,
            value: unknown,
            expectedRevision: number | null
        ): Effect.Effect<
            void,
            ClusterSettingsUnavailable | ClusterSettingsConflict
        > {
            return this.lift<NodeDoorWriteResult | null>('written', () =>
                this.door.writeSetting(key, value, expectedRevision)
            ).pipe(
                Effect.flatMap(
                    (
                        result
                    ): Effect.Effect<
                        void,
                        ClusterSettingsUnavailable | ClusterSettingsConflict
                    > => {
                        if (result === null) {
                            return Effect.fail(
                                new ClusterSettingsUnavailable({
                                    operation: `no mesh agent on this node — cluster setting ${key} was not written`,
                                })
                            )
                        }
                        if (result.applied) return Effect.void
                        return Effect.fail(
                            new ClusterSettingsConflict({
                                key,
                                expectedRevision,
                                current: this.decodeCurrent(result.current),
                            })
                        )
                    }
                )
            )
        }
    }
}
