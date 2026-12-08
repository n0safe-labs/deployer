import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    deploymentTemplates,
    templateInstallations,
} from '@deployer/nest-schema/global/project/template'

import {
    ProjectConflict,
    ResourceNotFound,
} from '@/modules/project/domain/project.errors'

import { DatabasePort } from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'

import { TemplateStoreImpl } from './template.repository'

const now = new Date('2026-12-08T00:00:00.000Z')
const templateId = '11111111-1111-4111-8111-111111111111'
const installationId = '22222222-2222-4222-8222-222222222222'

const nextConfig = {
    image: 'example/app:2',
    port: 3000,
    command: [],
    args: [],
    env: {},
    generatedSecrets: {},
    mounts: [{ volume: 'data', target: '/data', readOnly: false }],
}

function templateRow(version = '2.0.0') {
    return {
        id: templateId,
        key: 'n8n',
        name: 'n8n',
        description: null,
        kind: 'app',
        scope: 'global',
        version,
        status: 'active',
        isSystem: true,
        metadata: null,
        config: nextConfig,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
    }
}

function installationRow(version = '1.0.0') {
    return {
        id: installationId,
        templateId,
        templateKey: 'n8n',
        templateVersion: version,
        projectId: '33333333-3333-4333-8333-333333333333',
        environmentId: null,
        serviceId: null,
        name: 'n8n',
        status: 'installed',
        deploymentId: null,
        createdBy: 'user-1',
        metadata: null,
        createdAt: now,
        updatedAt: now,
    }
}

function chain<T>(value: T) {
    return {
        limit: () => Promise.resolve(value),
        returning: () => Promise.resolve(value),
        then: (
            resolve: (result: T) => unknown,
            reject?: (error: unknown) => unknown
        ) => Promise.resolve(value).then(resolve, reject),
    }
}

function harness(options: {
    installations?: ReturnType<typeof installationRow>[]
    templateUpdate?: ReturnType<typeof templateRow>[]
}) {
    const writes: { table: unknown; values: Record<string, unknown> }[] = []
    const db = {
        select: () => ({
            from: () => ({
                where: () => chain(options.installations ?? []),
            }),
        }),
        update: (table: unknown) => ({
            set: (values: Record<string, unknown>) => {
                writes.push({ table, values })
                return {
                    where: () =>
                        chain(
                            table === deploymentTemplates
                                ? (options.templateUpdate ?? [templateRow()])
                                : []
                        ),
                }
            },
        }),
    }
    const projectDb = {
        use: (fn: (value: unknown, signal: AbortSignal) => Promise<unknown>) =>
            Effect.tryPromise(() => fn(db, new AbortController().signal)),
        transaction: (effect: Effect.Effect<unknown, unknown, unknown>) =>
            effect,
    }
    return { writes, projectDb }
}

const run = <A, E>(
    effect: Effect.Effect<A, E, ProjectDb | DatabasePort>,
    projectDb: unknown
) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(ProjectDb, projectDb as never),
            Effect.provideService(DatabasePort, { db: {} as never })
        )
    )

const input = {
    templateId,
    installationId,
    expectedVersion: '1.0.0',
    nextVersion: '2.0.0',
    config: nextConfig,
    transformIds: ['app-port-env-1.0.0-to-1.1.0'],
}

describe('template migration persistence', () => {
    it('writes the template and its installation in the same transaction', async () => {
        const { writes, projectDb } = harness({
            installations: [installationRow()],
        })
        const service = new TemplateStoreImpl()
        const result = await run(
            service.applyVersionMigration(input),
            projectDb
        )

        expect(result.installationsUpdated).toBe(1)
        const templateWrite = writes.find(
            (write) => write.table === deploymentTemplates
        )
        expect(templateWrite?.values).toMatchObject({
            version: '2.0.0',
            config: nextConfig,
        })
        const installationWrite = writes.find(
            (write) => write.table === templateInstallations
        )
        expect(installationWrite?.values.templateVersion).toBe('2.0.0')
        expect(installationWrite?.values.metadata).toMatchObject({
            migration: {
                fromVersion: '1.0.0',
                toVersion: '2.0.0',
                transformIds: ['app-port-env-1.0.0-to-1.1.0'],
            },
        })
    })

    it('refuses a template that moved away from the expected version', async () => {
        const { projectDb } = harness({
            installations: [installationRow()],
            templateUpdate: [],
        })
        await expect(
            run(new TemplateStoreImpl().applyVersionMigration(input), projectDb)
        ).rejects.toBeInstanceOf(ProjectConflict)
    })

    it('refuses an installation that does not exist', async () => {
        const { projectDb } = harness({ installations: [] })
        await expect(
            run(new TemplateStoreImpl().applyVersionMigration(input), projectDb)
        ).rejects.toBeInstanceOf(ResourceNotFound)
    })

    it('refuses an installation whose recorded version is not the source', async () => {
        const { projectDb } = harness({
            installations: [installationRow('0.9.0')],
        })
        await expect(
            run(new TemplateStoreImpl().applyVersionMigration(input), projectDb)
        ).rejects.toBeInstanceOf(ProjectConflict)
    })

    it('re-records every installation at the source version when none is named', async () => {
        const { writes, projectDb } = harness({
            installations: [installationRow(), installationRow()],
        })
        const result = await run(
            new TemplateStoreImpl().applyVersionMigration({
                ...input,
                installationId: undefined,
            }),
            projectDb
        )
        expect(result.installationsUpdated).toBe(2)
        expect(
            writes.filter((write) => write.table === templateInstallations)
        ).toHaveLength(2)
    })
})
