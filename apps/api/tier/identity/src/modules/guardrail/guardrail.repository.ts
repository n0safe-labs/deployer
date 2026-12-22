import { asc, desc, eq, lte, max } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    authzDecisions,
    authzPolicies,
} from '@deployer/schema/global/identity/index'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { DECISION_LOG_LIMIT, retentionCutoff } from '../role/role.repository'

import { GuardrailRepositoryFailure } from './guardrail.errors'

export type GuardrailPolicyRow = {
    readonly id: string
    readonly mode: 'off' | 'shadow' | 'enforce'
    readonly effect: 'deny' | 'require' | 'limit'
    readonly priority: number
    readonly match: Readonly<Record<string, unknown>>
    readonly condition: unknown
    readonly requirements: unknown
    readonly limit: unknown
    readonly builtin: boolean
    readonly enabled: boolean
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type NewGuardrailPolicy = {
    readonly id?: string
    readonly mode: GuardrailPolicyRow['mode']
    readonly effect: GuardrailPolicyRow['effect']
    readonly priority: number
    readonly match: Readonly<Record<string, unknown>>
    readonly condition: unknown
    readonly requirements: unknown
    readonly limit: unknown
    readonly builtin?: boolean
    readonly enabled: boolean
}

export type GuardrailPolicyPatch = {
    readonly mode?: GuardrailPolicyRow['mode']
    readonly effect?: GuardrailPolicyRow['effect']
    readonly priority?: number
    readonly match?: Readonly<Record<string, unknown>>
    readonly condition?: unknown
    readonly requirements?: unknown
    readonly limit?: unknown
    readonly enabled?: boolean
}

/** The persisted decision log row (`authz_decisions`). */
export type GuardrailDecisionRow = {
    readonly id: number
    readonly at: Date
    readonly actorKind: string
    readonly actorId: string
    readonly actorRole: string | null
    readonly permission: string
    readonly resource: string
    readonly action: string
    readonly scopeKind: string
    readonly scopeId: string | null
    readonly decision: 'allow' | 'deny'
    readonly mode: 'shadow' | 'enforce'
    readonly enforced: boolean
    readonly wouldStatus: number
    readonly reason: string
    readonly undeclared: boolean
    readonly correlationId: string | null
}

export type NewGuardrailDecisionRow = Omit<GuardrailDecisionRow, 'id' | 'at'>

export type GuardrailRepositoryShape = {
    readonly list: () => Effect.Effect<
        GuardrailPolicyRow[],
        GuardrailRepositoryFailure,
        DatabasePort
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<
        GuardrailPolicyRow | null,
        GuardrailRepositoryFailure,
        DatabasePort
    >
    readonly create: (
        policy: NewGuardrailPolicy
    ) => Effect.Effect<
        GuardrailPolicyRow,
        GuardrailRepositoryFailure,
        DatabasePort
    >
    readonly update: (
        id: string,
        patch: GuardrailPolicyPatch
    ) => Effect.Effect<
        GuardrailPolicyRow | null,
        GuardrailRepositoryFailure,
        DatabasePort
    >
    readonly delete: (
        id: string
    ) => Effect.Effect<boolean, GuardrailRepositoryFailure, DatabasePort>
    /** Append decisions and prune everything older than the newest `DECISION_LOG_LIMIT` rows, in one transaction. */
    readonly appendDecisions: (
        entries: readonly NewGuardrailDecisionRow[]
    ) => Effect.Effect<void, GuardrailRepositoryFailure, DatabasePort>
    /** Newest decisions first, bounded by `limit`. */
    readonly recentDecisions: (
        limit: number
    ) => Effect.Effect<
        GuardrailDecisionRow[],
        GuardrailRepositoryFailure,
        DatabasePort
    >
}

const attempt = <T>(operation: () => Promise<T>) =>
    fromAbortable(
        operation,
        (cause) => new GuardrailRepositoryFailure({ cause })
    )

function toPolicyRow(
    row: typeof authzPolicies.$inferSelect
): GuardrailPolicyRow {
    return {
        id: row.id,
        mode: row.mode,
        effect: row.effect,
        priority: row.priority,
        match: row.match,
        condition: row.condition ?? null,
        requirements: row.requirements ?? null,
        limit: row.limit ?? null,
        builtin: row.builtin,
        enabled: row.enabled,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toDecisionRow(
    row: typeof authzDecisions.$inferSelect
): GuardrailDecisionRow {
    return {
        id: row.id,
        at: row.at,
        actorKind: row.actorKind,
        actorId: row.actorId,
        actorRole: row.actorRole,
        permission: row.permission,
        resource: row.resource,
        action: row.action,
        scopeKind: row.scopeKind,
        scopeId: row.scopeId,
        decision: row.decision,
        mode: row.mode,
        enforced: row.enforced,
        wouldStatus: row.wouldStatus,
        reason: row.reason,
        undeclared: row.undeclared,
        correlationId: row.correlationId,
    }
}

/**
 * Guardrail policies and the bounded decision log (`authz_policies`, `authz_decisions`).
 *
 * The database is yielded inside each method, so this is a class the module provides with
 * `useClass`; no factory closure holds the handle.
 */
export class GuardrailRepository extends Context.Service<
    GuardrailRepository,
    GuardrailRepositoryShape
>()('identity/GuardrailRepository') {
    static readonly live = class GuardrailRepositoryImpl implements GuardrailRepositoryShape {
        list(): ReturnType<GuardrailRepositoryShape['list']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select()
                        .from(authzPolicies)
                        .orderBy(
                            asc(authzPolicies.priority),
                            asc(authzPolicies.id)
                        )
                    return rows.map(toPolicyRow)
                })
            })
        }

        findById(id: string): ReturnType<GuardrailRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const [row] = await db
                        .select()
                        .from(authzPolicies)
                        .where(eq(authzPolicies.id, id))
                        .limit(1)
                    return row === undefined ? null : toPolicyRow(row)
                })
            })
        }

        create(
            policy: NewGuardrailPolicy
        ): ReturnType<GuardrailRepositoryShape['create']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const values = {
                        ...(policy.id === undefined ? {} : { id: policy.id }),
                        mode: policy.mode,
                        effect: policy.effect,
                        priority: policy.priority,
                        match: policy.match,
                        condition: policy.condition ?? null,
                        requirements: policy.requirements ?? null,
                        limit: policy.limit ?? null,
                        builtin: policy.builtin ?? false,
                        enabled: policy.enabled,
                    }
                    const [row] = await db
                        .insert(authzPolicies)
                        .values(values)
                        .returning()
                    if (row === undefined) {
                        throw new Error(
                            'guardrail policy insert returned no row'
                        )
                    }
                    return toPolicyRow(row)
                })
            })
        }

        update(
            id: string,
            patch: GuardrailPolicyPatch
        ): ReturnType<GuardrailRepositoryShape['update']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const changes: Partial<typeof authzPolicies.$inferInsert> =
                        {
                            updatedAt: new Date(),
                        }
                    if (patch.mode !== undefined) changes.mode = patch.mode
                    if (patch.effect !== undefined) {
                        changes.effect = patch.effect
                    }
                    if (patch.priority !== undefined) {
                        changes.priority = patch.priority
                    }
                    if (patch.match !== undefined) {
                        changes.match = patch.match
                    }
                    if (patch.condition !== undefined) {
                        changes.condition = patch.condition
                    }
                    if (patch.requirements !== undefined) {
                        changes.requirements = patch.requirements
                    }
                    if (patch.limit !== undefined) {
                        changes.limit = patch.limit
                    }
                    if (patch.enabled !== undefined) {
                        changes.enabled = patch.enabled
                    }
                    const [row] = await db
                        .update(authzPolicies)
                        .set(changes)
                        .where(eq(authzPolicies.id, id))
                        .returning()
                    return row === undefined ? null : toPolicyRow(row)
                })
            })
        }

        delete(id: string): ReturnType<GuardrailRepositoryShape['delete']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const deleted = await db
                        .delete(authzPolicies)
                        .where(eq(authzPolicies.id, id))
                        .returning({ id: authzPolicies.id })
                    return deleted.length > 0
                })
            })
        }

        appendDecisions(
            entries: readonly NewGuardrailDecisionRow[]
        ): ReturnType<GuardrailRepositoryShape['appendDecisions']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(() =>
                    db.transaction(async (tx) => {
                        if (entries.length > 0) {
                            await tx
                                .insert(authzDecisions)
                                .values(entries.map((entry) => ({ ...entry })))
                        }
                        const [row] = await tx
                            .select({ value: max(authzDecisions.id) })
                            .from(authzDecisions)
                        const cutoff = retentionCutoff(row?.value ?? 0)
                        if (cutoff !== null) {
                            await tx
                                .delete(authzDecisions)
                                .where(lte(authzDecisions.id, cutoff))
                        }
                    })
                )
            })
        }

        recentDecisions(
            limit: number
        ): ReturnType<GuardrailRepositoryShape['recentDecisions']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select()
                        .from(authzDecisions)
                        .orderBy(
                            desc(authzDecisions.at),
                            desc(authzDecisions.id)
                        )
                        .limit(limit)
                    return rows.map(toDecisionRow)
                })
            })
        }
    }
}

export { DECISION_LOG_LIMIT }
