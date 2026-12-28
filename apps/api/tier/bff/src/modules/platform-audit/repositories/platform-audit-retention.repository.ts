import { Context, Effect } from 'effect'

import type {
    PlatformAuditLegalHoldCreate,
    PlatformAuditLegalHoldsQuery,
} from '@deployer/bff-contracts'
import { identityInternalContract } from '@deployer/identity-contracts'
import type {
    AuditLegalHoldRow,
    LegalHoldScope,
    RetentionEnforcementRunRow,
    RetentionEnforcementStatus,
    RetentionEnforcementTrigger,
    RetentionPolicyRow,
    RetentionScope,
} from '@deployer/schema/global/platform/retention'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

import { callOrchestratorPlatform } from './platform-internal.client'

/** The fields a policy upsert may write; `updated_by` is the acting account. */
export type RetentionPolicyUpsert = {
    readonly scope: RetentionScope
    readonly enabled: boolean
    readonly retentionDays: number
    readonly maxRows: number | null
    readonly updatedBy: string | null
}

/** The fields a hold create may write; the repository adds the id and timestamp. */
export type LegalHoldCreate = PlatformAuditLegalHoldCreate & {
    readonly createdBy: string
}

/** The fields an enforcement run records. */
export type RetentionRunRecord = {
    readonly scope: RetentionScope
    readonly trigger: RetentionEnforcementTrigger
    readonly status: RetentionEnforcementStatus
    readonly cutoff: Date | null
    readonly eligible: number | null
    readonly deleted: number | null
    readonly blockedByHold: number | null
    readonly checkpointId: number | null
    readonly error: string | null
    readonly startedAt: Date
    readonly finishedAt: Date | null
}

export type PlatformAuditRetentionRepositoryShape = {
    /** One scope's stored policy, or null when no row exists. */
    readonly policy: (
        scope: RetentionScope
    ) => Effect.Effect<RetentionPolicyRow | null, StorageFailure>

    /** Every stored policy, one row per scope. */
    readonly listPolicies: () => Effect.Effect<
        readonly RetentionPolicyRow[],
        StorageFailure
    >

    /** Insert or replace one scope's policy. The unique index makes the scope the key. */
    readonly upsertPolicy: (
        input: RetentionPolicyUpsert
    ) => Effect.Effect<RetentionPolicyRow, StorageFailure>

    /** Holds, newest first, optionally narrowed by scope and active state. */
    readonly listHolds: (
        query: PlatformAuditLegalHoldsQuery
    ) => Effect.Effect<readonly AuditLegalHoldRow[], StorageFailure>

    /** Active holds of one scope; the prune selection and the status panel both need them. */
    readonly activeHolds: (
        scope: LegalHoldScope
    ) => Effect.Effect<readonly AuditLegalHoldRow[], StorageFailure>

    /**
     * Create an active hold. `auth_audit` is created in identity's process through
     * its internal contract; `platform_audit` is created by the orchestrator
     * platform host (no local fallback).
     */
    readonly createHold: (
        input: LegalHoldCreate
    ) => Effect.Effect<
        AuditLegalHoldRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >

    /** One hold by id, including a released one; null when it does not exist. */
    readonly holdById: (
        id: string
    ) => Effect.Effect<AuditLegalHoldRow | null, StorageFailure>

    /**
     * Release an active hold. Returns null when the id does not exist OR was already
     * released; the caller distinguishes the two with a read when it needs to. The
     * `released_at IS NULL` predicate makes a double release a no-op, not a rewrite
     * of who released it first. `scope` routes `auth_audit` to identity and
     * `platform_audit` to the orchestrator platform host.
     */
    readonly releaseHold: (input: {
        readonly id: string
        readonly releasedBy: string
        readonly releasedAt: Date
        readonly scope: LegalHoldScope
    }) => Effect.Effect<
        AuditLegalHoldRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >

    /** The newest enforcement row of one scope, whatever its status. */
    readonly latestRun: (
        scope: RetentionScope
    ) => Effect.Effect<RetentionEnforcementRunRow | null, StorageFailure>

    /** The newest failed enforcement row of one scope, or null when none failed. */
    readonly latestFailedRun: (
        scope: RetentionScope
    ) => Effect.Effect<RetentionEnforcementRunRow | null, StorageFailure>

    /** Append one run ledger row after the attempt has finished (or failed). */
    readonly recordRun: (
        input: RetentionRunRecord
    ) => Effect.Effect<RetentionEnforcementRunRow, StorageFailure>
}

/** Holds are a review surface, not an unbounded export; a page of 500 is plenty. */
const HOLD_LIST_LIMIT = 500

type DateLike = Date | string

type ContractLegalHoldRow = {
    readonly id: string
    readonly scope: LegalHoldScope
    readonly actorUserId: string | null
    readonly resourceType: string | null
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly windowFrom: DateLike | null
    readonly windowTo: DateLike | null
    readonly reason: string
    readonly createdBy: string
    readonly releasedBy: string | null
    readonly releasedAt: DateLike | null
    readonly createdAt: DateLike
}

type ContractPolicyRow = {
    readonly id: string
    readonly scope: RetentionScope
    readonly enabled: boolean
    readonly retentionDays: number
    readonly maxRows: number | null
    readonly updatedBy: string | null
    readonly createdAt: DateLike
    readonly updatedAt: DateLike
}

type ContractRunRow = {
    readonly id: number
    readonly scope: RetentionScope
    readonly trigger: RetentionEnforcementTrigger
    readonly status: RetentionEnforcementStatus
    readonly cutoff: DateLike | null
    readonly eligible: number | null
    readonly deleted: number | null
    readonly blockedByHold: number | null
    readonly checkpointId: number | null
    readonly error: string | null
    readonly startedAt: DateLike
    readonly finishedAt: DateLike | null
}

const asDate = (value: DateLike): Date =>
    value instanceof Date ? value : new Date(value)

const asDateOrNull = (value: DateLike | null): Date | null =>
    value === null ? null : asDate(value)

const toPolicyRow = (row: ContractPolicyRow): RetentionPolicyRow => ({
    id: row.id,
    scope: row.scope,
    enabled: row.enabled,
    retentionDays: row.retentionDays,
    maxRows: row.maxRows,
    updatedBy: row.updatedBy,
    createdAt: asDate(row.createdAt),
    updatedAt: asDate(row.updatedAt),
})

const toLegalHoldRow = (row: ContractLegalHoldRow): AuditLegalHoldRow => ({
    id: row.id,
    scope: row.scope,
    actorUserId: row.actorUserId,
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    projectId: row.projectId,
    windowFrom: asDateOrNull(row.windowFrom),
    windowTo: asDateOrNull(row.windowTo),
    reason: row.reason,
    createdBy: row.createdBy,
    releasedBy: row.releasedBy,
    releasedAt: asDateOrNull(row.releasedAt),
    createdAt: asDate(row.createdAt),
})

const toRunRow = (row: ContractRunRow): RetentionEnforcementRunRow => ({
    id: row.id,
    scope: row.scope,
    trigger: row.trigger,
    status: row.status,
    cutoff: asDateOrNull(row.cutoff),
    eligible: row.eligible,
    deleted: row.deleted,
    blockedByHold: row.blockedByHold,
    checkpointId: row.checkpointId,
    error: row.error,
    startedAt: asDate(row.startedAt),
    finishedAt: asDateOrNull(row.finishedAt),
})

class PlatformAuditRetentionRepositoryImpl implements PlatformAuditRetentionRepositoryShape {
    policy(
        scope: RetentionScope
    ): ReturnType<PlatformAuditRetentionRepositoryShape['policy']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const row = yield* client.getRetentionPolicy({ scope })
                return row === null ? null : toPolicyRow(row)
            })
        )
    }

    listPolicies(): ReturnType<
        PlatformAuditRetentionRepositoryShape['listPolicies']
    > {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const { policies } = yield* client.listRetentionPolicies({})
                return policies.map(toPolicyRow)
            })
        )
    }

    upsertPolicy(
        input: RetentionPolicyUpsert
    ): ReturnType<PlatformAuditRetentionRepositoryShape['upsertPolicy']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const row = yield* client.upsertRetentionPolicy({
                    scope: input.scope,
                    enabled: input.enabled,
                    retentionDays: input.retentionDays,
                    maxRows: input.maxRows,
                    updatedBy: input.updatedBy,
                })
                return toPolicyRow(row)
            })
        )
    }

    listHolds(
        query: PlatformAuditLegalHoldsQuery
    ): ReturnType<PlatformAuditRetentionRepositoryShape['listHolds']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const { holds } = yield* client.listLegalHolds({
                    ...(query.scope === undefined
                        ? {}
                        : { scope: query.scope }),
                    ...(query.active === undefined
                        ? {}
                        : { active: query.active }),
                    limit: HOLD_LIST_LIMIT,
                })
                return holds.map(toLegalHoldRow)
            })
        )
    }

    activeHolds(
        scope: LegalHoldScope
    ): ReturnType<PlatformAuditRetentionRepositoryShape['activeHolds']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const { holds } = yield* client.listLegalHolds({
                    scope,
                    active: true,
                    limit: HOLD_LIST_LIMIT,
                })
                return holds.map(toLegalHoldRow)
            })
        )
    }

    createHold(
        input: LegalHoldCreate
    ): ReturnType<PlatformAuditRetentionRepositoryShape['createHold']> {
        return Effect.gen(function* () {
            if (input.scope === 'auth_audit') {
                const clients = yield* ServiceClients
                // Identity owns auth_audit: create the hold there (its local lock
                // serializes with its auth-audit prune), never via the orchestrator.
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                }).pipe(
                    Effect.mapError((cause) => new StorageFailure({ cause }))
                )
                const client = clients.systemActorEffectFor(
                    'identity',
                    identityInternalContract,
                    token
                )
                const row = yield* client
                    .createAuthAuditLegalHold({
                        scope: 'auth_audit',
                        actorUserId: input.actorUserId,
                        resourceType: input.resourceType,
                        resourceId: input.resourceId,
                        projectId: input.projectId,
                        windowFrom: input.windowFrom,
                        windowTo: input.windowTo,
                        reason: input.reason,
                        createdBy: input.createdBy,
                    })
                    .pipe(
                        Effect.mapError((cause) =>
                            cause instanceof StorageFailure
                                ? cause
                                : new StorageFailure({ cause })
                        )
                    )
                return toLegalHoldRow(row)
            }
            return yield* callOrchestratorPlatform((client) =>
                Effect.gen(function* () {
                    const row = yield* client.createLegalHold({
                        scope: 'platform_audit',
                        ...(input.actorUserId === undefined
                            ? {}
                            : { actorUserId: input.actorUserId }),
                        ...(input.resourceType === undefined
                            ? {}
                            : { resourceType: input.resourceType }),
                        ...(input.resourceId === undefined
                            ? {}
                            : { resourceId: input.resourceId }),
                        ...(input.projectId === undefined
                            ? {}
                            : { projectId: input.projectId }),
                        ...(input.windowFrom === undefined
                            ? {}
                            : { windowFrom: input.windowFrom }),
                        ...(input.windowTo === undefined
                            ? {}
                            : { windowTo: input.windowTo }),
                        reason: input.reason,
                        createdBy: input.createdBy,
                    })
                    return toLegalHoldRow(row)
                })
            )
        })
    }

    holdById(
        id: string
    ): ReturnType<PlatformAuditRetentionRepositoryShape['holdById']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const row = yield* client.getLegalHold({ id })
                return row === null ? null : toLegalHoldRow(row)
            })
        )
    }

    releaseHold(input: {
        readonly id: string
        readonly releasedBy: string
        readonly releasedAt: Date
        readonly scope: LegalHoldScope
    }): ReturnType<PlatformAuditRetentionRepositoryShape['releaseHold']> {
        return Effect.gen(function* () {
            if (input.scope === 'auth_audit') {
                const clients = yield* ServiceClients
                // Identity owns auth_audit: release the hold there under its local
                // lock, never via the orchestrator, with no fallback.
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                }).pipe(
                    Effect.mapError((cause) => new StorageFailure({ cause }))
                )
                const client = clients.systemActorEffectFor(
                    'identity',
                    identityInternalContract,
                    token
                )
                const { hold } = yield* client
                    .releaseAuthAuditLegalHold({
                        id: input.id,
                        releasedBy: input.releasedBy,
                        releasedAt: input.releasedAt.toISOString(),
                    })
                    .pipe(
                        Effect.mapError((cause) =>
                            cause instanceof StorageFailure
                                ? cause
                                : new StorageFailure({ cause })
                        )
                    )
                return hold === null ? null : toLegalHoldRow(hold)
            }
            return yield* callOrchestratorPlatform((client) =>
                Effect.gen(function* () {
                    const { hold } = yield* client.releaseLegalHold({
                        id: input.id,
                        scope: 'platform_audit',
                        releasedBy: input.releasedBy,
                        releasedAt: input.releasedAt.toISOString(),
                    })
                    return hold === null ? null : toLegalHoldRow(hold)
                })
            )
        })
    }

    latestRun(
        scope: RetentionScope
    ): ReturnType<PlatformAuditRetentionRepositoryShape['latestRun']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const { runs } = yield* client.listRetentionRuns({
                    scope,
                    limit: 1,
                })
                const row = runs[0]
                return row === undefined ? null : toRunRow(row)
            })
        )
    }

    latestFailedRun(
        scope: RetentionScope
    ): ReturnType<PlatformAuditRetentionRepositoryShape['latestFailedRun']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const { runs } = yield* client.listRetentionRuns({
                    scope,
                    status: 'failed',
                    limit: 1,
                })
                const row = runs[0]
                return row === undefined ? null : toRunRow(row)
            })
        )
    }

    recordRun(
        input: RetentionRunRecord
    ): ReturnType<PlatformAuditRetentionRepositoryShape['recordRun']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const row = yield* client.recordRetentionRun({
                    scope: input.scope,
                    trigger: input.trigger,
                    status: input.status,
                    cutoff: input.cutoff,
                    eligible: input.eligible,
                    deleted: input.deleted,
                    blockedByHold: input.blockedByHold,
                    checkpointId: input.checkpointId,
                    error: input.error,
                    startedAt: input.startedAt,
                    finishedAt: input.finishedAt,
                })
                return toRunRow(row)
            })
        )
    }
}

/**
 * Contract access for retention policy, legal holds and the enforcement ledger.
 *
 * `platform_audit` reads and writes go through the orchestrator platform host;
 * `auth_audit` legal holds are created and released in identity's process via its
 * internal contract (its transaction lock serializes them with identity's
 * auth-audit prune). The scopes are disjoint.
 */
export class PlatformAuditRetentionRepository extends Context.Service<
    PlatformAuditRetentionRepository,
    PlatformAuditRetentionRepositoryShape
>()('bff/PlatformAuditRetentionRepository') {
    static readonly live = PlatformAuditRetentionRepositoryImpl
}
