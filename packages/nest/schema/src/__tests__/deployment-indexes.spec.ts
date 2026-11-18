import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR } from '../migrations'
import { deploymentLogs, deployments } from '../global/runtime/deployment'
import { deploymentQueueJobs } from '../global/runtime/deployment-queue'

/**
 * EFF-234 + DEPLOY-080 performance: these are the reads that run on every queue tick and every
 * deployment page. The queue itself was indexed; `deployments` and `deployment_logs` were not, so
 * boot reconciliation scanned four statuses table-wide.
 *
 * No Postgres is available in this workspace, so the assertion is on the DECLARED plan inputs: the
 * index exists, and its leading columns are the filter the query uses. That is the part a human can
 * regress; the planner's choice over those indexes is covered by EXPLAIN on a real database.
 */
const indexColumns = (
    table: Parameters<typeof getTableConfig>[0]
): Record<string, string[]> =>
    Object.fromEntries(
        getTableConfig(table).indexes.map((index) => [
            index.config.name,
            index.config.columns.map((column) => {
                const name = (column as { name?: string }).name
                return name ?? '<expression>'
            }),
        ])
    )

describe('deployment read indexes', () => {
    it('indexes the status scan the boot reconciliation runs', () => {
        const indexes = indexColumns(deployments)
        expect(indexes.deployments_status_created_idx?.[0]).toBe('status')
        expect(indexes.deployments_status_created_idx?.slice(0, 2)).toEqual([
            'status',
            'created_at',
        ])
    })

    it('indexes the per-service recent rows and the createdAt sweep', () => {
        const indexes = indexColumns(deployments)
        expect(indexes.deployments_service_created_idx?.slice(0, 2)).toEqual([
            'service_id',
            'created_at',
        ])
        expect(indexes.deployments_created_idx).toEqual(['created_at'])
    })

    it('indexes the build-output/log read by deployment then time', () => {
        const indexes = indexColumns(deploymentLogs)
        expect(
            indexes.deployment_logs_deployment_timestamp_idx?.slice(0, 2)
        ).toEqual(['deployment_id', 'timestamp'])
    })

    it('serves the claim filter and its ORDER BY with one index', () => {
        const indexes = indexColumns(deploymentQueueJobs)
        // claim(): WHERE status = 'queued' AND available_at <= now()
        //          ORDER BY available_at, created_at
        expect(
            indexes.deployment_queue_jobs_claim_order_idx?.slice(0, 3)
        ).toEqual(['status', 'available_at', 'created_at'])
        // reap(): WHERE status IN (...) AND lease_expires_at <= now()
        expect(indexes.deployment_queue_jobs_lease_idx?.slice(0, 2)).toEqual([
            'status',
            'lease_expires_at',
        ])
    })

    it('ships a migration that creates every one of them', () => {
        const sql = readdirSync(GLOBAL_MIGRATIONS_DIR, {
            withFileTypes: true,
        })
            .filter((entry) => entry.isDirectory())
            .map((entry) =>
                readFileSync(
                    join(GLOBAL_MIGRATIONS_DIR, entry.name, 'migration.sql'),
                    'utf8'
                )
            )
            .join('\n')
        for (const name of [
            'deployments_status_created_idx',
            'deployments_service_created_idx',
            'deployments_created_idx',
            'deployment_logs_deployment_timestamp_idx',
            'deployment_queue_jobs_claim_order_idx',
            'deployment_queue_jobs_status_created_idx',
        ]) {
            expect(sql).toContain(name)
        }
    })
})
