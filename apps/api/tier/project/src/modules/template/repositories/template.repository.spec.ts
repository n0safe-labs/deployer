import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DeploymentTemplate } from '@deployer/contracts-entities'
import {
    deploymentTemplates,
    templateCatalogueState,
    templateInstallations,
} from '@deployer/schema/global/project/template'

import {
    ProjectConflict,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'

import { TemplateStoreImpl } from './template.repository'

const now = new Date('2026-12-08T00:00:00.000Z')
const templateId = '11111111-1111-4111-8111-111111111111'
const targetId = '99999999-9999-4999-8999-999999999999'
const installationId = '22222222-2222-4222-8222-222222222222'
const secondInstallationId = '88888888-8888-4888-8888-888888888888'

const currentConfig = {
    image: 'example/app:2',
    port: 3000,
    command: [],
    args: [],
    env: {},
    generatedSecrets: {},
    mounts: [{ volume: 'data', target: '/data', readOnly: false }],
}

function templateRow(
    version = '2.0.0',
    overrides: Partial<DeploymentTemplate> = {}
): DeploymentTemplate {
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
        metadata: { category: 'app' },
        config: currentConfig,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

function installationRow(
    version = '1.0.0',
    overrides: Record<string, unknown> = {}
) {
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
        ...overrides,
    }
}

function rowsChain<T>(value: T[]) {
    return {
        limit: () => Promise.resolve(value),
        then: (
            resolve: (result: T[]) => unknown,
            reject?: (error: unknown) => unknown
        ) => Promise.resolve(value).then(resolve, reject),
    }
}

type Write = { table: unknown; values: Record<string, unknown> }

function harness(options: {
    source?: ReturnType<typeof templateRow> | null
    target?: ReturnType<typeof templateRow> | null
    installations?: ReturnType<typeof installationRow>[]
    insertReturning?: ReturnType<typeof templateRow>[]
}) {
    const writes: Write[] = []
    let templateSelect = 0
    const db = {
        select: () => ({
            from: (table: unknown) => ({
                where: () => {
                    if (table === templateInstallations) {
                        return rowsChain(options.installations ?? [])
                    }
                    templateSelect += 1
                    if (templateSelect === 1) {
                        return rowsChain(
                            options.source === null ||
                                options.source === undefined
                                ? []
                                : [options.source]
                        )
                    }
                    return rowsChain(
                        options.target === null || options.target === undefined
                            ? []
                            : [options.target]
                    )
                },
            }),
        }),
        insert: (table: unknown) => ({
            values: (values: Record<string, unknown>) => {
                writes.push({ table, values })
                return {
                    onConflictDoNothing: () => ({
                        returning: () =>
                            Promise.resolve(options.insertReturning ?? []),
                    }),
                }
            },
        }),
        update: (table: unknown) => ({
            set: (values: Record<string, unknown>) => {
                writes.push({ table, values })
                return {
                    where: () => Promise.resolve([]),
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
    return { writes, db, projectDb }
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
    config: currentConfig,
    transformIds: ['app-port-env-1.0.0-to-1.1.0'],
}

describe('template migration persistence', () => {
    it('inserts the target row and re-points the installation without touching the source', async () => {
        const source = templateRow('1.0.0')
        const target = templateRow('2.0.0', { id: targetId })
        const { writes, projectDb } = harness({
            source,
            target: null,
            installations: [installationRow()],
            insertReturning: [target],
        })
        const service = new TemplateStoreImpl()
        const result = await run(
            service.applyVersionMigration(input),
            projectDb
        )

        expect(result.template.id).toBe(targetId)
        expect(result.installationsUpdated).toBe(1)
        // The source row is the source of truth: it is never rewritten.
        expect(
            writes.filter((write) => write.table === deploymentTemplates)
        ).toHaveLength(1)
        expect(
            writes.some(
                (write) =>
                    write.table === deploymentTemplates &&
                    write.values.version === '1.0.0'
            )
        ).toBe(false)
        const targetWrite = writes.find(
            (write) => write.table === deploymentTemplates
        )
        expect(targetWrite?.values).toMatchObject({
            key: 'n8n',
            version: '2.0.0',
            config: currentConfig,
            metadata: { category: 'app' },
        })
        expect(source.version).toBe('1.0.0')
        expect(source.config).toEqual(currentConfig)
        expect(source.id).toBe(templateId)

        const installationWrite = writes.find(
            (write) => write.table === templateInstallations
        )
        expect(installationWrite?.values).toMatchObject({
            templateId: targetId,
            templateVersion: '2.0.0',
            metadata: {
                migration: {
                    fromVersion: '1.0.0',
                    toVersion: '2.0.0',
                    transformIds: ['app-port-env-1.0.0-to-1.1.0'],
                },
            },
        })
    })

    it('reuses an existing target row and inserts nothing', async () => {
        const target = templateRow('2.0.0', { id: targetId })
        const { writes, projectDb } = harness({
            source: templateRow('1.0.0'),
            target,
            installations: [installationRow()],
        })
        const result = await run(
            new TemplateStoreImpl().applyVersionMigration(input),
            projectDb
        )

        expect(result.template.id).toBe(targetId)
        expect(
            writes.filter((write) => write.table === deploymentTemplates)
        ).toEqual([])
        expect(
            writes.find((write) => write.table === templateInstallations)
                ?.values.templateId
        ).toBe(targetId)
    })

    it('re-points every sibling installation when none is named', async () => {
        const { writes, projectDb } = harness({
            source: templateRow('1.0.0'),
            target: templateRow('2.0.0', { id: targetId }),
            installations: [
                installationRow(),
                installationRow('1.0.0', { id: secondInstallationId }),
            ],
        })
        const result = await run(
            new TemplateStoreImpl().applyVersionMigration({
                ...input,
                installationId: undefined,
            }),
            projectDb
        )

        expect(result.installationsUpdated).toBe(2)
        const installationWrites = writes.filter(
            (write) => write.table === templateInstallations
        )
        expect(installationWrites).toHaveLength(2)
        expect(
            installationWrites.every(
                (write) =>
                    write.values.templateId === targetId &&
                    write.values.templateVersion === '2.0.0'
            )
        ).toBe(true)
    })

    it('refuses a source row that moved away from the expected version', async () => {
        const { writes, projectDb } = harness({
            source: templateRow('2.0.0'),
            installations: [installationRow()],
        })
        await expect(
            run(new TemplateStoreImpl().applyVersionMigration(input), projectDb)
        ).rejects.toBeInstanceOf(ProjectConflict)
        expect(writes).toEqual([])
    })

    it('refuses an installation that does not exist', async () => {
        const { projectDb } = harness({
            source: templateRow('1.0.0'),
            installations: [],
        })
        await expect(
            run(new TemplateStoreImpl().applyVersionMigration(input), projectDb)
        ).rejects.toBeInstanceOf(ResourceNotFound)
    })

    it('refuses an installation whose recorded version is not the source', async () => {
        const { projectDb } = harness({
            source: templateRow('1.0.0'),
            installations: [installationRow('0.9.0')],
        })
        await expect(
            run(new TemplateStoreImpl().applyVersionMigration(input), projectDb)
        ).rejects.toBeInstanceOf(ProjectConflict)
    })

    it('refuses a target row of another kind', async () => {
        const { projectDb } = harness({
            source: templateRow('1.0.0'),
            target: templateRow('2.0.0', { id: targetId, kind: 'database' }),
            installations: [installationRow()],
        })
        await expect(
            run(new TemplateStoreImpl().applyVersionMigration(input), projectDb)
        ).rejects.toBeInstanceOf(ProjectConflict)
    })
})

describe('template key lookups', () => {
    const runLookup = <A, E>(
        effect: Effect.Effect<A, E, DatabasePort>,
        rows: DeploymentTemplate[]
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(DatabasePort, {
                    db: {
                        select: () => ({
                            from: () => ({
                                where: () => ({
                                    limit: () => Promise.resolve(rows),
                                    then: (
                                        resolve: (
                                            value: DeploymentTemplate[]
                                        ) => unknown,
                                        reject?: (error: unknown) => unknown
                                    ) =>
                                        Promise.resolve(rows).then(
                                            resolve,
                                            reject
                                        ),
                                }),
                            }),
                        }),
                    },
                } as never)
            )
        )

    it('findByKey returns the highest version, not the most recently written row', async () => {
        const result = await runLookup(
            new TemplateStoreImpl().findByKey('n8n'),
            [
                templateRow('1.0.0', {
                    updatedAt: new Date('2026-12-08T00:00:00.000Z'),
                }),
                templateRow('2.0.0', {
                    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
                }),
                templateRow('1.1.0'),
            ]
        )
        expect(result?.version).toBe('2.0.0')
    })

    it('findByKeyAndVersion reads the exact row', async () => {
        const result = await runLookup(
            new TemplateStoreImpl().findByKeyAndVersion('n8n', '1.1.0'),
            [templateRow('1.1.0')]
        )
        expect(result?.version).toBe('1.1.0')
    })
})

describe('catalogue reconciliation', () => {
    type PublishedRow = {
        template: DeploymentTemplate
        metadata: Record<string, unknown>
    }

    function published(
        version: string,
        config: Record<string, unknown>,
        metadata: Record<string, unknown>
    ): PublishedRow {
        return {
            template: {
                ...templateRow(version),
                config,
            } as unknown as DeploymentTemplate,
            metadata,
        }
    }

    function reconcileHarness(existing: DeploymentTemplate[]) {
        const writes = {
            updates: [] as Record<string, unknown>[],
            inserts: [] as Record<string, unknown>[],
            state: null as Record<string, unknown> | null,
        }
        const db = {
            select: () => ({
                from: () => ({
                    where: () => Promise.resolve(existing),
                }),
            }),
            insert: (table: unknown) => ({
                values: (values: unknown) => {
                    if (table === templateCatalogueState) {
                        writes.state = values as Record<string, unknown>
                        return {
                            onConflictDoUpdate: () => Promise.resolve([]),
                        }
                    }
                    writes.inserts.push(
                        ...((Array.isArray(values)
                            ? values
                            : [values]) as Record<string, unknown>[])
                    )
                    const written = Array.isArray(values)
                        ? values.map((_, index) => ({
                              id: `inserted-${String(index)}`,
                          }))
                        : [{ id: 'inserted' }]
                    return {
                        onConflictDoNothing: () => ({
                            returning: () => Promise.resolve(written),
                        }),
                    }
                },
            }),
            update: (table: unknown) => ({
                set: (values: Record<string, unknown>) => {
                    if (table === deploymentTemplates)
                        writes.updates.push(values)
                    return { where: () => Promise.resolve([]) }
                },
            }),
        }
        return { writes, db }
    }

    const runReconcile = (
        store: TemplateStoreImpl,
        rows: PublishedRow[],
        revision: number,
        db: unknown
    ) =>
        Effect.runPromise(
            store
                .reconcileCatalogue(
                    rows as unknown as Parameters<
                        TemplateStoreImpl['reconcileCatalogue']
                    >[0],
                    revision
                )
                .pipe(Effect.provideService(DatabasePort, { db } as never))
        )

    it('inserts missing versions, updates changed system rows and bumps the revision', async () => {
        const legacyConfig = {
            image: 'example/app:1',
            env: { PORT: '3000' },
            command: [],
            args: [],
            generatedSecrets: {},
            mounts: [],
        }
        const currentMeta = { category: 'app' }
        const rows = [
            published('2.0.0', currentConfig, currentMeta),
            published(
                '1.1.0',
                { ...currentConfig, port: 3000 },
                {
                    ...currentMeta,
                    versionInfo: { installable: true },
                }
            ),
            published('1.0.0', legacyConfig, {
                ...currentMeta,
                versionInfo: { installable: false, deprecated: true },
            }),
        ]
        const { writes, db } = reconcileHarness([
            templateRow('2.0.0'),
            templateRow('1.0.0'),
        ])

        const result = await runReconcile(new TemplateStoreImpl(), rows, 2, db)

        expect(result).toEqual({ inserted: 1, updated: 1, skipped: 1 })
        expect(writes.inserts).toHaveLength(1)
        expect(writes.inserts[0]).toMatchObject({
            key: 'n8n',
            version: '1.1.0',
        })
        expect(writes.updates).toHaveLength(1)
        expect(writes.updates[0]).toMatchObject({
            config: legacyConfig,
            metadata: {
                versionInfo: { installable: false, deprecated: true },
            },
        })
        expect(writes.state).toMatchObject({
            key: 'catalogue',
            revision: 2,
        })
    })

    it('never adopts an operator row that shares a key and version', async () => {
        const operatorRow = templateRow('2.0.0', { isSystem: false })
        const { writes, db } = reconcileHarness([operatorRow])
        const rows = [
            published(
                '2.0.0',
                { ...currentConfig, image: 'other:1' },
                {
                    versionInfo: { installable: true },
                }
            ),
        ]

        const result = await runReconcile(new TemplateStoreImpl(), rows, 2, db)

        expect(result.updated).toBe(0)
        expect(result.inserted).toBe(0)
        expect(writes.updates).toEqual([])
        expect(writes.inserts).toEqual([])
    })
})

describe('template installation persistence', () => {
    it('records the env override keys, never their values', async () => {
        const writes: Write[] = []
        const db = {
            insert: (table: unknown) => ({
                values: (values: Record<string, unknown>) => {
                    writes.push({ table, values })
                    return {
                        returning: () =>
                            Promise.resolve([
                                installationRow('2.0.0', {
                                    id: installationId,
                                }),
                            ]),
                    }
                },
            }),
        }
        const projectDb = {
            use: (
                fn: (value: unknown, signal: AbortSignal) => Promise<unknown>
            ) => Effect.tryPromise(() => fn(db, new AbortController().signal)),
        }

        await run(
            new TemplateStoreImpl().createInstallation({
                template: {
                    ...templateRow('2.0.0'),
                    config: currentConfig,
                },
                install: {
                    templateId,
                    version: '2.0.0',
                    environment: 'production',
                    deploy: false,
                    env: { DATABASE_URL: 'postgres://secret', MODE: 'fast' },
                },
                projectId: '33333333-3333-4333-8333-333333333333',
                environmentId: null,
                serviceId: null,
                createdBy: 'user-1',
            }),
            projectDb
        )

        expect(writes[0]?.values.metadata).toMatchObject({
            templateKind: 'app',
            envOverrideKeys: ['DATABASE_URL', 'MODE'],
        })
        expect(writes[0]?.values.metadata).not.toHaveProperty('DATABASE_URL')
    })

    it('records parameter overrides redacted: secrets are null in the column and absent from metadata', async () => {
        const writes: Write[] = []
        const db = {
            insert: (table: unknown) => ({
                values: (values: Record<string, unknown>) => {
                    writes.push({ table, values })
                    return {
                        returning: () =>
                            Promise.resolve([
                                installationRow('2.0.0', {
                                    id: installationId,
                                }),
                            ]),
                    }
                },
            }),
        }
        const projectDb = {
            use: (
                fn: (value: unknown, signal: AbortSignal) => Promise<unknown>
            ) => Effect.tryPromise(() => fn(db, new AbortController().signal)),
        }

        await run(
            new TemplateStoreImpl().createInstallation({
                template: {
                    ...templateRow('2.0.0'),
                    config: currentConfig,
                },
                install: {
                    templateId,
                    version: '2.0.0',
                    environment: 'production',
                    deploy: false,
                    env: { MODE: 'fast' },
                    parameters: {
                        API_KEY: 'super-secret-value',
                        MODE: 'fast',
                    },
                },
                projectId: '33333333-3333-4333-8333-333333333333',
                environmentId: null,
                serviceId: null,
                createdBy: 'user-1',
                parameterOverrides: { API_KEY: null, MODE: 'fast' },
            }),
            projectDb
        )

        expect(writes[0]?.values.parameterOverrides).toEqual({
            API_KEY: null,
            MODE: 'fast',
        })
        expect(JSON.stringify(writes[0]?.values.metadata)).not.toContain(
            'super-secret-value'
        )
        expect(
            JSON.stringify(writes[0]?.values.parameterOverrides)
        ).not.toContain('super-secret-value')
    })
})
