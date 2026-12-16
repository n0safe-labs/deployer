import { and, asc, eq } from 'drizzle-orm'

import { deploymentRetryPolicies } from '@deployer/schema/global/runtime/deployment-queue'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import type { DeploymentRetryPolicy } from '@deployer/contracts-entities'

import type {
    DeploymentRetryPolicyRecord,
    DeploymentRetryPolicyStoreShape,
} from './deployment-retry-policy.service'

type RetryPolicyRow = typeof deploymentRetryPolicies.$inferSelect

function recordOf(row: RetryPolicyRow): DeploymentRetryPolicyRecord {
    const policy: DeploymentRetryPolicy = {
        id: row.id,
        label: row.label,
        ...(row.jobType === null ? {} : { jobType: row.jobType as never }),
        ...(row.nodeType === null ? {} : { nodeType: row.nodeType as never }),
        ...(row.taskType === null ? {} : { taskType: row.taskType as never }),
        maxAttempts: row.maxAttempts,
        strategy: row.strategy as DeploymentRetryPolicy['strategy'],
        initialBackoffMs: row.initialBackoffMs,
        maxBackoffMs: row.maxBackoffMs,
        multiplier: row.multiplier,
        jitterRatio: row.jitterRatio,
        retryableErrorCodes: row.retryableErrorCodes ?? [],
        nonRetryableErrorCodes: row.nonRetryableErrorCodes ?? [],
        enabled: row.enabled,
        metadata: row.metadata ?? null,
        revision: row.revision,
    }
    return {
        policy,
        revision: row.revision,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
    }
}

/**
 * Drizzle persistence for the retry-policy catalogue. The queue repository holds
 * the database handle and calls these functions; a spec can exercise the same
 * contract with an in-memory store.
 */
export function drizzleDeploymentRetryPolicyStore(
    db: GlobalDatabase
): DeploymentRetryPolicyStoreShape {
    return {
        async list() {
            const rows = await db
                .select()
                .from(deploymentRetryPolicies)
                .orderBy(asc(deploymentRetryPolicies.id))
            return rows.map(recordOf)
        },
        async update(id, policy, expectedRevision, updatedBy) {
            const [updated] = await db
                .update(deploymentRetryPolicies)
                .set({
                    label: policy.label,
                    jobType: policy.jobType ?? null,
                    nodeType: policy.nodeType ?? null,
                    taskType: policy.taskType ?? null,
                    maxAttempts: policy.maxAttempts,
                    strategy: policy.strategy,
                    initialBackoffMs: policy.initialBackoffMs,
                    maxBackoffMs: policy.maxBackoffMs,
                    multiplier: policy.multiplier,
                    jitterRatio: policy.jitterRatio,
                    retryableErrorCodes: [...policy.retryableErrorCodes],
                    nonRetryableErrorCodes: [...policy.nonRetryableErrorCodes],
                    enabled: policy.enabled,
                    metadata: policy.metadata,
                    revision: expectedRevision + 1,
                    updatedBy,
                    updatedAt: new Date(),
                })
                .where(
                    and(
                        eq(deploymentRetryPolicies.id, id),
                        eq(deploymentRetryPolicies.revision, expectedRevision)
                    )
                )
                .returning()
            if (updated !== undefined) {
                return { ok: true, record: recordOf(updated) }
            }
            const [existing] = await db
                .select()
                .from(deploymentRetryPolicies)
                .where(eq(deploymentRetryPolicies.id, id))
                .limit(1)
            if (existing === undefined) {
                return { ok: false, reason: 'not_found' as const }
            }
            return {
                ok: false,
                reason: 'conflict' as const,
                current: recordOf(existing),
            }
        },
    }
}
