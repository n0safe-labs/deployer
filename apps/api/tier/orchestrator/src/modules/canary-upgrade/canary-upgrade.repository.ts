import { asc, desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { LocalDatabaseShape } from '@deployer/node-state'
import {
    canaryUpgradeAgentStep,
    canaryUpgradeEvent,
    canaryUpgradeRollout,
    canaryUpgradeSigningKey,
    type CanaryJsonRecord,
    type CanaryUpgradeAgentStepRow,
    type CanaryUpgradeEventRow,
    type CanaryUpgradeRolloutRow,
    type CanaryUpgradeSigningKeyRow,
} from '@deployer/schema/local/canary-upgrade'

export type NewCanaryUpgradeRollout = typeof canaryUpgradeRollout.$inferInsert
export type CanaryUpgradeRolloutPatch = Partial<
    Omit<NewCanaryUpgradeRollout, 'id'>
>
export type NewCanaryUpgradeAgentStep =
    typeof canaryUpgradeAgentStep.$inferInsert
export type NewCanaryUpgradeEventInput = Omit<
    typeof canaryUpgradeEvent.$inferInsert,
    'seq'
>
export type NewCanaryUpgradeSigningKey =
    typeof canaryUpgradeSigningKey.$inferInsert
export type CanaryUpgradeSigningKeyPatch = Partial<
    Omit<NewCanaryUpgradeSigningKey, 'kid'>
>

export type CanaryUpgradeRepositoryShape = {
    readonly createRollout: (
        row: NewCanaryUpgradeRollout
    ) => Effect.Effect<CanaryUpgradeRolloutRow | null>
    readonly findRollout: (
        rolloutId: string
    ) => Effect.Effect<CanaryUpgradeRolloutRow | null>
    readonly latestRollout: () => Effect.Effect<CanaryUpgradeRolloutRow | null>
    readonly updateRollout: (
        rolloutId: string,
        patch: CanaryUpgradeRolloutPatch
    ) => Effect.Effect<CanaryUpgradeRolloutRow | null>
    readonly upsertStep: (
        row: NewCanaryUpgradeAgentStep
    ) => Effect.Effect<CanaryUpgradeAgentStepRow | null>
    readonly listSteps: (
        rolloutId: string
    ) => Effect.Effect<CanaryUpgradeAgentStepRow[]>
    readonly appendEvent: (
        input: NewCanaryUpgradeEventInput
    ) => Effect.Effect<CanaryUpgradeEventRow | null>
    readonly listEvents: (
        rolloutId: string
    ) => Effect.Effect<CanaryUpgradeEventRow[]>
    readonly getSigningKey: () => Effect.Effect<CanaryUpgradeSigningKeyRow | null>
    readonly createSigningKey: (
        row: NewCanaryUpgradeSigningKey
    ) => Effect.Effect<CanaryUpgradeSigningKeyRow | null>
    readonly updateSigningKey: (
        kid: string,
        patch: CanaryUpgradeSigningKeyPatch
    ) => Effect.Effect<CanaryUpgradeSigningKeyRow | null>
}

const now = (): string => new Date().toISOString()

/**
 * Drizzle-only persistence for the canary-upgrade journal.
 *
 * Every method is total over the local database: a failed query resolves
 * `null`/`[]` and the service turns that into a typed canary failure (never a
 * throw out of the control plane). The tables live in
 * `@deployer/schema/local/canary-upgrade`, deliberately outside the shared
 * local barrel while this feature is self-contained.
 */
class CanaryUpgradeRepositoryImpl implements CanaryUpgradeRepositoryShape {
    constructor(private readonly database: LocalDatabaseShape) {}

    createRollout(
        row: NewCanaryUpgradeRollout
    ): ReturnType<CanaryUpgradeRepositoryShape['createRollout']> {
        return this.database
            .use('create canary_upgrade_rollout', (db) => {
                const timestamp = row.updatedAt ?? now()
                db.insert(canaryUpgradeRollout)
                    .values({
                        ...row,
                        createdAt: row.createdAt ?? timestamp,
                        updatedAt: timestamp,
                    })
                    .run()
                return (
                    db
                        .select()
                        .from(canaryUpgradeRollout)
                        .where(eq(canaryUpgradeRollout.id, row.id))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    findRollout(
        rolloutId: string
    ): ReturnType<CanaryUpgradeRepositoryShape['findRollout']> {
        return this.database
            .use('read canary_upgrade_rollout', (db) => {
                return (
                    db
                        .select()
                        .from(canaryUpgradeRollout)
                        .where(eq(canaryUpgradeRollout.id, rolloutId))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    latestRollout(): ReturnType<CanaryUpgradeRepositoryShape['latestRollout']> {
        return this.database
            .use('read latest canary_upgrade_rollout', (db) => {
                return (
                    db
                        .select()
                        .from(canaryUpgradeRollout)
                        .orderBy(
                            desc(canaryUpgradeRollout.updatedAt),
                            desc(canaryUpgradeRollout.createdAt)
                        )
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    updateRollout(
        rolloutId: string,
        patch: CanaryUpgradeRolloutPatch
    ): ReturnType<CanaryUpgradeRepositoryShape['updateRollout']> {
        return this.database
            .use('update canary_upgrade_rollout', (db) => {
                db.update(canaryUpgradeRollout)
                    .set({ ...patch, updatedAt: patch.updatedAt ?? now() })
                    .where(eq(canaryUpgradeRollout.id, rolloutId))
                    .run()
                return (
                    db
                        .select()
                        .from(canaryUpgradeRollout)
                        .where(eq(canaryUpgradeRollout.id, rolloutId))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    upsertStep(
        row: NewCanaryUpgradeAgentStep
    ): ReturnType<CanaryUpgradeRepositoryShape['upsertStep']> {
        return this.database
            .use('upsert canary_upgrade_agent_step', (db) => {
                const timestamp = row.updatedAt ?? now()
                db.insert(canaryUpgradeAgentStep)
                    .values({
                        ...row,
                        status: row.status ?? 'pending',
                        createdAt: row.createdAt ?? timestamp,
                        updatedAt: timestamp,
                    })
                    .onConflictDoUpdate({
                        target: canaryUpgradeAgentStep.id,
                        set: {
                            status: row.status ?? 'pending',
                            fromVersion: row.fromVersion ?? null,
                            toVersion: row.toVersion,
                            detail: row.detail ?? null,
                            updatedAt: timestamp,
                        },
                    })
                    .run()
                return (
                    db
                        .select()
                        .from(canaryUpgradeAgentStep)
                        .where(eq(canaryUpgradeAgentStep.id, row.id))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    listSteps(
        rolloutId: string
    ): ReturnType<CanaryUpgradeRepositoryShape['listSteps']> {
        return this.database
            .use('read canary_upgrade_agent_step', (db) => {
                return db
                    .select()
                    .from(canaryUpgradeAgentStep)
                    .where(eq(canaryUpgradeAgentStep.rolloutId, rolloutId))
                    .orderBy(
                        asc(canaryUpgradeAgentStep.createdAt),
                        asc(canaryUpgradeAgentStep.nodeId)
                    )
                    .all()
            })
            .pipe(Effect.catch(() => Effect.succeed([])))
    }

    appendEvent(
        input: NewCanaryUpgradeEventInput
    ): ReturnType<CanaryUpgradeRepositoryShape['appendEvent']> {
        return this.database
            .use('append canary_upgrade_event', (db) => {
                const row = db
                    .select({
                        seq: sql<number | null>`max(${canaryUpgradeEvent.seq})`,
                    })
                    .from(canaryUpgradeEvent)
                    .where(eq(canaryUpgradeEvent.rolloutId, input.rolloutId))
                    .all()[0]
                const seq = (row?.seq ?? 0) + 1
                const detailJson: CanaryJsonRecord | null =
                    input.detailJson ?? null
                db.insert(canaryUpgradeEvent)
                    .values({ ...input, seq, detailJson })
                    .run()
                return (
                    db
                        .select()
                        .from(canaryUpgradeEvent)
                        .where(eq(canaryUpgradeEvent.id, input.id))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    listEvents(
        rolloutId: string
    ): ReturnType<CanaryUpgradeRepositoryShape['listEvents']> {
        return this.database
            .use('read canary_upgrade_event', (db) => {
                return db
                    .select()
                    .from(canaryUpgradeEvent)
                    .where(eq(canaryUpgradeEvent.rolloutId, rolloutId))
                    .orderBy(asc(canaryUpgradeEvent.seq))
                    .all()
            })
            .pipe(Effect.catch(() => Effect.succeed([])))
    }

    getSigningKey(): ReturnType<CanaryUpgradeRepositoryShape['getSigningKey']> {
        return this.database
            .use('read active canary_upgrade_signing_key', (db) => {
                return (
                    db
                        .select()
                        .from(canaryUpgradeSigningKey)
                        .where(eq(canaryUpgradeSigningKey.active, 1))
                        .orderBy(desc(canaryUpgradeSigningKey.createdAt))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    createSigningKey(
        row: NewCanaryUpgradeSigningKey
    ): ReturnType<CanaryUpgradeRepositoryShape['createSigningKey']> {
        return this.database
            .use('create canary_upgrade_signing_key', (db) => {
                db.insert(canaryUpgradeSigningKey)
                    .values({
                        ...row,
                        algorithm: row.algorithm ?? 'Ed25519',
                        active: row.active ?? 1,
                        createdAt: row.createdAt ?? now(),
                    })
                    .run()
                return (
                    db
                        .select()
                        .from(canaryUpgradeSigningKey)
                        .where(eq(canaryUpgradeSigningKey.kid, row.kid))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    updateSigningKey(
        kid: string,
        patch: CanaryUpgradeSigningKeyPatch
    ): ReturnType<CanaryUpgradeRepositoryShape['updateSigningKey']> {
        return this.database
            .use('update canary_upgrade_signing_key', (db) => {
                db.update(canaryUpgradeSigningKey)
                    .set(patch)
                    .where(eq(canaryUpgradeSigningKey.kid, kid))
                    .run()
                return (
                    db
                        .select()
                        .from(canaryUpgradeSigningKey)
                        .where(eq(canaryUpgradeSigningKey.kid, kid))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }
}

/** The canary-upgrade journal: rollout head, agent steps, events, signing key. */
export class CanaryUpgradeRepository extends Context.Service<
    CanaryUpgradeRepository,
    CanaryUpgradeRepositoryShape
>()('orchestrator/CanaryUpgradeRepository') {
    static readonly live = CanaryUpgradeRepositoryImpl
}

export type {
    CanaryUpgradeAgentStepRow,
    CanaryUpgradeEventRow,
    CanaryUpgradeRolloutRow,
    CanaryUpgradeSigningKeyRow,
}
