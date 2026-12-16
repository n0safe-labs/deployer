import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeForbidden } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment-repository.port'
import { authorizeMetricHistoryRequest } from './metric-history.authz'
import {
    combineMetricBuckets,
    metricHistoryStatusOf,
} from './metric-history.model'
import { MetricHistoryRepository } from './metric-history.repository'
import { MetricHistoryService } from './metric-history.service'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const ORG = 'org-a'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const PROJECT = '22222222-2222-4222-8222-222222222222'

describe('MetricHistoryRepository SQL', () => {
    it('collects only real service-attached metric_samples with joined scope and idempotent conflict handling', async () => {
        const captured: unknown[] = []
        const db = {
            execute: vi.fn(async (query: unknown) => {
                captured.push(query)
                return { rowCount: 2, rows: [] }
            }),
        }
        const repository = new MetricHistoryRepository({ db } as never)
        const count = await repository.collectSamples({
            at: NOW,
            since: new Date(NOW.getTime() - 3_600_000),
            expiresAt: new Date(NOW.getTime() + 3_600_000),
        })
        expect(count).toBe(2)
        const compiled = new PgDialect().sqlToQuery(captured[0] as never)
        expect(compiled.sql).toContain('INSERT INTO service_metric_samples')
        expect(compiled.sql).toContain('FROM metric_samples AS ms')
        expect(compiled.sql).toContain(
            'JOIN services AS s ON s.id = ms.service_id'
        )
        expect(compiled.sql).toContain('ms.service_id IS NOT NULL')
        expect(compiled.sql).toContain(
            'ON CONFLICT (series_key, observed_at) DO NOTHING'
        )
        expect(compiled.sql).not.toContain(ORG)
        expect(compiled.params).toContain(NOW)
    })

    it('recomputes rollups idempotently with replace-on-conflict semantics', async () => {
        const captured: unknown[] = []
        const db = {
            execute: vi.fn(async (query: unknown) => {
                captured.push(query)
                return { rowCount: 1, rows: [] }
            }),
        }
        const repository = new MetricHistoryRepository({ db } as never)
        await repository.recomputeRollups({
            at: NOW,
            from: new Date(NOW.getTime() - 3_600_000),
            bucketSeconds: 300,
            expiresAt: new Date(NOW.getTime() + 86_400_000),
        })
        const compiled = new PgDialect().sqlToQuery(captured[0] as never)
        expect(compiled.sql).toContain('INSERT INTO service_metric_rollups')
        expect(compiled.sql).toContain('AVG(sms.value)')
        expect(compiled.sql).toContain('SUM(sms.value)')
        expect(compiled.sql).toContain('COUNT(*)::int')
        expect(compiled.sql).toContain(
            'ON CONFLICT (series_key, bucket_seconds, bucket_start) DO UPDATE'
        )
        expect(compiled.sql).not.toMatch(/SET\s+samples\s*=\s*samples\s*\+/i)
        expect(compiled.params).toContain(300)
    })

    it('scopes history read queries by organization, service and optional filters via bound params', async () => {
        const captured: unknown[] = []
        const db = {
            execute: vi.fn(async (query: unknown) => {
                captured.push(query)
                return { rows: [], rowCount: 0 }
            }),
        }
        const repository = new MetricHistoryRepository({ db } as never)
        const query = {
            organizationId: ORG,
            serviceId: SERVICE,
            projectId: PROJECT,
            environment: 'production',
            metric: 'cpu.percent',
            from: new Date(NOW.getTime() - 3_600_000),
            to: NOW,
            stepSeconds: 300,
            limit: 100,
        }
        await repository.readRollupBuckets(query)
        await repository.readRawBuckets(query)
        for (const capturedQuery of captured) {
            const compiled = new PgDialect().sqlToQuery(capturedQuery as never)
            expect(compiled.sql).toContain('organization_id =')
            expect(compiled.sql).toContain('service_id =')
            expect(compiled.sql).toContain('project_id =')
            expect(compiled.sql).toContain('environment =')
            expect(compiled.sql).toContain('metric =')
            expect(compiled.params).toContain(ORG)
            expect(compiled.params).toContain(SERVICE)
            expect(compiled.params).toContain(PROJECT)
        }
    })
})

describe('MetricHistoryService', () => {
    it('runs collect, rollup recompute and prune in one tick with persisted retention windows', async () => {
        const repository = {
            collectSamples: vi.fn(async () => 3),
            recomputeRollups: vi.fn(async () => 2),
            prune: vi.fn(async () => ({ raw: 1, rollups: 4 })),
            readRollupBuckets: vi.fn(async () => []),
            readRawBuckets: vi.fn(async () => []),
        }
        const service = new MetricHistoryService.live(repository as never, {
            now: () => NOW,
        })
        const result = await Effect.runPromise(service.collectOnce())
        expect(result).toEqual({
            samples: 3,
            rollups: 2,
            prunedRaw: 1,
            prunedRollups: 4,
            at: NOW.toISOString(),
        })
        expect(repository.prune).toHaveBeenCalledWith(
            expect.objectContaining({
                at: NOW,
                rawCutoff: new Date(NOW.getTime() - 48 * 3_600_000),
                rollupCutoff: new Date(NOW.getTime() - 30 * 86_400_000),
            })
        )
    })

    it('prefers rollups, falls back to raw, and answers empty as no_data (never zero)', async () => {
        const bucket = {
            at: new Date('2026-12-15T11:30:00.000Z'),
            min: 10,
            max: 20,
            avg: 15,
            sum: 45,
            samples: 3,
        }
        const repository = {
            collectSamples: vi.fn(async (): Promise<number> => 0),
            recomputeRollups: vi.fn(async (): Promise<number> => 0),
            prune: vi.fn(async () => ({ raw: 0, rollups: 0 })),
            readRollupBuckets: vi.fn(
                async (): Promise<readonly (typeof bucket)[]> => []
            ),
            readRawBuckets: vi.fn(
                async (): Promise<readonly (typeof bucket)[]> => [bucket]
            ),
        }
        const service = new MetricHistoryService.live(repository as never, {
            now: () => NOW,
        })
        const input = {
            organizationId: ORG,
            serviceId: SERVICE,
            from: new Date(NOW.getTime() - 3_600_000),
            to: NOW,
            stepSeconds: 300,
            limit: 1_000,
        }
        const raw = await Effect.runPromise(service.query(input))
        expect(raw.status).toBe('available')
        expect(raw.source).toBe('raw')
        expect(raw.buckets).toEqual([
            {
                at: bucket.at.toISOString(),
                min: 10,
                max: 20,
                avg: 15,
                sum: 45,
                samples: 3,
            },
        ])

        repository.readRawBuckets.mockResolvedValueOnce([])
        const empty = await Effect.runPromise(service.query(input))
        expect(empty.status).toBe('no_data')
        expect(empty.source).toBe('none')
        expect(empty.buckets).toEqual([])

        repository.readRollupBuckets.mockResolvedValueOnce([bucket])
        const rollup = await Effect.runPromise(service.query(input))
        expect(rollup.status).toBe('available')
        expect(rollup.source).toBe('rollup')
        expect(metricHistoryStatusOf('none', 0)).toBe('no_data')
    })

    it('combines buckets with weighted average and bounded step', () => {
        const combined = combineMetricBuckets(
            [
                {
                    at: new Date('2026-12-15T11:30:00.000Z'),
                    min: 1,
                    max: 2,
                    avg: 1.5,
                    sum: 3,
                    samples: 2,
                },
                {
                    at: new Date('2026-12-15T11:31:00.000Z'),
                    min: 3,
                    max: 5,
                    avg: 4,
                    sum: 8,
                    samples: 2,
                },
            ],
            300
        )
        expect(combined).toHaveLength(1)
        expect(combined[0]).toMatchObject({
            min: 1,
            max: 5,
            sum: 11,
            samples: 4,
        })
        expect(combined[0]?.avg).toBeCloseTo(2.75)
    })
})

describe('metric history scoping/authz', () => {
    const provide = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | DeploymentRepositoryPort
            | ProjectAccessService
            | ProjectAccessRepository
        >,
        deps: {
            getServiceProjectId?: (id: string) => Promise<string | null>
            assertProjectAccess?: () => Effect.Effect<unknown, unknown>
        } = {}
    ) =>
        Effect.runPromiseExit(
            effect.pipe(
                Effect.provideService(DeploymentRepositoryPort, {
                    getServiceProjectId:
                        deps.getServiceProjectId ?? (async () => PROJECT),
                } as never),
                Effect.provideService(ProjectAccessService, {
                    assertProjectAccess:
                        deps.assertProjectAccess ??
                        (() => Effect.succeed({ id: PROJECT })),
                } as never),
                Effect.provideService(ProjectAccessRepository, {} as never)
            )
        )

    it('refuses a cross-tenant organization before any service lookup', async () => {
        const getServiceProjectId = vi.fn(async () => PROJECT)
        const exit = await provide(
            authorizeMetricHistoryRequest({
                requesterId: 'user-1',
                organizationId: 'org-b',
                serviceId: SERVICE,
            }),
            { getServiceProjectId }
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = exit.cause.toString()
            expect(error).toContain('RuntimeForbidden')
        }
        expect(getServiceProjectId).not.toHaveBeenCalled()
    })

    it('allows matching tenant project membership and denies non-members', async () => {
        const allowed = await runWithTenant(ORG, () =>
            provide(
                authorizeMetricHistoryRequest({
                    requesterId: 'user-1',
                    organizationId: ORG,
                    serviceId: SERVICE,
                })
            )
        )
        expect(Exit.isSuccess(allowed)).toBe(true)
        if (Exit.isSuccess(allowed))
            expect(allowed.value).toEqual({ projectId: PROJECT })

        const denied = await runWithTenant(ORG, () =>
            provide(
                authorizeMetricHistoryRequest({
                    requesterId: 'outsider',
                    organizationId: ORG,
                    serviceId: SERVICE,
                }),
                {
                    assertProjectAccess: () =>
                        Effect.fail(new Error('project access denied')),
                }
            )
        )
        expect(Exit.isFailure(denied)).toBe(true)
        if (Exit.isFailure(denied)) {
            expect(denied.cause.toString()).toContain('RuntimeForbidden')
            expect(new RuntimeForbidden({ reason: 'x' }).kind).toBe('forbidden')
        }
    })
})
