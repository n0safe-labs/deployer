import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeLogsRepository } from './runtime-logs.repository'

const SERVICE = '11111111-1111-4111-8111-111111111111'
const PROJECT = '22222222-2222-4222-8222-222222222222'
const DEPLOYMENT = '33333333-3333-4333-8333-333333333333'

describe('RuntimeLogsRepository.explore structured search', () => {
    it('ANDs service authorization, filters and structured search predicates', async () => {
        const where = vi.fn(() => ({
            orderBy: vi.fn(() => ({
                limit: vi.fn(() => Promise.resolve([])),
            })),
        }))
        const select = vi.fn(() => ({
            from: vi.fn(() => ({ where })),
        }))
        const repository = new RuntimeLogsRepository({
            db: { select },
        } as never)

        await repository.explore({
            serviceIds: [SERVICE],
            projectId: PROJECT,
            nodeId: 'node-a',
            deploymentId: DEPLOYMENT,
            environment: 'production',
            streams: ['stderr'],
            levels: ['error'],
            search: 'level:error -timeout "connection reset" container:API-1 100%',
            since: new Date('2026-12-15T09:00:00.000Z'),
            before: new Date('2026-12-15T10:00:00.000Z'),
            limit: 300,
        })

        expect(where).toHaveBeenCalledTimes(1)
        const compiled = new PgDialect().sqlToQuery(
            (where.mock.calls[0] as unknown[] | undefined)?.[0] as never
        )
        expect(compiled.sql).toContain('"runtime_logs"."service_id" in')
        expect(compiled.sql).toContain('"runtime_logs"."project_id" =')
        expect(compiled.sql).toContain('"runtime_logs"."node_id" =')
        expect(compiled.sql).toContain('"runtime_logs"."deployment_id" =')
        expect(compiled.sql).toContain('"runtime_logs"."environment" =')
        expect(compiled.sql).toContain('"runtime_logs"."stream" in')
        expect(compiled.sql).toContain('"runtime_logs"."level" in')
        expect(compiled.sql).toContain('"runtime_logs"."message" NOT ILIKE')
        expect(compiled.sql).toContain('"runtime_logs"."message" ILIKE')
        expect(compiled.sql).toContain('"runtime_logs"."level" =')
        expect(compiled.sql).toContain('lower("runtime_logs"."container_id") =')
        expect(compiled.sql).toContain('"runtime_logs"."occurred_at" >=')
        expect(compiled.sql).toContain('"runtime_logs"."occurred_at" <')
        expect(compiled.params).toContain('%timeout%')
        expect(compiled.params).toContain('%connection reset%')
        expect(compiled.params).toContain('%100\\%%')
        expect(compiled.params).toContain('api-1')
        expect(compiled.params).toContain(SERVICE)
        expect(compiled.params).toContain(PROJECT)
        expect(compiled.params).toContain(DEPLOYMENT)
    })

    it('keeps a literal search as one ILIKE predicate in page()', async () => {
        const where = vi.fn(() => ({
            orderBy: vi.fn(() => ({
                limit: vi.fn(() => Promise.resolve([])),
            })),
        }))
        const select = vi.fn(() => ({
            from: vi.fn(() => ({ where })),
        }))
        const repository = new RuntimeLogsRepository({
            db: { select },
        } as never)

        await repository.page({
            serviceId: SERVICE,
            search: 'level:error',
            limit: 300,
        })

        const compiled = new PgDialect().sqlToQuery(
            (where.mock.calls[0] as unknown[] | undefined)?.[0] as never
        )
        expect(compiled.sql).toMatch(/"runtime_logs"\."message"\s+ilike/i)
        expect(compiled.sql).not.toContain('"runtime_logs"."level" =')
        expect(compiled.params).toContain('%level:error%')
    })
})

describe('RuntimeLogsRepository.streamPage', () => {
    it('applies the node filter and exclusive after/afterId keyset cursor in ascending order', async () => {
        const orderBy = vi.fn(() => ({
            limit: vi.fn(() => Promise.resolve([])),
        }))
        const where = vi.fn(() => ({ orderBy }))
        const select = vi.fn(() => ({
            from: vi.fn(() => ({ where })),
        }))
        const repository = new RuntimeLogsRepository({
            db: { select },
        } as never)

        await repository.streamPage({
            serviceIds: [SERVICE],
            nodeId: 'node-a',
            deploymentId: DEPLOYMENT,
            levels: ['error'],
            follow: false,
            after: new Date('2026-12-15T10:00:00.000Z'),
            afterId: '00000000-0000-4000-8000-000000000002',
            limit: 100,
        })

        const compiled = new PgDialect().sqlToQuery(
            (where.mock.calls[0] as unknown[] | undefined)?.[0] as never
        )
        expect(compiled.sql).toContain('"runtime_logs"."node_id" =')
        expect(compiled.sql).toContain('"runtime_logs"."deployment_id" =')
        expect(compiled.sql).toContain('"runtime_logs"."level" in')
        expect(compiled.sql).toContain('"runtime_logs"."occurred_at" >')
        expect(compiled.sql).toContain('"runtime_logs"."id" >')
        expect(compiled.params).toContain('node-a')
        expect(orderBy).toHaveBeenCalledTimes(1)
    })
})
