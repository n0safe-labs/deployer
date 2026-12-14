import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DeploymentTemplate } from '@deployer/contracts-entities'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'

import { TemplateStore } from '../../repositories/template.repository'
import {
    TemplateMigrationConfirmationRequired,
    TemplateMigrationDirection,
    TemplateMigrationGap,
    TemplateMigrationIncompatible,
    TemplateMigrationKindMismatch,
    TemplateMigrationSourceMismatch,
} from '../../template.errors'

import { TemplateServiceImpl } from './template.service'

import type { TemplateStoreShape } from '../../repositories/template.repository'

const now = new Date('2026-12-08T00:00:00.000Z')
const templateId = '11111111-1111-4111-8111-111111111111'
const installationId = '22222222-2222-4222-8222-222222222222'

const legacyAppConfig = {
    image: 'example/app:1',
    command: [],
    args: [],
    env: { PORT: '3000', DATA_DIR: '/data' },
    generatedSecrets: {},
    mounts: [],
}

function template(
    overrides: Partial<DeploymentTemplate> = {}
): DeploymentTemplate {
    return {
        id: templateId,
        key: 'n8n',
        name: 'n8n',
        description: null,
        kind: 'app',
        scope: 'global',
        version: '1.0.0',
        status: 'active',
        isSystem: true,
        metadata: null,
        config: legacyAppConfig,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

const installation = {
    id: installationId,
    templateId,
    templateKey: 'n8n',
    templateVersion: '1.0.0',
    projectId: '33333333-3333-4333-8333-333333333333',
    environmentId: null,
    serviceId: null,
    deploymentId: null,
    name: 'n8n',
    status: 'installed' as const,
    metadata: null,
    createdAt: now,
    updatedAt: now,
}

describe('TemplateService version migrations', () => {
    let store: {
        findById: ReturnType<typeof vi.fn>
        findInstallationById: ReturnType<typeof vi.fn>
        applyVersionMigration: ReturnType<typeof vi.fn>
    }
    let current: DeploymentTemplate
    let installationRow: typeof installation
    let target: DeploymentTemplate

    const run = <A, E>(
        effect: Effect.Effect<A, E, TemplateStore | ProjectDb | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    TemplateStore,
                    store as unknown as TemplateStoreShape
                ),
                // The store is faked; the transaction is its own spec's concern.
                Effect.provideService(ProjectDb, {} as never),
                Effect.provideService(DatabasePort, { db: {} as never })
            )
        )

    const previewInput = {
        templateId,
        kind: 'app' as const,
        direction: 'up' as const,
        sourceVersion: '1.0.0',
        targetVersion: '2.0.0',
        sourceConfig: legacyAppConfig,
    }

    beforeEach(() => {
        current = template()
        installationRow = installation
        target = template({
            id: '99999999-9999-4999-8999-999999999999',
            version: '2.0.0',
        })
        store = {
            findById: vi.fn(() => Effect.succeed(current)),
            findInstallationById: vi.fn(() => Effect.succeed(installationRow)),
            // The store never rewrites the source row: it returns the TARGET row
            // and re-points the installation to it.
            applyVersionMigration: vi.fn(
                (input: {
                    nextVersion: string
                    config: Record<string, unknown>
                    installationId?: string
                }) => {
                    target = {
                        ...target,
                        version: input.nextVersion,
                        config: input.config as DeploymentTemplate['config'],
                    }
                    if (input.installationId !== undefined) {
                        installationRow = {
                            ...installationRow,
                            templateId: target.id,
                            templateVersion: input.nextVersion,
                        }
                    }
                    return Effect.succeed({
                        template: target,
                        installationsUpdated:
                            input.installationId === undefined ? 0 : 1,
                    })
                }
            ),
        }
    })

    it('previews the exact fields and transform chain', async () => {
        const service = new TemplateServiceImpl()
        const result = await run(
            service.previewVersionMigration({
                ...previewInput,
                installationId,
            })
        )
        expect(result.canMigrate).toBe(true)
        expect(result.transforms.map((transform) => transform.id)).toEqual([
            'app-port-env-1.0.0-to-1.1.0',
            'app-data-mount-1.1.0-to-2.0.0',
        ])
        expect(result.changes.map((change) => change.path.join('.'))).toEqual(
            expect.arrayContaining([
                'env.PORT',
                'env.DATA_DIR',
                'port',
                'mounts',
            ])
        )
        expect(result.safetyChecks.map((check) => check.id)).toEqual([
            'source-version',
            'installation-version',
            'compatibility',
            'config-valid',
        ])
    })

    it('refuses a real apply without confirmation', async () => {
        const service = new TemplateServiceImpl()
        await expect(
            run(
                service.applyVersionMigration({
                    ...previewInput,
                    dryRun: false,
                    confirm: false,
                })
            )
        ).rejects.toBeInstanceOf(TemplateMigrationConfirmationRequired)
        expect(store.applyVersionMigration).not.toHaveBeenCalled()
    })

    it('does not write during a dry run', async () => {
        const service = new TemplateServiceImpl()
        const result = await run(
            service.applyVersionMigration({
                ...previewInput,
                dryRun: true,
            })
        )
        expect(result.applied).toBe(false)
        expect(result.dryRun).toBe(true)
        expect(store.applyVersionMigration).not.toHaveBeenCalled()
    })

    it('maps a version gap to a typed refusal', async () => {
        const service = new TemplateServiceImpl()
        await expect(
            run(
                service.applyVersionMigration({
                    ...previewInput,
                    targetVersion: '9.9.9',
                    confirm: true,
                })
            )
        ).rejects.toBeInstanceOf(TemplateMigrationGap)
        expect(store.applyVersionMigration).not.toHaveBeenCalled()
    })

    it('refuses a target that fails a declared requirement', async () => {
        current = template({
            config: {
                ...legacyAppConfig,
                requires: {
                    architectures: ['amd64'],
                    engineVersions: [],
                    images: [],
                    operatingSystems: [],
                },
            },
        })
        const service = new TemplateServiceImpl()
        await expect(
            run(
                service.applyVersionMigration({
                    ...previewInput,
                    target: { architecture: 'arm64' },
                    confirm: true,
                })
            )
        ).rejects.toBeInstanceOf(TemplateMigrationIncompatible)
        expect(store.applyVersionMigration).not.toHaveBeenCalled()
    })

    it('refuses an up migration that would downgrade', async () => {
        current = template({
            version: '2.0.0',
            config: {
                image: 'example/app:2',
                port: 3000,
                command: [],
                args: [],
                env: {},
                generatedSecrets: {},
                mounts: [],
            },
        })
        const service = new TemplateServiceImpl()
        await expect(
            run(
                service.applyVersionMigration({
                    ...previewInput,
                    sourceVersion: '2.0.0',
                    targetVersion: '1.0.0',
                    sourceConfig: current.config,
                    confirm: true,
                })
            )
        ).rejects.toBeInstanceOf(TemplateMigrationDirection)
    })

    it('refuses a template whose kind does not match the transform', async () => {
        const service = new TemplateServiceImpl()
        await expect(
            run(
                service.applyVersionMigration({
                    ...previewInput,
                    kind: 'database',
                    confirm: true,
                })
            )
        ).rejects.toBeInstanceOf(TemplateMigrationKindMismatch)
    })

    it('refuses an installation that is not the previewed source', async () => {
        store.findInstallationById = vi.fn(() =>
            Effect.succeed({ ...installation, templateVersion: '2.0.0' })
        )
        const service = new TemplateServiceImpl()
        await expect(
            run(
                service.previewVersionMigration({
                    ...previewInput,
                    installationId,
                })
            )
        ).rejects.toBeInstanceOf(TemplateMigrationSourceMismatch)
    })

    it('applies the transform to the stored config and installation together', async () => {
        const service = new TemplateServiceImpl()
        const result = await run(
            service.applyVersionMigration({
                ...previewInput,
                installationId,
                confirm: true,
            })
        )
        expect(result.applied).toBe(true)
        expect(result.installationsUpdated).toBe(1)
        expect(store.applyVersionMigration).toHaveBeenCalledWith({
            templateId,
            installationId,
            expectedVersion: '1.0.0',
            nextVersion: '2.0.0',
            config: expect.objectContaining({
                port: 3000,
                mounts: [{ volume: 'data', target: '/data', readOnly: false }],
            }),
            transformIds: [
                'app-port-env-1.0.0-to-1.1.0',
                'app-data-mount-1.1.0-to-2.0.0',
            ],
        })
        // The source row is immutable; the target row carries the new version.
        expect(current.version).toBe('1.0.0')
        expect(target.version).toBe('2.0.0')
    })

    it('refuses a second apply once the installation points at the target row', async () => {
        const service = new TemplateServiceImpl()
        await run(
            service.applyVersionMigration({
                ...previewInput,
                installationId,
                confirm: true,
            })
        )
        await expect(
            run(
                service.applyVersionMigration({
                    ...previewInput,
                    installationId,
                    confirm: true,
                })
            )
        ).rejects.toBeInstanceOf(TemplateMigrationSourceMismatch)
        expect(store.applyVersionMigration).toHaveBeenCalledTimes(1)
    })

    it('returns no write when the template is already at the target', async () => {
        current = template({ version: '2.0.0' })
        const service = new TemplateServiceImpl()
        const result = await run(
            service.applyVersionMigration({
                ...previewInput,
                sourceVersion: '2.0.0',
                confirm: true,
            })
        )
        expect(result.applied).toBe(false)
        expect(result.issues.map((issue) => issue.code)).toContain(
            'template.migration.current'
        )
        expect(store.applyVersionMigration).not.toHaveBeenCalled()
    })
})
