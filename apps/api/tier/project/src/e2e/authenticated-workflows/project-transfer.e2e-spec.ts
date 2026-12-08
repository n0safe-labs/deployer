import { randomUUID } from 'node:crypto'

import { beforeAll, describe, expect, it } from 'vitest'

import {
    createAuthenticatedSession,
    type AuthenticatedSession,
} from '@deployer/shared/e2e-harness/authenticated-session'

import {
    getSharedApiRuntimeContext,
    type SharedApiRuntimeContext,
} from '@/e2e/runtime'
import { checksumOf } from '@/modules/project-transfer/document'

/**
 * FEAT-089 against the real service and Postgres:
 * export → import with id remapping, the conflict policies, a rolled-back
 * failure, tenant refusal and a cross-project move.
 */
describe('project transfer e2e', () => {
    let context: SharedApiRuntimeContext
    let admin: AuthenticatedSession
    let viewer: AuthenticatedSession

    const suffix = randomUUID().slice(0, 8)

    beforeAll(async () => {
        context = await getSharedApiRuntimeContext()
        admin = await createAuthenticatedSession(context, { role: 'admin' })
        viewer = await createAuthenticatedSession(context, { role: 'viewer' })
    }, 120_000)

    async function createProject(name: string): Promise<string> {
        const response = await context.http
            .post('/projects')
            .set('cookie', admin.cookie)
            .send({ name })
            .expect(201)
        const body = response.body as {
            id?: string
            body?: { id: string }
        }
        const id = body.id ?? body.body?.id
        if (id === undefined) throw new Error('project create returned no id')
        return id
    }

    async function createService(projectId: string): Promise<string> {
        const response = await context.http
            .post('/services')
            .set('cookie', admin.cookie)
            .send({
                projectId,
                name: 'api',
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
                environmentVariables: {
                    NODE_ENV: 'production',
                    DATABASE_PASSWORD: 'super-secret-value',
                },
                secretEnvironmentVariables: ['DATABASE_PASSWORD'],
            })
            .expect(201)
        const body = response.body as { id?: string; body?: { id: string } }
        const id = body.id ?? body.body?.id
        if (id === undefined) throw new Error('service create returned no id')
        return id
    }

    async function exportDocument(projectId: string): Promise<{
        content: string
        checksum: string
        serviceIds: string[]
    }> {
        const response = await context.http
            .get(`/projects/${projectId}/transfer/export`)
            .query({ format: 'json' })
            .set('cookie', admin.cookie)
            .expect(200)
        const bundle = response.body as {
            content: string
            checksum: string
        }
        const document = JSON.parse(bundle.content) as {
            services: { key: string; name: string }[]
        }
        return {
            content: bundle.content,
            checksum: bundle.checksum,
            serviceIds: document.services.map((service) => service.key),
        }
    }

    it('exports without the secret, imports into a new project and remaps ids', async () => {
        const source = await createProject(`transfer-source-${suffix}`)
        const sourceServiceId = await createService(source)
        const exported = await exportDocument(source)

        expect(exported.content).not.toContain('super-secret-value')
        expect(exported.content).toContain('REQUIRED_SECRET')

        const copyName = `transfer-copy-${suffix}`
        const response = await context.http
            .post('/project-transfer/import')
            .set('cookie', admin.cookie)
            .send({
                content: exported.content,
                targetProjectName: copyName,
                conflictPolicy: 'fail',
            })
            .expect(200)

        const report = response.body as {
            status: string
            projectCreated: boolean
            projectId: string
            requiredSecrets: { key: string }[]
        }
        expect(report.status).toBe('success')
        expect(report.projectCreated).toBe(true)
        expect(report.projectId).not.toBe(source)
        expect(report.requiredSecrets.map((secret) => secret.key)).toContain(
            'DATABASE_PASSWORD'
        )

        const copied = await exportDocument(report.projectId)
        expect(copied.serviceIds).not.toContain(sourceServiceId)
        expect(copied.serviceIds).toHaveLength(1)
        expect(copied.content).not.toContain('super-secret-value')
    })

    it('applies the skip and rename policies to a repeat import', async () => {
        const source = await createProject(`transfer-policy-${suffix}`)
        await createService(source)
        const exported = await exportDocument(source)

        const skip = await context.http
            .post('/project-transfer/import')
            .set('cookie', admin.cookie)
            .send({
                content: exported.content,
                targetProjectId: source,
                conflictPolicy: 'skip',
            })
            .expect(200)
        expect((skip.body as { status: string }).status).toBe('partial')

        const rename = await context.http
            .post('/project-transfer/import')
            .set('cookie', admin.cookie)
            .send({
                content: exported.content,
                targetProjectId: source,
                conflictPolicy: 'rename',
            })
            .expect(200)
        expect((rename.body as { status: string }).status).toBe('success')

        const after = await exportDocument(source)
        expect(after.content).toContain('"name":"api-2"')
    })

    it('rolls a failed import back and leaves no project behind', async () => {
        const source = await createProject(`transfer-cleanup-${suffix}`)
        await createService(source)
        const exported = await exportDocument(source)
        const document = JSON.parse(exported.content) as {
            services: {
                name: string
                builder: { runnerId: string; config: Record<string, unknown> }
            }[]
            checksum: string
        }
        document.services.push({
            ...document.services[0],
            name: 'broken',
            builder: {
                runnerId: 'manual',
                config: {
                    strategy: 'not-a-real-strategy',
                    networkMode: 'bridge',
                    gracefulShutdownSeconds: 10,
                },
            },
        })
        const { checksum: _checksum, ...rest } = document
        const broken = { ...rest, checksum: checksumOf(rest) }

        const targetName = `transfer-broken-${suffix}`
        const response = await context.http
            .post('/project-transfer/import')
            .set('cookie', admin.cookie)
            .send({
                content: JSON.stringify(broken),
                targetProjectName: targetName,
                conflictPolicy: 'rename',
            })
            .expect(200)

        const report = response.body as { status: string; projectId: null }
        expect(report.status).toBe('failed')
        expect(report.projectId).toBeNull()

        const rows = await context.runtime.runtimePool.query(
            'select count(*)::int as n from projects where name = $1',
            [targetName]
        )
        expect((rows.rows[0] as { n: number }).n).toBe(0)
    })

    it('refuses a caller with no access to the target project', async () => {
        const source = await createProject(`transfer-role-${suffix}`)
        const exported = await exportDocument(source)

        await context.http
            .post('/project-transfer/import')
            .set('cookie', viewer.cookie)
            .send({
                content: exported.content,
                targetProjectId: source,
                conflictPolicy: 'rename',
            })
            .expect(403)
    })

    it('moves a service to another project with a conflict-safe name', async () => {
        const source = await createProject(`transfer-move-src-${suffix}`)
        const target = await createProject(`transfer-move-dst-${suffix}`)
        const serviceId = await createService(source)
        await createService(target)

        const response = await context.http
            .post(`/project-transfer/services/${serviceId}/move`)
            .set('cookie', admin.cookie)
            .send({
                targetProjectId: target,
                conflictPolicy: 'rename',
            })
            .expect(200)

        const report = response.body as { status: string }
        expect(report.status).toBe('success')

        const moved = await exportDocument(target)
        expect(moved.content).toContain('"name":"api-2"')
        const sourceAfter = await exportDocument(source)
        expect(sourceAfter.serviceIds).toEqual([])
    })
})
