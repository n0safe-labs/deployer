import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it, vi } from 'vitest'

import { SloRollbackRepository } from './slo-rollback.repository'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const ORG = 'org-a'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const POLICY = '22222222-2222-4222-8222-222222222222'
const DEPLOY_NEW = '33333333-3333-4333-8333-333333333333'
const DEPLOY_OLD = '44444444-4444-4444-8444-444444444444'

function compiled(query: unknown) {
    return new PgDialect().sqlToQuery(query as never)
}

function fakePolicyRow(overrides: Record<string, unknown> = {}) {
    return {
        id: POLICY,
        organization_id: ORG,
        service_id: SERVICE,
        environment: 'production',
        enabled: true,
        objective: {
            metric: 'http.request.good',
            comparator: 'gte',
            threshold: 1,
            target: 0.999,
        },
        windows: [{ windowSeconds: 3_600, burnRateThreshold: 14.4 }],
        cooldown_seconds: 1_800,
        min_requests: 50,
        max_rollbacks_per_deployment: 1,
        created_by: 'user-1',
        updated_by: 'user-1',
        created_at: NOW,
        updated_at: NOW,
        ...overrides,
    }
}

describe('SloRollbackRepository SQL', () => {
    it('scopes policy reads and writes by organization and maps rows', async () => {
        const captured: unknown[] = []
        const db = {
            execute: vi.fn((query: unknown) => {
                captured.push(query)
                return { rows: [fakePolicyRow()], rowCount: 1 }
            }),
        }
        const repository = new SloRollbackRepository({ db } as never)
        const policy = await repository.getPolicy({
            organizationId: ORG,
            policyId: POLICY,
        })
        expect(policy).toMatchObject({
            id: POLICY,
            organizationId: ORG,
            serviceId: SERVICE,
            environment: 'production',
            enabled: true,
            cooldownSeconds: 1_800,
            minRequests: 50,
            maxRollbacksPerDeployment: 1,
            objective: { metric: 'http.request.good', target: 0.999 },
        })
        const getSql = compiled(captured[0])
        expect(getSql.sql).toContain('FROM slo_rollback_policies')
        expect(getSql.sql).toContain('WHERE id =')
        expect(getSql.sql).toContain('AND organization_id =')
        expect(getSql.params).toContain(POLICY)
        expect(getSql.params).toContain(ORG)

        await repository.listPolicies({
            organizationId: ORG,
            serviceId: SERVICE,
            environment: 'production',
        })
        const listSql = compiled(captured[1])
        expect(listSql.sql).toContain('organization_id =')
        expect(listSql.sql).toContain('service_id =')
        expect(listSql.sql).toContain('environment =')
        expect(listSql.params).toContain(ORG)
        expect(listSql.params).toContain(SERVICE)
        expect(listSql.params).toContain('production')

        await repository.deletePolicy({
            organizationId: ORG,
            policyId: POLICY,
        })
        const deleteSql = compiled(captured[2])
        expect(deleteSql.sql).toContain('DELETE FROM slo_rollback_policies')
        expect(deleteSql.sql).toContain('organization_id =')
        expect(deleteSql.params).toContain(ORG)
    })

    it('maps a unique conflict on create/claim to null and returns null for missing rows', async () => {
        const conflict = Object.assign(new Error('duplicate key'), {
            code: '23505',
        })
        const db = {
            execute: vi.fn((_query: unknown) => {
                throw conflict
            }),
        }
        const repository = new SloRollbackRepository({ db } as never)
        const created = await repository.createPolicy({
            organizationId: ORG,
            serviceId: SERVICE,
            environment: 'production',
            enabled: true,
            objective: {
                metric: 'http.request.good',
                comparator: 'gte',
                threshold: 1,
                target: 0.999,
            },
            windows: [{ windowSeconds: 3_600, burnRateThreshold: 14.4 }],
            cooldownSeconds: 1_800,
            minRequests: 50,
            maxRollbacksPerDeployment: 1,
            actorId: 'user-1',
            now: NOW,
        })
        expect(created).toBeNull()
        const claimed = await repository.claimRollbackAction({
            organizationId: ORG,
            policyId: POLICY,
            serviceId: SERVICE,
            environment: 'production',
            trigger: 'scheduler',
            status: 'rollback_claimed',
            rollbackAttempt: true,
            fromDeploymentId: DEPLOY_NEW,
            targetDeploymentId: DEPLOY_OLD,
            reason: 'SLO breach',
            actorId: null,
            details: {},
            now: NOW,
        })
        expect(claimed).toBeNull()
        const lastInsert = db.execute.mock.calls.at(-1)
        const insertSql = compiled(lastInsert?.[0])
        expect(insertSql.sql).toContain('INSERT INTO slo_rollback_actions')
        expect(insertSql.params).toContain('rollback_claimed')
    })

    it('reads real metric samples with tenant scope and bound comparator/threshold', async () => {
        const captured: unknown[] = []
        const db = {
            execute: vi.fn((query: unknown) => {
                captured.push(query)
                return { rows: [{ samples: 100, good: 90 }], rowCount: 1 }
            }),
        }
        const repository = new SloRollbackRepository({ db } as never)
        const stats = await repository.readWindowStats({
            organizationId: ORG,
            serviceId: SERVICE,
            environment: 'production',
            metric: 'http.request.good',
            comparator: 'gte',
            threshold: 1,
            from: new Date(NOW.getTime() - 3_600_000),
            to: NOW,
        })
        expect(stats).toEqual({ samples: 100, good: 90 })
        const query = compiled(captured[0])
        expect(query.sql).toContain('FROM service_metric_samples AS s')
        expect(query.sql).toContain('s.organization_id =')
        expect(query.sql).toContain('s.service_id =')
        expect(query.sql).toContain('s.environment =')
        expect(query.sql).toContain('s.metric =')
        expect(query.sql).toContain('s.observed_at >=')
        expect(query.sql).toContain('s.observed_at <=')
        expect(query.sql).toContain('s.value >=')
        expect(query.params).toContain(ORG)
        expect(query.params).toContain(SERVICE)
        expect(query.params).toContain('production')
        expect(query.params).toContain('http.request.good')
        expect(query.params).toContain(1)
    })

    it('finds the current and prior successful deployment in the tenant scope', async () => {
        const captured: unknown[] = []
        const db = {
            execute: vi.fn((query: unknown) => {
                captured.push(query)
                return {
                    rows: [
                        {
                            id: DEPLOY_NEW,
                            has_release_manifest: true,
                            has_container_image: true,
                        },
                        {
                            id: DEPLOY_OLD,
                            has_release_manifest: true,
                            has_container_image: true,
                        },
                    ],
                    rowCount: 2,
                }
            }),
        }
        const repository = new SloRollbackRepository({ db } as never)
        const candidates = await repository.findLatestSuccessfulDeployments({
            organizationId: ORG,
            serviceId: SERVICE,
            environment: 'production',
            limit: 2,
        })
        expect(candidates.map((candidate) => candidate.id)).toEqual([
            DEPLOY_NEW,
            DEPLOY_OLD,
        ])
        const query = compiled(captured[0])
        expect(query.sql).toContain('FROM deployments')
        expect(query.sql).toContain("status = 'success'")
        expect(query.sql).toContain('organization_id =')
        expect(query.sql).toContain('service_id =')
        expect(query.sql).toContain('lower(environment) = lower(')
        expect(query.sql).toContain('ORDER BY created_at DESC, id DESC')
        expect(query.params).toContain(ORG)
        expect(query.params).toContain(SERVICE)
        expect(query.params).toContain('production')
    })

    it('records action outcomes and counts/reads rollback claims by tenant', async () => {
        const captured: unknown[] = []
        const actionRow = {
            id: '55555555-5555-4555-8555-555555555555',
            organization_id: ORG,
            policy_id: POLICY,
            service_id: SERVICE,
            environment: 'production',
            trigger_kind: 'manual',
            status: 'no_breach',
            rollback_attempt: false,
            from_deployment_id: null,
            target_deployment_id: null,
            rollback_deployment_id: null,
            reason: null,
            actor_id: 'user-1',
            details: {},
            created_at: NOW,
            updated_at: NOW,
        }
        const db = {
            execute: vi.fn((query: unknown) => {
                captured.push(query)
                return { rows: [actionRow], rowCount: 1 }
            }),
        }
        const repository = new SloRollbackRepository({ db } as never)
        const action = await repository.insertAction({
            organizationId: ORG,
            policyId: POLICY,
            serviceId: SERVICE,
            environment: 'production',
            trigger: 'manual',
            status: 'no_breach',
            rollbackAttempt: false,
            fromDeploymentId: null,
            targetDeploymentId: null,
            reason: null,
            actorId: 'user-1',
            details: {},
            now: NOW,
        })
        expect(action).toMatchObject({
            id: actionRow.id,
            organizationId: ORG,
            policyId: POLICY,
            trigger: 'manual',
            status: 'no_breach',
            actorId: 'user-1',
        })
        await repository.countRollbackAttempts({
            organizationId: ORG,
            fromDeploymentId: DEPLOY_NEW,
        })
        const countSql = compiled(captured[1])
        expect(countSql.sql).toContain('rollback_attempt = true')
        expect(countSql.sql).toContain('organization_id =')
        expect(countSql.params).toContain(ORG)
        expect(countSql.params).toContain(DEPLOY_NEW)
        await repository.listActions({
            organizationId: ORG,
            policyId: POLICY,
            limit: 20,
        })
        const listSql = compiled(captured[2])
        expect(listSql.sql).toContain('WHERE organization_id =')
        expect(listSql.sql).toContain('AND policy_id =')
        expect(listSql.params).toContain(ORG)
        expect(listSql.params).toContain(POLICY)
    })

    it('updates and finishes actions only inside the owning organization', async () => {
        const captured: unknown[] = []
        const db = {
            execute: vi.fn((query: unknown) => {
                captured.push(query)
                return { rows: [], rowCount: 0 }
            }),
        }
        const repository = new SloRollbackRepository({ db } as never)
        const finished = await repository.finishAction({
            organizationId: ORG,
            actionId: '55555555-5555-4555-8555-555555555555',
            status: 'rollback_queued',
            rollbackDeploymentId: DEPLOY_NEW,
            reason: 'done',
            details: { ok: true },
            now: NOW,
        })
        expect(finished).toBeNull()
        const sql = compiled(captured[0])
        expect(sql.sql).toContain('UPDATE slo_rollback_actions')
        expect(sql.sql).toContain('WHERE id =')
        expect(sql.sql).toContain('AND organization_id =')
        expect(sql.params).toContain(ORG)
        expect(sql.params).toContain('rollback_queued')
    })
})
