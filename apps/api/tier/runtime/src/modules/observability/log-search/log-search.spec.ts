import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { DeploymentRepositoryPort } from '../../deployment/ports/deployment-repository.port'

import { authorizeLogSearchRequest } from './log-search.authz'
import { LogSearchQueryInvalidError } from './log-search.errors'
import {
    escapeLogSearchLike,
    logSearchWhere,
    parseLogSearchStrict,
} from './log-search.model'
import { LogSearchRepository } from './log-search.repository'
import { LogSearchService } from './log-search.service'

const ORG = 'org-a'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const PROJECT = '22222222-2222-4222-8222-222222222222'
const DEPLOYMENT = '33333333-3333-4333-8333-333333333333'
const BEFORE_ID = '44444444-4444-4444-8444-444444444444'

const query = (overrides: Record<string, unknown> = {}) => ({
    organizationId: ORG,
    serviceId: SERVICE,
    projectId: PROJECT,
    environment: 'production',
    levels: ['error' as const],
    streams: ['stderr' as const],
    search: '100% "connection reset" -timeout level:warn container:API-1',
    since: new Date('2026-12-15T09:00:00.000Z'),
    until: new Date('2026-12-15T11:00:00.000Z'),
    before: new Date('2026-12-15T10:00:00.000Z'),
    beforeId: BEFORE_ID,
    limit: 300,
    ...overrides,
})

describe('log-search query validation and SQL safety', () => {
    it('rejects malformed queries with a typed validation error', () => {
        for (const search of ['"unclosed', '   ', 'bad\u0000query']) {
            expect(() => parseLogSearchStrict(search)).toThrow(
                LogSearchQueryInvalidError
            )
        }
    })

    it('escapes LIKE wildcards literally', () => {
        expect(escapeLogSearchLike('100%_x\\y')).toBe('100\\%\\_x\\\\y')
        const parsed = parseLogSearchStrict('100%')
        const compiled = new PgDialect().sqlToQuery(
            logSearchWhere(query({ search: '100%' }), parsed)
        )
        expect(compiled.params).toContain('%100\\%%')
        expect(compiled.sql).not.toContain('%100%')
    })

    it('binds every user input and builds FTS + trigram fallback with scope filters', () => {
        const parsed = parseLogSearchStrict(
            '100% "connection reset" -timeout level:warn container:API-1'
        )
        const compiled = new PgDialect().sqlToQuery(
            logSearchWhere(query(), parsed)
        )
        expect(compiled.sql).toContain(
            '"runtime_logs"."message_tsv" @@ websearch_to_tsquery(\'simple\','
        )
        expect(compiled.sql).toContain('"runtime_logs"."message" ILIKE')
        expect(compiled.sql).toContain("ESCAPE '\\'")
        expect(compiled.sql).toContain('NOT (')
        expect(compiled.sql).toContain('"runtime_logs"."organization_id" =')
        expect(compiled.sql).toContain('"runtime_logs"."service_id" =')
        expect(compiled.sql).toContain('"runtime_logs"."project_id" =')
        expect(compiled.sql).toContain('"runtime_logs"."environment" =')
        expect(compiled.sql).toContain('"runtime_logs"."level" in')
        expect(compiled.sql).toContain('"runtime_logs"."stream" in')
        expect(compiled.sql).toContain('lower("runtime_logs"."container_id") =')
        expect(compiled.sql).toContain('"runtime_logs"."occurred_at" <')
        expect(compiled.sql).toContain('"runtime_logs"."id" <')
        expect(compiled.params).toContain(ORG)
        expect(compiled.params).toContain(SERVICE)
        expect(compiled.params).toContain(PROJECT)
        expect(compiled.params).toContain('connection reset')
        expect(compiled.params).toContain('timeout')
        expect(compiled.params).toContain('api-1')
        expect(compiled.params).toContain('%timeout%')
        expect(compiled.params).toContain('%connection reset%')
        expect(compiled.params).toContain(BEFORE_ID)
    })

    it('keeps malicious input as a bound parameter, never concatenated SQL', () => {
        const injection = `x';DROP--`
        const parsed = parseLogSearchStrict(injection)
        const compiled = new PgDialect().sqlToQuery(
            logSearchWhere(query({ search: injection }), parsed)
        )
        expect(compiled.sql).not.toContain('DROP TABLE')
        expect(compiled.sql).not.toContain('runtime_logs;')
        expect(compiled.params).toContain(`%${injection}%`)
        expect(compiled.params).toContain(injection)
    })
})

describe('LogSearchRepository', () => {
    it('returns real rows newest-last with cursor and never fabricates rows when empty', async () => {
        const rows = [
            {
                id: 'id-2',
                fingerprint: 'f2',
                containerId: 'c1',
                containerName: 'api-1',
                nodeId: 'node-a',
                serviceId: SERVICE,
                projectId: PROJECT,
                deploymentId: DEPLOYMENT,
                environment: 'production',
                stream: 'stderr',
                level: 'error',
                message: 'connection reset',
                fields: null,
                traceparent: null,
                traceId: null,
                spanId: null,
                organizationId: ORG,
                source: 'container',
                occurredAt: new Date('2026-12-15T10:01:00.000Z'),
                receivedAt: new Date('2026-12-15T10:01:01.000Z'),
            },
            {
                id: 'id-1',
                fingerprint: 'f1',
                containerId: 'c1',
                containerName: 'api-1',
                nodeId: 'node-a',
                serviceId: SERVICE,
                projectId: PROJECT,
                deploymentId: DEPLOYMENT,
                environment: 'production',
                stream: 'stderr',
                level: 'error',
                message: 'older',
                fields: null,
                traceparent: null,
                traceId: null,
                spanId: null,
                organizationId: ORG,
                source: 'container',
                occurredAt: new Date('2026-12-15T10:00:00.000Z'),
                receivedAt: new Date('2026-12-15T10:00:01.000Z'),
            },
        ]
        const limit = vi.fn(() => Promise.resolve(rows))
        const orderBy = vi.fn(() => ({ limit }))
        const where = vi.fn(() => ({ orderBy }))
        const select = vi.fn(() => ({ from: vi.fn(() => ({ where })) }))
        const repository = new LogSearchRepository({
            db: { select },
        } as never)
        const parsed = parseLogSearchStrict('connection')
        const page = await repository.search({
            query: query({
                limit: 1,
                before: undefined,
                beforeId: undefined,
            }),
            parsed,
        })
        expect(limit).toHaveBeenCalledWith(2)
        expect(page.truncated).toBe(true)
        expect(page.lines).toHaveLength(1)
        expect(page.lines[0]).toMatchObject({
            id: 'id-2',
            serviceId: SERVICE,
            message: 'connection reset',
        })
        expect(page.nextCursor).toBe('2026-12-15T10:01:00.000Z')
        expect(page.nextCursorId).toBe('id-2')
        const compiled = new PgDialect().sqlToQuery(
            (where.mock.calls[0] as unknown[] | undefined)?.[0] as never
        )
        expect(compiled.sql).toContain('"runtime_logs"."organization_id" =')
        expect(compiled.params).toContain(ORG)

        limit.mockResolvedValueOnce([])
        const empty = await repository.search({
            query: query({ limit: 10 }),
            parsed,
        })
        expect(empty).toEqual({
            lines: [],
            truncated: false,
            nextCursor: null,
            nextCursorId: null,
        })
    })

    it('service maps malformed search to typed failure and empty page honestly', async () => {
        const search = vi.fn(() =>
            Promise.resolve({
                lines: [],
                truncated: false,
                nextCursor: null,
                nextCursorId: null,
            })
        )
        const service = new LogSearchService.live({ search } as never, {
            now: () => new Date('2026-12-15T12:00:00.000Z'),
        })
        const bad = await Effect.runPromiseExit(
            service.search(query({ search: '"unclosed' }) as never)
        )
        expect(Exit.isFailure(bad)).toBe(true)
        if (Exit.isFailure(bad))
            expect(bad.cause.toString()).toContain('LogSearchQueryInvalidError')
        expect(search).not.toHaveBeenCalled()

        const page = await Effect.runPromise(service.search(query() as never))
        expect(page.lines).toEqual([])
        expect(page.truncated).toBe(false)
        expect(page.retentionFrom).toBe('2026-12-08T12:00:00.000Z')
    })
})

describe('log-search authz', () => {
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
                        deps.getServiceProjectId ??
                        (() => Promise.resolve(PROJECT)),
                } as never),
                Effect.provideService(ProjectAccessService, {
                    assertProjectAccess:
                        deps.assertProjectAccess ??
                        (() => Effect.succeed({ id: PROJECT })),
                } as never),
                Effect.provideService(ProjectAccessRepository, {} as never)
            )
        )

    it('refuses cross-tenant scopes before touching logs', async () => {
        const getServiceProjectId = vi.fn(() => Promise.resolve(PROJECT))
        const exit = await runWithTenant(ORG, () =>
            provide(
                authorizeLogSearchRequest({
                    requesterId: 'user-1',
                    organizationId: 'org-b',
                    serviceId: SERVICE,
                }),
                { getServiceProjectId }
            )
        )
        expect(Exit.isFailure(exit)).toBe(true)
        expect(getServiceProjectId).not.toHaveBeenCalled()
    })

    it('refuses denied project access and allows permitted scope', async () => {
        const allowed = await runWithTenant(ORG, () =>
            provide(
                authorizeLogSearchRequest({
                    requesterId: 'user-1',
                    organizationId: ORG,
                    serviceId: SERVICE,
                })
            )
        )
        expect(Exit.isSuccess(allowed)).toBe(true)

        const denied = await runWithTenant(ORG, () =>
            provide(
                authorizeLogSearchRequest({
                    requesterId: 'outsider',
                    organizationId: ORG,
                    projectId: PROJECT,
                }),
                {
                    assertProjectAccess: () => Effect.fail(new Error('denied')),
                }
            )
        )
        expect(Exit.isFailure(denied)).toBe(true)
        if (Exit.isFailure(denied))
            expect(denied.cause.toString()).toContain('RuntimeForbidden')
    })
})
