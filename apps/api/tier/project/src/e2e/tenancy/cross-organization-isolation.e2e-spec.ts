import { randomUUID } from 'node:crypto'

import { beforeAll, describe, expect, it } from 'vitest'

import { tenantEdge } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    createAuthenticatedSession,
    type AuthenticatedSession,
} from '@deployer/shared/e2e-harness/authenticated-session'

import {
    getSharedApiRuntimeContext,
    type SharedApiRuntimeContext,
} from '@/e2e/runtime'
import { seedNodeConfigPlugin } from '@/e2e/support/node-config-seed'

/**
 * The tenant boundary, end to end: two organizations in one real Postgres, each
 * with its own project and service, called through the HTTP edge that seeds
 * `currentOrganizationId()` from `x-organization-id`.
 *
 * ── WHY THE HEADERS ARE SET PER REQUEST ─────────────────────────────────────
 * The project service trusts the organization forwarded by the BFF (it is not
 * the public ingress). This spec sets the same `x-organization-id` header the
 * BFF sets, so the assertion is about the REPOSITORY predicate, not about a
 * mocked tenant: the rows are created through the API under one header and read
 * back under the other. The DB is also queried directly to prove both tenants
 * actually landed in their own `organization_id`.
 */
describe('project tenancy e2e: cross-organization isolation', () => {
    let context: SharedApiRuntimeContext
    let adminA: AuthenticatedSession
    let adminB: AuthenticatedSession

    const suffix = randomUUID().slice(0, 8)
    const orgA = `e2e-org-a-${suffix}`
    const orgB = `e2e-org-b-${suffix}`
    const projectAName = `tenant-a-project-${suffix}`
    const projectBName = `tenant-b-project-${suffix}`

    let projectAId: string
    let projectBId: string
    let serviceAId: string
    let serviceBId: string

    beforeAll(async () => {
        // A dedicated instance: the tenant edge is only mounted when it is passed
        // here (the e2e harness creates the Nest app itself and never runs
        // `main.ts`), and sharing the worker's default runtime would reuse an app
        // booted WITHOUT it.
        context = await getSharedApiRuntimeContext({
            instanceKey: `tenancy-boundary-${suffix}`,
            nest: { edge: [tenantEdge()] },
            plugins: [seedNodeConfigPlugin],
        })
        adminA = await createAuthenticatedSession(context, { role: 'admin' })
        adminB = await createAuthenticatedSession(context, { role: 'admin' })

        // `projects.organization_id` is a foreign key to `organization.id`, so
        // the two tenants are real rows, each with its own user as owner.
        await insertOrganization(orgA, `Tenant A ${suffix}`, adminA.userId)
        await insertOrganization(orgB, `Tenant B ${suffix}`, adminB.userId)

        projectAId = await createProject(adminA, orgA, projectAName)
        projectBId = await createProject(adminB, orgB, projectBName)

        serviceAId = await createService(
            adminA,
            orgA,
            projectAId,
            `api-a-${suffix}`
        )
        serviceBId = await createService(
            adminB,
            orgB,
            projectBId,
            `api-b-${suffix}`
        )
    }, 180_000)

    async function insertOrganization(
        id: string,
        name: string,
        ownerId: string
    ): Promise<void> {
        await context.runtime.runtimePool.query(
            `insert into organization
                (id, name, slug, created_by, is_default, created_at, updated_at)
             values ($1, $2, $2, $3, false, now(), now())`,
            [id, name, ownerId]
        )
        await context.runtime.runtimePool.query(
            `insert into organization_member
                (id, organization_id, user_id, role, joined_at, created_at, updated_at)
             values ($1, $2, $3, 'owner', now(), now(), now())`,
            [randomUUID(), id, ownerId]
        )
    }

    function tenantHeaders(
        session: AuthenticatedSession,
        organizationId: string
    ) {
        return {
            cookie: session.cookie,
            'x-organization-id': organizationId,
        }
    }

    async function createProject(
        session: AuthenticatedSession,
        organizationId: string,
        name: string
    ): Promise<string> {
        const response = await context.http
            .post('/projects')
            .set(tenantHeaders(session, organizationId))
            .send({ name })
            .expect(201)
        const body = response.body as { id?: string; body?: { id: string } }
        const id = body.id ?? body.body?.id
        if (id === undefined) throw new Error('project create returned no id')
        return id
    }

    async function createService(
        session: AuthenticatedSession,
        organizationId: string,
        projectId: string,
        name: string
    ): Promise<string> {
        const response = await context.http
            .post('/services')
            .set(tenantHeaders(session, organizationId))
            .send({
                projectId,
                name,
                type: 'application',
                providerId: 'github',
                providerConfig: {
                    sourceUrl: 'https://github.com/acme/api.git',
                    branch: 'main',
                    rootPath: './',
                    buildContext: '.',
                    autoSyncEnabled: false,
                    webhookEnabled: false,
                    authSecretRef: 'default',
                    watchPaths: [],
                },
                builderId: 'manual',
                builderConfig: {
                    strategy: 'rolling',
                    networkMode: 'bridge',
                    gracefulShutdownSeconds: 10,
                    args: [],
                    ports: [],
                    volumeMounts: [],
                    secretRefs: [],
                },
                port: 3000,
                environmentVariables: { NODE_ENV: 'production' },
            })
            .expect(201)
        const body = response.body as { id?: string; body?: { id: string } }
        const id = body.id ?? body.body?.id
        if (id === undefined) throw new Error('service create returned no id')
        return id
    }

    it('writes each project under the organization the edge seeded', async () => {
        const rows = await context.runtime.runtimePool.query<{
            id: string
            organization_id: string
        }>(
            'select id, organization_id from projects where id = any($1::uuid[])',
            [[projectAId, projectBId]]
        )
        const byId = new Map(
            rows.rows.map((row) => [row.id, row.organization_id])
        )
        expect(byId.get(projectAId)).toBe(orgA)
        expect(byId.get(projectBId)).toBe(orgB)
    })

    it("lists only the caller organization's projects", async () => {
        const response = await context.http
            .get('/projects')
            .set(tenantHeaders(adminA, orgA))
            .expect(200)

        const body = response.body as { data: { id: string }[] }
        const ids = body.data.map((project) => project.id)
        expect(ids).toContain(projectAId)
        expect(ids).not.toContain(projectBId)
    })

    it("does not read another organization's project by id", async () => {
        await context.http
            .get(`/projects/${projectBId}`)
            .set(tenantHeaders(adminA, orgA))
            .expect(404)

        // The control: the same id IS readable under its own organization, so the
        // 404 is tenancy, not a broken fixture.
        await context.http
            .get(`/projects/${projectBId}`)
            .set(tenantHeaders(adminB, orgB))
            .expect(200)
    })

    it("lists only the caller organization's services", async () => {
        const response = await context.http
            .get('/services')
            .set(tenantHeaders(adminA, orgA))
            .expect(200)

        const body = response.body as { data: { id: string }[] }
        const ids = body.data.map((service) => service.id)
        expect(ids).toContain(serviceAId)
        expect(ids).not.toContain(serviceBId)
    })

    it("does not read another organization's service by id", async () => {
        await context.http
            .get(`/services/${serviceBId}`)
            .set(tenantHeaders(adminA, orgA))
            .expect(404)
    })

    it("refuses to create a service under another organization's project", async () => {
        const refusedName = `cross-org-${suffix}`
        const response = await context.http
            .post('/services')
            .set(tenantHeaders(adminA, orgA))
            .send({
                projectId: projectBId,
                name: refusedName,
                type: 'application',
                providerId: 'github',
                providerConfig: {
                    sourceUrl: 'https://github.com/acme/api.git',
                    branch: 'main',
                    rootPath: './',
                    buildContext: '.',
                    autoSyncEnabled: false,
                    webhookEnabled: false,
                    authSecretRef: 'default',
                    watchPaths: [],
                },
                builderId: 'manual',
                builderConfig: {
                    strategy: 'rolling',
                    networkMode: 'bridge',
                    gracefulShutdownSeconds: 10,
                    args: [],
                    ports: [],
                    volumeMounts: [],
                    secretRefs: [],
                },
                port: 3000,
                environmentVariables: { NODE_ENV: 'production' },
            })

        // The repository refuses the write and the domain maps it to a conflict;
        // a scoped pre-check may answer 404 first. Both are refusals, never 2xx.
        expect([403, 404, 409]).toContain(response.status)

        const rows = await context.runtime.runtimePool.query<{ n: number }>(
            'select count(*)::int as n from services where project_id = $1 and name = $2',
            [projectBId, refusedName]
        )
        expect(rows.rows[0]?.n).toBe(0)
    })
})
