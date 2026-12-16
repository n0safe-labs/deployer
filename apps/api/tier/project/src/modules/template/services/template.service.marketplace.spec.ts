import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DeploymentTemplate } from '@deployer/contracts-entities'

import { HttpRequest } from '@n0safe-labs/effect-core'

import { ResourceNotFound } from '@/modules/project/domain/project/project.errors'
import { ServiceStore } from '@/modules/service/repositories/service.repository'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { ServiceClient } from '@deployer/shared/server'

import { TemplateStore } from '../repositories/template.repository'

import { TemplateServiceImpl } from './template/template.service'

import type { TemplateStoreShape } from '../repositories/template.repository'
import type { TemplateVerificationRecord } from '@deployer/project-contracts/modules/template/index'

const now = new Date('2026-12-08T00:00:00.000Z')
const appId = '11111111-1111-4111-8111-111111111111'
const appOldId = '22222222-2222-4222-8222-222222222222'
const databaseId = '33333333-3333-4333-8333-333333333333'

function appTemplate(
    overrides: Partial<DeploymentTemplate> = {}
): DeploymentTemplate {
    return {
        id: appId,
        key: 'n8n',
        name: 'n8n',
        description: 'Workflow automation, long form.',
        kind: 'app',
        scope: 'global',
        version: '2.0.0',
        status: 'active',
        isSystem: true,
        metadata: {
            category: 'app',
            tags: ['automation'],
            slogan: 'Workflow automation',
            versionInfo: {
                releasedAt: '2026-11-01T00:00:00.000Z',
                changelog: null,
                breaking: false,
                deprecated: false,
                installable: true,
            },
        },
        config: {
            image: 'n8nio/n8n:2.0.0',
            port: 5678,
            command: [],
            args: [],
            env: { APP_NAME: 'n8n' },
            generatedSecrets: { GEN_KEY: 'hex32' },
            mounts: [{ volume: 'data', target: '/data', readOnly: false }],
        },
        createdBy: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

function databaseTemplate(): DeploymentTemplate {
    return {
        id: databaseId,
        key: 'postgres',
        name: 'PostgreSQL',
        description: 'Relational database.',
        kind: 'database',
        scope: 'global',
        version: '2.0.0',
        status: 'active',
        isSystem: true,
        metadata: {
            category: 'database',
            tags: ['database'],
            slogan: 'Relational database',
            versionInfo: {
                releasedAt: '2026-06-01T00:00:00.000Z',
                changelog: null,
                breaking: false,
                deprecated: false,
                installable: true,
            },
        },
        config: {
            engine: 'postgres',
            image: 'postgres:16-alpine',
            port: 5432,
            volumePath: '/var/lib/postgresql/data',
            volumeSizeGb: 5,
            databaseName: 'app',
            username: 'app',
            healthcheckTest: [],
        },
        createdBy: null,
        createdAt: now,
        updatedAt: now,
    }
}

function passedRecord(
    overrides: Partial<TemplateVerificationRecord> = {}
): TemplateVerificationRecord {
    return {
        templateId: appId,
        key: 'n8n',
        version: '2.0.0',
        status: 'passed',
        mode: 'install-shape',
        checkedAt: '2026-12-01T00:00:00.000Z',
        checkedBy: 'operator-1',
        evidence: {
            mode: 'install-shape',
            resources: [
                {
                    type: 'service',
                    name: 'n8n',
                    detail: 'n8nio/n8n:2.0.0 · port 5678',
                },
            ],
            assertions: [],
            failures: [],
        },
        ...overrides,
    }
}

function harness(
    options: {
        store?: Record<string, ReturnType<typeof vi.fn>>
    } = {}
) {
    const store = {
        findById: vi.fn(() => Effect.succeed(appTemplate())),
        findByKeyAndVersion: vi.fn(() => Effect.succeed(null)),
        listMarketplaceTemplates: vi.fn(() =>
            Effect.succeed([appTemplate(), databaseTemplate()])
        ),
        countInstallationsByTemplateIds: vi.fn(() =>
            Effect.succeed({ [appId]: 3, [databaseId]: 2 })
        ),
        latestVerificationFor: vi.fn(() => Effect.succeed(null)),
        latestVerificationsFor: vi.fn(() => Effect.succeed([])),
        recordVerification: vi.fn(
            (input: {
                templateId: string
                key: string
                version: string
                status: TemplateVerificationRecord['status']
                mode: TemplateVerificationRecord['mode']
                evidence: TemplateVerificationRecord['evidence']
                checkedBy: string | null
            }) =>
                Effect.succeed({
                    templateId: input.templateId,
                    key: input.key,
                    version: input.version,
                    status: input.status,
                    mode: input.mode,
                    checkedAt: '2026-12-08T00:00:00.000Z',
                    checkedBy: input.checkedBy,
                    evidence: input.evidence,
                } satisfies TemplateVerificationRecord)
        ),
        ...options.store,
    }
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | TemplateStore
            | DatabasePort
            | ProjectAccessService
            | ProjectAccessRepository
            | ServiceClient
            | ServiceStore
            | HttpRequest
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    TemplateStore,
                    store as unknown as TemplateStoreShape
                ),
                Effect.provideService(DatabasePort, { db: {} } as never),
                Effect.provideService(ProjectAccessService, {} as never),
                Effect.provideService(ProjectAccessRepository, {} as never),
                Effect.provideService(ServiceClient, {} as never),
                Effect.provideService(ServiceStore, {} as never),
                Effect.provideService(HttpRequest, {
                    headers: new Headers(),
                } as never)
            )
        )
    return { store, run }
}

describe('TemplateService marketplace browse', () => {
    beforeEach(() => vi.clearAllMocks())

    it('builds one card per key with versions, counts, creates and verified state', async () => {
        const older = appTemplate({
            id: appOldId,
            version: '1.1.0',
            metadata: {
                category: 'app',
                tags: ['automation'],
                slogan: 'Workflow automation',
                versionInfo: {
                    releasedAt: '2026-04-01T00:00:00.000Z',
                    changelog: null,
                    breaking: false,
                    deprecated: false,
                    installable: true,
                },
            },
        })
        const h = harness({
            store: {
                listMarketplaceTemplates: vi.fn(() =>
                    Effect.succeed([appTemplate(), older, databaseTemplate()])
                ),
                countInstallationsByTemplateIds: vi.fn(() =>
                    Effect.succeed({
                        [appId]: 3,
                        [appOldId]: 1,
                        [databaseId]: 2,
                    })
                ),
                latestVerificationsFor: vi.fn(() =>
                    Effect.succeed([passedRecord()])
                ),
            },
        })
        const service = new TemplateServiceImpl()

        const result = await h.run(service.browseCatalogue({}))

        expect(result.total).toBe(2)
        const n8n = result.items.find((entry) => entry.key === 'n8n')
        expect(n8n).toMatchObject({
            latestVersion: '2.0.0',
            description: 'Workflow automation',
            about: 'Workflow automation, long form.',
            category: 'app',
            categories: ['app', 'automation'],
            installCount: 4,
            verified: { state: 'verified', version: '2.0.0' },
            parameters: { total: 2, required: 0, hasSecrets: true },
            provider: { kind: 'platform', label: 'Platform' },
            releasedAt: '2026-11-01T00:00:00.000Z',
        })
        expect(n8n?.versions.map((version) => version.version)).toEqual([
            '2.0.0',
            '1.1.0',
        ])
        expect(n8n?.creates.resources[0]).toMatchObject({
            type: 'service',
            name: 'n8n',
        })
        const postgres = result.items.find((entry) => entry.key === 'postgres')
        expect(postgres).toMatchObject({
            kind: 'database',
            verified: { state: 'unverified', version: '2.0.0', evidence: null },
            parameters: { total: 0, required: 0, hasSecrets: false },
        })
        expect(postgres?.creates.resources[0]).toMatchObject({
            type: 'database',
            name: 'postgres',
        })
    })

    it('returns a valid empty page for an empty catalogue', async () => {
        const h = harness({
            store: {
                listMarketplaceTemplates: vi.fn(() => Effect.succeed([])),
                countInstallationsByTemplateIds: vi.fn(() =>
                    Effect.succeed({})
                ),
                latestVerificationsFor: vi.fn(() => Effect.succeed([])),
            },
        })
        const result = await h.run(
            new TemplateServiceImpl().browseCatalogue({})
        )
        expect(result).toMatchObject({ items: [], total: 0, totalPages: 0 })
    })
})

describe('TemplateService validateParameters', () => {
    beforeEach(() => vi.clearAllMocks())

    it('validates against the named row and applies defaults without secrets', async () => {
        const h = harness({
            store: {
                findById: vi.fn(() =>
                    Effect.succeed(
                        appTemplate({
                            config: {
                                image: 'n8nio/n8n:2.0.0',
                                port: 5678,
                                command: [],
                                args: [],
                                env: { APP_NAME: 'n8n', API_URL: '' },
                                generatedSecrets: { GEN_KEY: 'hex32' },
                                mounts: [],
                            },
                        })
                    )
                ),
            },
        })
        const service = new TemplateServiceImpl()

        const missing = await h.run(
            service.validateParameters({ templateId: appId, values: {} })
        )
        expect(missing.valid).toBe(false)
        expect(missing.fieldErrors).toEqual([
            expect.objectContaining({ field: 'API_URL', code: 'required' }),
        ])
        expect(missing.normalizedValues).toEqual({ APP_NAME: 'n8n' })

        const supplied = await h.run(
            service.validateParameters({
                templateId: appId,
                values: { API_URL: 'https://example.test' },
            })
        )
        expect(supplied.valid).toBe(true)
        expect(supplied.normalizedValues).toEqual({
            APP_NAME: 'n8n',
            API_URL: 'https://example.test',
        })
        expect(supplied.normalizedValues).not.toHaveProperty('GEN_KEY')
    })

    it('refuses an unknown template and an unknown version', async () => {
        const missing = harness({
            store: {
                findById: vi.fn(() => Effect.succeed(null)),
            },
        })
        await expect(
            missing.run(
                new TemplateServiceImpl().validateParameters({
                    templateId: appId,
                    values: {},
                })
            )
        ).rejects.toBeInstanceOf(ResourceNotFound)

        const wrongVersion = harness()
        await expect(
            wrongVersion.run(
                new TemplateServiceImpl().validateParameters({
                    templateId: appId,
                    version: '9.9.9',
                    values: {},
                })
            )
        ).rejects.toBeInstanceOf(ResourceNotFound)
    })
})

describe('TemplateService verification', () => {
    beforeEach(() => vi.clearAllMocks())

    it('getVerification is unverified with no record, verified after a pass, failed after a later failure', async () => {
        let latest: TemplateVerificationRecord | null = null
        const h = harness({
            store: {
                latestVerificationFor: vi.fn(() => Effect.succeed(latest)),
            },
        })
        const service = new TemplateServiceImpl()
        const input = { templateId: appId, version: '2.0.0' }

        expect(await h.run(service.getVerification(input))).toEqual({
            state: 'unverified',
            version: '2.0.0',
            checkedAt: null,
            evidence: null,
        })

        latest = passedRecord()
        expect(await h.run(service.getVerification(input))).toMatchObject({
            state: 'verified',
            version: '2.0.0',
            checkedAt: '2026-12-01T00:00:00.000Z',
        })

        latest = passedRecord({
            status: 'failed',
            checkedAt: '2026-12-02T00:00:00.000Z',
        })
        expect(await h.run(service.getVerification(input))).toMatchObject({
            state: 'failed',
            version: '2.0.0',
        })
    })

    it('runVerification passes a valid template, records install-shape evidence and derives resources', async () => {
        const h = harness()
        const service = new TemplateServiceImpl()

        const record = await h.run(
            service.runVerification(appId, '2.0.0', 'operator-1')
        )

        expect(record.status).toBe('passed')
        expect(record.checkedBy).toBe('operator-1')
        expect(record.evidence.mode).toBe('install-shape')
        expect(record.evidence.assertions.map((a) => a.id)).toEqual([
            'config-parses',
            'template-valid',
            'parameters-valid',
            'compatibility-not-incompatible',
            'resources-derived',
            'installable',
        ])
        expect(
            record.evidence.assertions.every((assertion) => assertion.passed)
        ).toBe(true)
        expect(record.evidence.failures).toEqual([])
        expect(record.evidence.resources).toContainEqual({
            type: 'service',
            name: 'n8n',
            detail: 'n8nio/n8n:2.0.0 · port 5678',
        })
        expect(h.store.recordVerification).toHaveBeenCalledWith(
            expect.objectContaining({
                templateId: appId,
                version: '2.0.0',
                status: 'passed',
                checkedBy: 'operator-1',
            })
        )
        // Evidence names generated secrets; it never values them.
        expect(JSON.stringify(record.evidence)).not.toContain('hex32')
    })

    it('runVerification fails (and still records) when the config is invalid', async () => {
        const broken = appTemplate({
            config: {} as unknown as DeploymentTemplate['config'],
        })
        const h = harness({
            store: {
                findById: vi.fn(() => Effect.succeed(broken)),
            },
        })
        const service = new TemplateServiceImpl()

        const record = await h.run(
            service.runVerification(appId, '2.0.0', 'operator-1')
        )

        expect(record.status).toBe('failed')
        expect(
            record.evidence.assertions.find((a) => a.id === 'config-parses')
                ?.passed
        ).toBe(false)
        expect(record.evidence.failures.length).toBeGreaterThan(0)
        expect(record.evidence.resources).toEqual([])
        expect(h.store.recordVerification).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'failed' })
        )
    })

    it('runVerification refuses an unknown template row', async () => {
        const h = harness({
            store: { findById: vi.fn(() => Effect.succeed(null)) },
        })
        await expect(
            h.run(
                new TemplateServiceImpl().runVerification(
                    appId,
                    '2.0.0',
                    'operator-1'
                )
            )
        ).rejects.toBeInstanceOf(ResourceNotFound)
        expect(h.store.recordVerification).not.toHaveBeenCalled()
    })
})
