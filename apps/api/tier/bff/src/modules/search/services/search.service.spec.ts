import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import type { IncidentRowView } from '@/modules/inbox/incident-read-model/incident-read-model'

import { SearchRepository } from '../repositories/search.repository'
import {
    DOMAIN_READ_PROJECT_ROLES,
    READ_PROJECT_ROLES,
    type SearchCallerScope,
} from '../search.model'

import { SearchService } from './search.service'


/**
 * Two-persona permission isolation over an in-memory repository.
 *
 * The fake applies, per kind, the same predicates the live SQL applies (see
 * search.model.ts for the sources): organization tenant first, then the
 * accessible-project set with its per-kind role narrowing and bypasses, and
 * the incident audience gate. It also interprets the escaped LIKE pattern the
 * way Postgres would, so wildcard escaping is exercised end to end. What it
 * cannot prove is the Drizzle wiring itself — that stays a Docker-backed
 * integration test (see the module report).
 *
 * Persona A is a member of project Alpha in org-a; persona B is a member of
 * project Beta in org-b. Both projects and services deliberately share names
 * ("Aurora", "api") so a leak would show up as a wrong count, not a miss.
 */

const ORG_A = 'org-a'
const ORG_B = 'org-b'

const PROJECTS = [
    { id: 'proj-a', organizationId: ORG_A, ownerId: 'owner-a', name: 'Aurora' },
    { id: 'proj-b', organizationId: ORG_B, ownerId: 'owner-b', name: 'Aurora' },
] as const

const COLLABORATORS = [
    { projectId: 'proj-a', userId: 'member-a', role: 'member' },
    { projectId: 'proj-a', userId: 'deployer-a', role: 'deployer' },
    { projectId: 'proj-b', userId: 'member-b', role: 'member' },
] as const

const SERVICES = [
    {
        id: 'svc-a1',
        organizationId: ORG_A,
        projectId: 'proj-a',
        name: 'api',
        description: null,
        type: 'application',
    },
    {
        id: 'svc-a2',
        organizationId: ORG_A,
        projectId: 'proj-a',
        name: 'api-gateway',
        description: null,
        type: 'application',
    },
    {
        id: 'svc-a3',
        organizationId: ORG_A,
        projectId: 'proj-a',
        name: '100%_coverage',
        description: null,
        type: 'application',
    },
    {
        id: 'svc-a4',
        organizationId: ORG_A,
        projectId: 'proj-a',
        name: '1000xcoverage',
        description: null,
        type: 'application',
    },
    {
        id: 'svc-b1',
        organizationId: ORG_B,
        projectId: 'proj-b',
        name: 'api',
        description: null,
        type: 'application',
    },
] as const

const RELEASES = [
    {
        id: 'rel-a1',
        organizationId: ORG_A,
        serviceId: 'svc-a1',
        containerName: 'api-run-1',
        environment: 'production',
        status: 'success',
    },
    {
        id: 'rel-a2',
        organizationId: ORG_A,
        serviceId: 'svc-a2',
        containerName: null,
        environment: 'staging',
        status: 'failed',
    },
    {
        id: 'rel-b1',
        organizationId: ORG_B,
        serviceId: 'svc-b1',
        containerName: 'api-run-9',
        environment: 'production',
        status: 'success',
    },
] as const

const DATABASES = [
    {
        id: 'db-a',
        projectId: 'proj-a',
        name: 'api-db',
        engine: 'postgres',
        status: 'running',
    },
    {
        id: 'db-b',
        projectId: 'proj-b',
        name: 'api-db',
        engine: 'postgres',
        status: 'running',
    },
] as const

const DOMAINS = [
    {
        id: 'dom-a',
        projectId: 'proj-a',
        domain: 'aurora.example.com',
        verificationStatus: 'verified',
    },
    {
        id: 'dom-b',
        projectId: 'proj-b',
        domain: 'aurora.example.com',
        verificationStatus: 'verified',
    },
] as const

const INCIDENTS: readonly IncidentRowView[] = [
    {
        id: 'inc-row-a',
        channelId: 'channel-1',
        resourceKey: 'service:svc-a1',
        eventType: 'service.down',
        state: 'open',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        notifyCount: 1,
    },
    {
        id: 'inc-row-b',
        channelId: 'channel-1',
        resourceKey: 'service:svc-b1',
        eventType: 'service.down',
        state: 'open',
        createdAt: '2026-12-01T01:00:00.000Z',
        updatedAt: '2026-12-01T01:00:00.000Z',
        notifyCount: 1,
    },
]

/** The literal a Postgres LIKE would match for our escaped `%…%` pattern. */
function literalOf(pattern: string): string {
    const inner =
        pattern.startsWith('%') && pattern.endsWith('%')
            ? pattern.slice(1, -1)
            : pattern
    return inner.replace(/\\(.)/g, '$1')
}

function containsLiteral(text: string, pattern: string): boolean {
    return text.toLowerCase().includes(literalOf(pattern).toLowerCase())
}

function accessibleProjectIds(
    scope: SearchCallerScope,
    roles: readonly string[] | null
): readonly string[] {
    const owned = PROJECTS.filter(
        (project) =>
            project.organizationId === scope.organizationId &&
            project.ownerId === scope.userId
    ).map((project) => project.id)
    const shared = COLLABORATORS.filter(
        (row) =>
            row.userId === scope.userId &&
            (roles === null || roles.includes(row.role)) &&
            PROJECTS.some(
                (project) =>
                    project.id === row.projectId &&
                    project.organizationId === scope.organizationId
            )
    ).map((row) => row.projectId)
    return [...new Set([...owned, ...shared])]
}

function projectOrg(projectId: string): string {
    return (
        PROJECTS.find((project) => project.id === projectId)?.organizationId ??
        ''
    )
}

function makeRepository() {
    const projects = vi.fn((scope: SearchCallerScope, pattern: string) => {
        const ids = accessibleProjectIds(scope, null)
        return Effect.succeed(
            PROJECTS.filter(
                (project) =>
                    project.organizationId === scope.organizationId &&
                    containsLiteral(project.name, pattern) &&
                    (scope.platformAdmin || ids.includes(project.id))
            ).map((project) => ({
                id: project.id,
                name: project.name,
                description: null,
                baseDomain: null,
                slugChain: [project.id],
            }))
        )
    })
    const services = vi.fn((scope: SearchCallerScope, pattern: string) => {
        const ids = accessibleProjectIds(scope, null)
        return Effect.succeed(
            SERVICES.filter(
                (service) =>
                    service.organizationId === scope.organizationId &&
                    containsLiteral(service.name, pattern) &&
                    (scope.platformAdmin || ids.includes(service.projectId))
            ).map((service) => ({ ...service }))
        )
    })
    const releases = vi.fn((scope: SearchCallerScope, pattern: string) => {
        const ids = accessibleProjectIds(scope, READ_PROJECT_ROLES)
        return Effect.succeed(
            RELEASES.filter((release) => {
                const service = SERVICES.find(
                    (row) => row.id === release.serviceId
                )
                if (service === undefined) return false
                return (
                    release.organizationId === scope.organizationId &&
                    (containsLiteral(release.containerName ?? '', pattern) ||
                        containsLiteral(service.name, pattern)) &&
                    (scope.platformOperator || ids.includes(service.projectId))
                )
            }).map((release) => {
                const service = SERVICES.find(
                    (row) => row.id === release.serviceId
                )
                return {
                    id: release.id,
                    containerName: release.containerName,
                    environment: release.environment,
                    status: release.status,
                    serviceId: release.serviceId,
                    serviceName: service?.name ?? '',
                    projectId: service?.projectId ?? '',
                }
            })
        )
    })
    const databases = vi.fn((scope: SearchCallerScope, pattern: string) => {
        const ids = accessibleProjectIds(scope, READ_PROJECT_ROLES)
        return Effect.succeed(
            DATABASES.filter(
                (database) =>
                    projectOrg(database.projectId) === scope.organizationId &&
                    containsLiteral(database.name, pattern) &&
                    (scope.platformOperator || ids.includes(database.projectId))
            ).map((database) => ({ ...database }))
        )
    })
    const domains = vi.fn((scope: SearchCallerScope, pattern: string) => {
        const ids = accessibleProjectIds(scope, DOMAIN_READ_PROJECT_ROLES)
        return Effect.succeed(
            DOMAINS.filter(
                (domain) =>
                    projectOrg(domain.projectId) === scope.organizationId &&
                    containsLiteral(domain.domain, pattern) &&
                    ids.includes(domain.projectId)
            ).map((domain) => ({ ...domain, slugChain: [domain.projectId] }))
        )
    })
    const incidents = vi.fn((scope: SearchCallerScope, pattern: string) => {
        if (!scope.incidentAudience) return Effect.succeed([])
        const keys = new Set(
            INCIDENTS.filter(
                (row) =>
                    containsLiteral(row.eventType, pattern) ||
                    containsLiteral(row.resourceKey, pattern)
            ).map((row) => row.resourceKey)
        )
        return Effect.succeed(
            INCIDENTS.filter((row) => keys.has(row.resourceKey))
        )
    })

    return {
        repository: {
            projects,
            services,
            releases,
            databases,
            domains,
            incidents,
        },
        projects,
        services,
        releases,
        databases,
        domains,
        incidents,
    }
}

function makeService() {
    const fake = makeRepository()
    const service = new SearchService.live()
    const search = (input: {
        readonly userId: string
        readonly platformRole: string | null
        readonly organizationId: string
        readonly q: string
        readonly limitPerKind?: number
    }) =>
        runWithTenant(input.organizationId, () =>
            Effect.runPromise(
                service
                    .search(input.userId, input.platformRole, {
                        q: input.q,
                        ...(input.limitPerKind === undefined
                            ? {}
                            : { limitPerKind: input.limitPerKind }),
                    })
                    .pipe(
                        Effect.provideService(
                            SearchRepository,
                            fake.repository as never
                        ),
                        Effect.provideService(DatabasePort, { db: {} } as never)
                    )
            )
        )
    return { fake, search }
}

describe('SearchService permission isolation (two personas)', () => {
    it('persona A sees only org-a rows, persona B only org-b rows, counts included', async () => {
        const { search } = makeService()

        const a = await search({
            userId: 'member-a',
            platformRole: 'user',
            organizationId: ORG_A,
            q: 'aurora',
        })
        expect(a.counts.project).toBe(1)
        expect(a.counts.domain).toBe(1)
        expect(a.items.map((item) => item.id)).toEqual(['proj-a', 'dom-a'])

        const b = await search({
            userId: 'member-b',
            platformRole: 'user',
            organizationId: ORG_B,
            q: 'aurora',
        })
        expect(b.counts.project).toBe(1)
        expect(b.counts.domain).toBe(1)
        expect(b.items.map((item) => item.id)).toEqual(['proj-b', 'dom-b'])
    })

    it('passes the caller scope into every kind query', async () => {
        const { fake, search } = makeService()

        await search({
            userId: 'member-a',
            platformRole: 'user',
            organizationId: ORG_A,
            q: 'api',
        })

        for (const method of [
            fake.projects,
            fake.services,
            fake.releases,
            fake.databases,
            fake.domains,
            fake.incidents,
        ]) {
            expect(method).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'member-a',
                    organizationId: ORG_A,
                    platformRole: 'user',
                    platformAdmin: false,
                    platformOperator: false,
                    incidentAudience: false,
                }),
                '%api%'
            )
        }
    })

    it('finds services, releases and databases across kinds for persona A only', async () => {
        const { search } = makeService()

        const result = await search({
            userId: 'member-a',
            platformRole: 'user',
            organizationId: ORG_A,
            q: 'api',
        })

        expect(result.counts.service).toBe(2)
        expect(result.counts.release).toBe(2)
        expect(result.counts.database).toBe(1)
        expect(result.counts.project).toBe(0)
        const ids = result.items.map((item) => item.id)
        expect(ids).toContain('svc-a1')
        expect(ids).not.toContain('svc-b1')
        expect(ids).not.toContain('db-b')
        // Exact service name outranks the prefix hit.
        const serviceItems = result.items.filter(
            (item) => item.kind === 'service'
        )
        expect(serviceItems[0]).toMatchObject({ id: 'svc-a1', score: 300 })
        expect(serviceItems[1]).toMatchObject({ id: 'svc-a2', score: 200 })
    })

    it('counts before slicing: limitPerKind never shrinks counts', async () => {
        const { search } = makeService()

        const result = await search({
            userId: 'member-a',
            platformRole: 'user',
            organizationId: ORG_A,
            q: 'api',
            limitPerKind: 1,
        })

        expect(result.counts.service).toBe(2)
        expect(result.total).toBe(5)
        expect(
            result.items.filter((item) => item.kind === 'service')
        ).toHaveLength(1)
    })

    it('withholds domains from a deployer-role collaborator but not from a member', async () => {
        const { search } = makeService()

        const deployer = await search({
            userId: 'deployer-a',
            platformRole: 'user',
            organizationId: ORG_A,
            q: 'aurora.example.com',
        })
        expect(deployer.counts.domain).toBe(0)
        expect(deployer.counts.project).toBe(0)

        const member = await search({
            userId: 'member-a',
            platformRole: 'user',
            organizationId: ORG_A,
            q: 'aurora.example.com',
        })
        expect(member.counts.domain).toBe(1)
        expect(member.items[0]).toMatchObject({
            id: 'dom-a',
            kind: 'domain',
            path: '/groups/proj-a?tab=settings&section=domains',
        })
    })

    it('shows incidents to the operations audience and to nobody else', async () => {
        const { search } = makeService()

        const member = await search({
            userId: 'member-a',
            platformRole: 'user',
            organizationId: ORG_A,
            q: 'service.down',
        })
        expect(member.counts.incident).toBe(0)

        const operator = await search({
            userId: 'operator-1',
            platformRole: 'operator',
            organizationId: ORG_A,
            q: 'service.down',
        })
        // Incident rows carry no tenant column and the inbox audience is
        // platform-wide, so the operator sees both tenants' generations —
        // mirrored from the live read, flagged as degraded in the report.
        expect(operator.counts.incident).toBe(2)
        expect(operator.items.map((item) => item.kind)).toEqual([
            'incident',
            'incident',
        ])
    })

    it('gives a platform admin the tenant-wide project and service lists', async () => {
        const { search } = makeService()

        const admin = await search({
            userId: 'admin-1',
            platformRole: 'admin',
            organizationId: ORG_A,
            q: 'api',
        })
        // Admin bypass covers project/service kinds but stays inside the tenant.
        expect(admin.counts.service).toBe(2)

        const outsider = await search({
            userId: 'nobody',
            platformRole: 'user',
            organizationId: ORG_A,
            q: 'api',
        })
        expect(outsider.total).toBe(0)
        expect(outsider.items).toEqual([])
    })

    it('matches LIKE wildcards literally', async () => {
        const { fake, search } = makeService()

        const result = await search({
            userId: 'member-a',
            platformRole: 'user',
            organizationId: ORG_A,
            q: '100%_c',
        })

        expect(fake.services).toHaveBeenCalledWith(
            expect.anything(),
            '%100\\%\\_c%'
        )
        expect(result.items.map((item) => item.id)).toEqual(['svc-a3'])
    })

    it('answers the zero response for an empty query without touching the store', async () => {
        const { fake, search } = makeService()

        const result = await search({
            userId: 'member-a',
            platformRole: 'user',
            organizationId: ORG_A,
            q: '   ',
        })

        expect(result).toEqual({
            query: '',
            total: 0,
            counts: {
                project: 0,
                service: 0,
                release: 0,
                database: 0,
                domain: 0,
                incident: 0,
            },
            items: [],
        })
        expect(fake.projects).not.toHaveBeenCalled()
        expect(fake.services).not.toHaveBeenCalled()
        expect(fake.releases).not.toHaveBeenCalled()
        expect(fake.databases).not.toHaveBeenCalled()
        expect(fake.domains).not.toHaveBeenCalled()
        expect(fake.incidents).not.toHaveBeenCalled()
    })
})
