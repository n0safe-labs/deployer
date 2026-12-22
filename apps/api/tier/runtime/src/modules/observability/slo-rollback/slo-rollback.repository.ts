import { sql, type SQL } from 'drizzle-orm'

import type {
    SloRollbackAction,
    SloRollbackComparator,
    SloRollbackObjective,
    SloRollbackOutcome,
    SloRollbackPolicy,
    SloRollbackTrigger,
    SloRollbackWindow,
} from '@deployer/runtime-contracts/modules/observability/slo-rollback'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type SloRollbackDeploymentCandidate = {
    readonly id: string
    readonly hasReleaseManifest: boolean
    readonly hasContainerImage: boolean
}

export type SloRollbackWindowStatsRow = {
    readonly samples: number
    readonly good: number
}

export type SloRollbackNewPolicyRecord = {
    readonly organizationId: string
    readonly serviceId: string
    readonly environment: string
    readonly enabled: boolean
    readonly objective: SloRollbackObjective
    readonly windows: readonly SloRollbackWindow[]
    readonly cooldownSeconds: number
    readonly minRequests: number
    readonly maxRollbacksPerDeployment: 1
    readonly actorId: string | null
    readonly now: Date
}

export type SloRollbackUpdatePolicyRecord = SloRollbackNewPolicyRecord & {
    readonly policyId: string
}

export type SloRollbackNewActionRecord = {
    readonly organizationId: string
    readonly policyId: string
    readonly serviceId: string
    readonly environment: string
    readonly trigger: SloRollbackTrigger
    readonly status: SloRollbackOutcome
    readonly rollbackAttempt: boolean
    readonly fromDeploymentId: string | null
    readonly targetDeploymentId: string | null
    readonly rollbackDeploymentId?: string | null
    readonly reason: string | null
    readonly actorId: string | null
    readonly details: Record<string, unknown>
    readonly now: Date
}

type RawRow = Readonly<Record<string, unknown>>

function rowsOf(result: unknown): readonly RawRow[] {
    const value = result as { readonly rows?: unknown }
    return Array.isArray(value.rows) ? (value.rows as readonly RawRow[]) : []
}

function rowCountOf(result: unknown): number {
    const value = result as {
        readonly rowCount?: unknown
        readonly rows?: unknown
    }
    if (typeof value.rowCount === 'number') return value.rowCount
    return Array.isArray(value.rows) ? value.rows.length : 0
}

function numberOf(value: unknown, fallback = 0): number {
    if (value === null || value === undefined) return fallback
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
}

function boolOf(value: unknown): boolean {
    return value === true || value === 't' || value === 'true'
}

function isoOf(value: unknown): string {
    if (value instanceof Date && Number.isFinite(value.getTime())) {
        return value.toISOString()
    }
    if (typeof value === 'string') {
        const parsed = new Date(value)
        if (Number.isFinite(parsed.getTime())) return parsed.toISOString()
    }
    return new Date(0).toISOString()
}

function jsonOf<T>(value: unknown, fallback: T): T {
    if (typeof value === 'string') {
        try {
            return JSON.parse(value) as T
        } catch {
            return fallback
        }
    }
    if (value !== null && value !== undefined) return value as T
    return fallback
}

function mapPolicy(row: RawRow): SloRollbackPolicy {
    return {
        id: String(row.id),
        organizationId: String(row.organization_id),
        serviceId: String(row.service_id),
        environment: String(row.environment),
        enabled: boolOf(row.enabled),
        objective: jsonOf<SloRollbackObjective>(row.objective, {
            metric: '',
            comparator: 'lte',
            threshold: 0,
            target: 0.999,
        }),
        windows: jsonOf<readonly SloRollbackWindow[]>(row.windows, []),
        cooldownSeconds: numberOf(row.cooldown_seconds),
        minRequests: numberOf(row.min_requests),
        maxRollbacksPerDeployment: 1,
        createdBy: typeof row.created_by === 'string' ? row.created_by : null,
        updatedBy: typeof row.updated_by === 'string' ? row.updated_by : null,
        createdAt: isoOf(row.created_at),
        updatedAt: isoOf(row.updated_at),
    }
}

function mapAction(row: RawRow): SloRollbackAction {
    return {
        id: String(row.id),
        organizationId: String(row.organization_id),
        policyId:
            row.policy_id === null || row.policy_id === undefined
                ? null
                : String(row.policy_id),
        serviceId: String(row.service_id),
        environment: String(row.environment),
        trigger: String(row.trigger_kind) as SloRollbackTrigger,
        status: String(row.status) as SloRollbackOutcome,
        rollbackAttempt: boolOf(row.rollback_attempt),
        fromDeploymentId:
            row.from_deployment_id === null ||
            row.from_deployment_id === undefined
                ? null
                : String(row.from_deployment_id),
        targetDeploymentId:
            row.target_deployment_id === null ||
            row.target_deployment_id === undefined
                ? null
                : String(row.target_deployment_id),
        rollbackDeploymentId:
            row.rollback_deployment_id === null ||
            row.rollback_deployment_id === undefined
                ? null
                : String(row.rollback_deployment_id),
        reason: typeof row.reason === 'string' ? row.reason : null,
        actorId: typeof row.actor_id === 'string' ? row.actor_id : null,
        details: jsonOf<Record<string, unknown>>(row.details, {}),
        createdAt: isoOf(row.created_at),
        updatedAt: isoOf(row.updated_at),
    }
}

function isUniqueViolation(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) return false
    const record = cause as {
        readonly code?: unknown
        readonly cause?: unknown
    }
    if (record.code === '23505') return true
    if (record.cause !== undefined && record.cause !== cause) {
        return isUniqueViolation(record.cause)
    }
    return false
}

const POLICY_COLUMNS = sql.raw(`
    id,
    organization_id,
    service_id,
    environment,
    enabled,
    objective,
    windows,
    cooldown_seconds,
    min_requests,
    max_rollbacks_per_deployment,
    created_by,
    updated_by,
    created_at,
    updated_at
`)

const ACTION_COLUMNS = sql.raw(`
    id,
    organization_id,
    policy_id,
    service_id,
    environment,
    trigger_kind,
    status,
    rollback_attempt,
    from_deployment_id,
    target_deployment_id,
    rollback_deployment_id,
    reason,
    actor_id,
    details,
    created_at,
    updated_at
`)

function comparatorSql(
    comparator: SloRollbackComparator,
    threshold: number
): SQL {
    switch (comparator) {
        case 'lte':
            return sql`s.value <= ${threshold}`
        case 'gte':
            return sql`s.value >= ${threshold}`
        case 'lt':
            return sql`s.value < ${threshold}`
        case 'gt':
            return sql`s.value > ${threshold}`
    }
}

/**
 * Drizzle/SQL access for the SLO burn-rate rollback feature.
 *
 * Every query filters `organization_id` for policy/ledger rows. The only
 * deliberately cross-tenant read is `listEnabledPolicies` for the trusted
 * lifecycle worker; each returned policy carries its own organization id and
 * every subsequent metric/deployment read is scoped to it.
 */
export class SloRollbackRepository {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    async listPolicies(input: {
        readonly organizationId: string
        readonly serviceId: string
        readonly environment?: string | undefined
    }): Promise<readonly SloRollbackPolicy[]> {
        const environment =
            input.environment === undefined
                ? sql``
                : sql`AND environment = ${input.environment}`
        const result = await this.databaseService.db.execute(sql`
            SELECT ${POLICY_COLUMNS}
            FROM slo_rollback_policies
            WHERE organization_id = ${input.organizationId}
              AND service_id = ${input.serviceId}
              ${environment}
            ORDER BY environment ASC, created_at ASC
        `)
        return rowsOf(result).map(mapPolicy)
    }

    async getPolicy(input: {
        readonly organizationId: string
        readonly policyId: string
    }): Promise<SloRollbackPolicy | null> {
        const result = await this.databaseService.db.execute(sql`
            SELECT ${POLICY_COLUMNS}
            FROM slo_rollback_policies
            WHERE id = ${input.policyId}
              AND organization_id = ${input.organizationId}
            LIMIT 1
        `)
        const row = rowsOf(result)[0]
        return row === undefined ? null : mapPolicy(row)
    }

    async createPolicy(
        input: SloRollbackNewPolicyRecord
    ): Promise<SloRollbackPolicy | null> {
        try {
            const result = await this.databaseService.db.execute(sql`
                INSERT INTO slo_rollback_policies (
                    organization_id,
                    service_id,
                    environment,
                    enabled,
                    objective,
                    windows,
                    cooldown_seconds,
                    min_requests,
                    max_rollbacks_per_deployment,
                    created_by,
                    updated_by,
                    created_at,
                    updated_at
                )
                VALUES (
                    ${input.organizationId},
                    ${input.serviceId},
                    ${input.environment},
                    ${input.enabled},
                    ${JSON.stringify(input.objective)}::jsonb,
                    ${JSON.stringify(input.windows)}::jsonb,
                    ${input.cooldownSeconds},
                    ${input.minRequests},
                    ${input.maxRollbacksPerDeployment},
                    ${input.actorId},
                    ${input.actorId},
                    ${input.now}::timestamptz,
                    ${input.now}::timestamptz
                )
                RETURNING ${POLICY_COLUMNS}
            `)
            const row = rowsOf(result)[0]
            return row === undefined ? null : mapPolicy(row)
        } catch (cause) {
            if (isUniqueViolation(cause)) return null
            throw cause
        }
    }

    async updatePolicy(
        input: SloRollbackUpdatePolicyRecord
    ): Promise<SloRollbackPolicy | null> {
        const result = await this.databaseService.db.execute(sql`
            UPDATE slo_rollback_policies
            SET
                enabled = ${input.enabled},
                objective = ${JSON.stringify(input.objective)}::jsonb,
                windows = ${JSON.stringify(input.windows)}::jsonb,
                cooldown_seconds = ${input.cooldownSeconds},
                min_requests = ${input.minRequests},
                max_rollbacks_per_deployment = ${input.maxRollbacksPerDeployment},
                updated_by = ${input.actorId},
                updated_at = ${input.now}::timestamptz
            WHERE id = ${input.policyId}
              AND organization_id = ${input.organizationId}
            RETURNING ${POLICY_COLUMNS}
        `)
        const row = rowsOf(result)[0]
        return row === undefined ? null : mapPolicy(row)
    }

    async deletePolicy(input: {
        readonly organizationId: string
        readonly policyId: string
    }): Promise<boolean> {
        const result = await this.databaseService.db.execute(sql`
            DELETE FROM slo_rollback_policies
            WHERE id = ${input.policyId}
              AND organization_id = ${input.organizationId}
        `)
        return rowCountOf(result) > 0
    }

    /** Trusted worker discovery: enabled policies across tenants, oldest first. */
    async listEnabledPolicies(
        input: { readonly limit: number } = { limit: 100 }
    ): Promise<readonly SloRollbackPolicy[]> {
        const limit = Math.max(1, Math.trunc(input.limit))
        const result = await this.databaseService.db.execute(sql`
            SELECT ${POLICY_COLUMNS}
            FROM slo_rollback_policies
            WHERE enabled = true
            ORDER BY updated_at ASC, id ASC
            LIMIT ${limit}
        `)
        return rowsOf(result).map(mapPolicy)
    }

    async readWindowStats(input: {
        readonly organizationId: string
        readonly serviceId: string
        readonly environment: string
        readonly metric: string
        readonly comparator: SloRollbackComparator
        readonly threshold: number
        readonly from: Date
        readonly to: Date
    }): Promise<SloRollbackWindowStatsRow> {
        const comparison = comparatorSql(input.comparator, input.threshold)
        const result = await this.databaseService.db.execute(sql`
            SELECT
                COUNT(*)::int AS samples,
                COUNT(*) FILTER (WHERE ${comparison})::int AS good
            FROM service_metric_samples AS s
            WHERE s.organization_id = ${input.organizationId}
              AND s.service_id = ${input.serviceId}
              AND s.environment = ${input.environment}
              AND s.metric = ${input.metric}
              AND s.observed_at >= ${input.from}::timestamptz
              AND s.observed_at <= ${input.to}::timestamptz
        `)
        const row = rowsOf(result)[0] ?? {}
        const samples = Math.max(0, numberOf(row.samples))
        const good = Math.min(samples, Math.max(0, numberOf(row.good)))
        return { samples, good }
    }

    /**
     * Newest successful deployments for one tenant/service/environment; the
     * first is the current live attempt and the second is the prior successful
     * deployment whose sealed release manifest a rollback replays.
     */
    async findLatestSuccessfulDeployments(input: {
        readonly organizationId: string
        readonly serviceId: string
        readonly environment: string
        readonly limit?: number
    }): Promise<readonly SloRollbackDeploymentCandidate[]> {
        const limit = Math.max(1, Math.trunc(input.limit ?? 2))
        const result = await this.databaseService.db.execute(sql`
            SELECT
                id,
                release_manifest IS NOT NULL AS has_release_manifest,
                container_image IS NOT NULL AS has_container_image
            FROM deployments
            WHERE organization_id = ${input.organizationId}
              AND service_id = ${input.serviceId}
              AND status = 'success'
              AND lower(environment) = lower(${input.environment})
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}
        `)
        return rowsOf(result).map((row) => ({
            id: String(row.id),
            hasReleaseManifest: boolOf(row.has_release_manifest),
            hasContainerImage: boolOf(row.has_container_image),
        }))
    }

    async insertAction(
        input: SloRollbackNewActionRecord
    ): Promise<SloRollbackAction> {
        const result = await this.databaseService.db.execute(sql`
            INSERT INTO slo_rollback_actions (
                organization_id,
                policy_id,
                service_id,
                environment,
                trigger_kind,
                status,
                rollback_attempt,
                from_deployment_id,
                target_deployment_id,
                rollback_deployment_id,
                reason,
                actor_id,
                details,
                created_at,
                updated_at
            )
            VALUES (
                ${input.organizationId},
                ${input.policyId}::uuid,
                ${input.serviceId},
                ${input.environment},
                ${input.trigger},
                ${input.status},
                ${input.rollbackAttempt},
                ${input.fromDeploymentId}::uuid,
                ${input.targetDeploymentId}::uuid,
                ${input.rollbackDeploymentId ?? null}::uuid,
                ${input.reason},
                ${input.actorId},
                ${JSON.stringify(input.details)}::jsonb,
                ${input.now}::timestamptz,
                ${input.now}::timestamptz
            )
            RETURNING ${ACTION_COLUMNS}
        `)
        const row = rowsOf(result)[0]
        if (row === undefined) {
            throw new Error('slo rollback action insert returned no row')
        }
        return mapAction(row)
    }

    /**
     * Transactional per-deployment claim. The partial unique index rejects a
     * concurrent claim for the same source deployment; null means the claim
     * already exists (max one rollback per deployment).
     */
    async claimRollbackAction(
        input: SloRollbackNewActionRecord
    ): Promise<SloRollbackAction | null> {
        if (input.fromDeploymentId === null) {
            throw new Error('rollback claim requires a from deployment id')
        }
        try {
            return await this.insertAction({
                ...input,
                rollbackAttempt: true,
                status: 'rollback_claimed',
            })
        } catch (cause) {
            if (isUniqueViolation(cause)) return null
            throw cause
        }
    }

    async finishAction(input: {
        readonly organizationId: string
        readonly actionId: string
        readonly status: SloRollbackOutcome
        readonly rollbackDeploymentId?: string | null
        readonly reason: string | null
        readonly details: Record<string, unknown>
        readonly now: Date
    }): Promise<SloRollbackAction | null> {
        const result = await this.databaseService.db.execute(sql`
            UPDATE slo_rollback_actions
            SET
                status = ${input.status},
                rollback_deployment_id = ${input.rollbackDeploymentId ?? null}::uuid,
                reason = ${input.reason},
                details = ${JSON.stringify(input.details)}::jsonb,
                updated_at = ${input.now}::timestamptz
            WHERE id = ${input.actionId}
              AND organization_id = ${input.organizationId}
            RETURNING ${ACTION_COLUMNS}
        `)
        const row = rowsOf(result)[0]
        return row === undefined ? null : mapAction(row)
    }

    async countRollbackAttempts(input: {
        readonly organizationId: string
        readonly fromDeploymentId: string
    }): Promise<number> {
        const result = await this.databaseService.db.execute(sql`
            SELECT COUNT(*)::int AS attempts
            FROM slo_rollback_actions
            WHERE organization_id = ${input.organizationId}
              AND from_deployment_id = ${input.fromDeploymentId}::uuid
              AND rollback_attempt = true
        `)
        const row = rowsOf(result)[0] ?? {}
        return Math.max(0, numberOf(row.attempts))
    }

    async findLastRollbackAttempt(input: {
        readonly organizationId: string
        readonly policyId: string
    }): Promise<SloRollbackAction | null> {
        const result = await this.databaseService.db.execute(sql`
            SELECT ${ACTION_COLUMNS}
            FROM slo_rollback_actions
            WHERE organization_id = ${input.organizationId}
              AND policy_id = ${input.policyId}::uuid
              AND rollback_attempt = true
            ORDER BY created_at DESC, id DESC
            LIMIT 1
        `)
        const row = rowsOf(result)[0]
        return row === undefined ? null : mapAction(row)
    }

    async listActions(input: {
        readonly organizationId: string
        readonly policyId: string
        readonly limit: number
    }): Promise<readonly SloRollbackAction[]> {
        const limit = Math.max(1, Math.trunc(input.limit))
        const result = await this.databaseService.db.execute(sql`
            SELECT ${ACTION_COLUMNS}
            FROM slo_rollback_actions
            WHERE organization_id = ${input.organizationId}
              AND policy_id = ${input.policyId}::uuid
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}
        `)
        return rowsOf(result).map(mapAction)
    }
}
