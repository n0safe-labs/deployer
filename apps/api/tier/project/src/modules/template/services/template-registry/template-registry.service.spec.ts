import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DeploymentTemplate } from '@deployer/contracts-entities'
import type { TemplateRegistryManifest } from '@deployer/project-contracts/modules/template/index'

import {
    ProjectConflict,
    ProjectInvalid,
} from '@/modules/project/domain/project/project.errors'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { TemplateStore } from '../../repositories/template.repository'
import { TemplateRegistryUntrusted } from '../../template.errors'

import { TemplateRegistryService } from './template-registry.service'

import type { TemplateStoreShape } from '../../repositories/template.repository'

/**
 * Registry import is metadata-only persistence: trust is a gate, an operator row
 * is never adopted, and every imported version keeps where it came from.
 */

const now = new Date('2026-12-08T00:00:00.000Z')

function manifest(
    overrides: {
        trust?: 'trusted' | 'untrusted'
        config?: Record<string, unknown>
    } = {}
): TemplateRegistryManifest {
    return {
        apiVersion: 'deployer.template-registry/v1',
        kind: 'TemplateRegistry',
        source: {
            id: 'acme',
            name: 'Acme templates',
            url: 'https://templates.acme.dev',
            trust: overrides.trust ?? 'trusted',
        },
        templates: [
            {
                key: 'n8n',
                name: 'n8n',
                description: 'Workflow automation',
                kind: 'app',
                scope: 'global',
                status: 'active',
                isSystem: false,
                metadata: { tags: ['automation'] },
                versions: [
                    {
                        version: '1.0.0',
                        config: (overrides.config ?? {
                            image: 'n8nio/n8n:1.0.0',
                            port: 5678,
                            command: [],
                            args: [],
                            env: { N8N_DIAGNOSTICS_ENABLED: 'false' },
                            generatedSecrets: {},
                            mounts: [],
                        }) as unknown as TemplateRegistryManifest['templates'][number]['versions'][number]['config'],
                        releasedAt: '2026-01-01T00:00:00.000Z',
                        changelog: 'Initial import.',
                        breaking: false,
                        deprecated: false,
                        installable: true,
                        configManifest: {
                            id: 'acme-n8n-0.9.0-to-1.0.0',
                            kind: 'app',
                            fromVersion: '0.9.0',
                            toVersion: '1.0.0',
                            title: 'Registry step',
                            changelog: null,
                            breaking: false,
                            changes: [],
                            migrations: [],
                        },
                    },
                    {
                        version: '1.1.0',
                        config: {
                            image: 'n8nio/n8n:1.1.0',
                            port: 5678,
                            command: [],
                            args: [],
                            env: {},
                            generatedSecrets: {},
                            mounts: [],
                        },
                        releasedAt: null,
                        changelog: null,
                        breaking: false,
                        deprecated: false,
                        installable: true,
                    },
                ],
            },
        ],
    }
}

const storedTemplate = (
    version: string,
    overrides: Partial<DeploymentTemplate> = {}
): DeploymentTemplate => ({
    id: `44444444-4444-4444-8444-${version.replaceAll('.', '').padEnd(12, '0')}`,
    key: 'n8n',
    name: 'n8n',
    description: null,
    kind: 'app',
    scope: 'global',
    version,
    status: 'active',
    isSystem: false,
    metadata: {
        registry: {
            id: 'acme',
            name: 'Acme templates',
            url: 'https://templates.acme.dev',
            trust: 'trusted',
            importedAt: '2026-12-01T00:00:00.000Z',
        },
    },
    config: {
        image: 'n8nio/n8n:1.0.0',
        command: [],
        args: [],
        env: {},
        generatedSecrets: {},
        mounts: [],
    },
    createdBy: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
})

function harness(overrides: Record<string, ReturnType<typeof vi.fn>> = {}) {
    const store = {
        listRegistryRows: vi.fn(() => Effect.succeed([])),
        findVersionsByKeys: vi.fn(() => Effect.succeed([])),
        upsertRegistryVersions: vi.fn((_rows: readonly unknown[]) =>
            Effect.succeed({ inserted: 2, updated: 0 })
        ),
        ...overrides,
    }
    const run = <A, E>(
        effect: Effect.Effect<A, E, TemplateStore | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    TemplateStore,
                    store as unknown as TemplateStoreShape
                ),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { store, run }
}

describe('TemplateRegistryService.listManifests', () => {
    it('lists the builtin catalogue first and groups imported rows by source', async () => {
        const h = harness({
            listRegistryRows: vi.fn(() =>
                Effect.succeed([
                    storedTemplate('1.0.0'),
                    storedTemplate('1.1.0'),
                    storedTemplate('2.0.0', {
                        key: 'plausible',
                        metadata: {
                            registry: {
                                id: 'acme',
                                name: 'Acme templates',
                                url: 'https://templates.acme.dev',
                                trust: 'untrusted',
                                importedAt: '2026-12-02T00:00:00.000Z',
                            },
                        },
                    }),
                ])
            ),
        })
        const service = new TemplateRegistryService.live()

        const result = await h.run(service.listManifests())

        expect(result.manifests[0]).toMatchObject({
            source: {
                id: 'builtin',
                name: 'Deployer built-in catalogue',
                url: null,
                trust: 'trusted',
            },
            importedAt: null,
            isDefault: true,
        })
        expect(result.manifests[0]?.templateCount).toBeGreaterThan(40)
        expect(result.manifests[1]).toMatchObject({
            source: {
                id: 'acme',
                name: 'Acme templates',
                trust: 'trusted',
            },
            templateCount: 2,
            versionCount: 3,
            importedAt: '2026-12-02T00:00:00.000Z',
            isDefault: false,
        })
        expect(result.policy).toMatchObject({
            mode: 'trusted-only',
            allowUntrustedImport: false,
        })
    })
})

describe('TemplateRegistryService.importManifest', () => {
    it('imports a trusted manifest and persists provenance per version', async () => {
        const h = harness()
        const service = new TemplateRegistryService.live()

        const result = await h.run(
            service.importManifest({ manifest: manifest() })
        )

        expect(result).toEqual({
            sourceId: 'acme',
            trust: 'trusted',
            templates: 1,
            versions: 2,
            inserted: 2,
            updated: 0,
        })
        const rows = h.store.upsertRegistryVersions.mock.calls[0]?.[0] as {
            template: { key: string; version: string; metadata?: unknown }
            metadata: Record<string, unknown>
        }[]
        expect(rows).toHaveLength(2)
        expect(rows[0]?.template).toMatchObject({
            key: 'n8n',
            version: '1.0.0',
            isSystem: false,
        })
        expect(rows[0]?.metadata).toMatchObject({
            tags: ['automation'],
            registry: {
                id: 'acme',
                name: 'Acme templates',
                url: 'https://templates.acme.dev',
                trust: 'trusted',
                importedAt: expect.any(String),
            },
            versionInfo: {
                releasedAt: '2026-01-01T00:00:00.000Z',
                changelog: 'Initial import.',
                breaking: false,
                deprecated: false,
                installable: true,
            },
            versionManifest: {
                id: 'acme-n8n-0.9.0-to-1.0.0',
            },
        })
        expect(rows[1]?.metadata.versionManifest).toBeUndefined()
    })

    it('refuses an untrusted source without an explicit opt-in', async () => {
        const h = harness()
        const service = new TemplateRegistryService.live()

        await expect(
            h.run(
                service.importManifest({
                    manifest: manifest({ trust: 'untrusted' }),
                })
            )
        ).rejects.toBeInstanceOf(TemplateRegistryUntrusted)
        expect(h.store.upsertRegistryVersions).not.toHaveBeenCalled()
    })

    it('imports an untrusted source when the caller opts in', async () => {
        const h = harness()
        const service = new TemplateRegistryService.live()

        const result = await h.run(
            service.importManifest({
                manifest: manifest({ trust: 'untrusted' }),
                allowUntrusted: true,
            })
        )

        expect(result.trust).toBe('untrusted')
        expect(h.store.upsertRegistryVersions).toHaveBeenCalledTimes(1)
    })

    it('refuses to overwrite an operator row from another source', async () => {
        const h = harness({
            findVersionsByKeys: vi.fn(() =>
                Effect.succeed([
                    storedTemplate('1.0.0', {
                        isSystem: false,
                        metadata: {
                            registry: {
                                id: 'someone-else',
                                name: 'Someone else',
                                url: null,
                                trust: 'trusted',
                            },
                        },
                    }),
                ])
            ),
        })
        const service = new TemplateRegistryService.live()

        await expect(
            h.run(service.importManifest({ manifest: manifest() }))
        ).rejects.toBeInstanceOf(ProjectConflict)
        expect(h.store.upsertRegistryVersions).not.toHaveBeenCalled()
    })

    it('updates a row the same source already wrote', async () => {
        const h = harness({
            findVersionsByKeys: vi.fn(() =>
                Effect.succeed([storedTemplate('1.0.0')])
            ),
        })
        const service = new TemplateRegistryService.live()

        await h.run(service.importManifest({ manifest: manifest() }))

        expect(h.store.upsertRegistryVersions).toHaveBeenCalledTimes(1)
    })

    it('refuses a manifest whose version config is invalid', async () => {
        const h = harness()
        const service = new TemplateRegistryService.live()

        await expect(
            h.run(
                service.importManifest({
                    manifest: manifest({
                        config: { hostPattern: '{{host}}' },
                    }),
                })
            )
        ).rejects.toBeInstanceOf(ProjectInvalid)
        expect(h.store.findVersionsByKeys).not.toHaveBeenCalled()
        expect(h.store.upsertRegistryVersions).not.toHaveBeenCalled()
    })
})
