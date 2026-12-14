import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DeploymentTemplate } from '@deployer/contracts-entities'

import { ResourceNotFound } from '@/modules/project/domain/project/project.errors'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { TemplateStore } from '../repositories/template.repository'

import { TemplateServiceImpl } from './template/template.service'

import type { TemplateStoreShape } from '../repositories/template.repository'

/**
 * The version view is the dashboard's timeline read: every stored row of the key,
 * the manifests of the kind, and the config form of the selected row. The store is
 * faked; the service sorting/filtering is what is under test.
 */

const now = new Date('2026-12-08T00:00:00.000Z')

function template(
    version: string,
    overrides: Partial<DeploymentTemplate> = {}
): DeploymentTemplate {
    return {
        id: `11111111-1111-4111-8111-${version.replaceAll('.', '').padEnd(12, '0')}`,
        key: 'n8n',
        name: 'n8n',
        description: null,
        kind: 'app',
        scope: 'global',
        version,
        status: 'active',
        isSystem: true,
        metadata: {
            versionInfo: {
                releasedAt: '2026-11-01T00:00:00.000Z',
                changelog: `Release ${version}`,
                breaking: false,
                deprecated: false,
                installable: version !== '1.0.0',
            },
        },
        config: {
            image: 'n8nio/n8n:1.0',
            ...(version === '1.0.0'
                ? { env: { N8N_PORT: '5678' } }
                : {
                      port: 5678,
                      env: { N8N_DIAGNOSTICS_ENABLED: 'false' },
                  }),
            command: [],
            args: [],
            generatedSecrets: {},
            mounts: [],
        },
        createdBy: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

function run<A, E>(
    effect: Effect.Effect<A, E, TemplateStore | DatabasePort>,
    store: Record<string, ReturnType<typeof vi.fn>>
) {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                TemplateStore,
                store as unknown as TemplateStoreShape
            ),
            Effect.provideService(DatabasePort, { db: {} } as never)
        )
    )
}

describe('TemplateService.versionView', () => {
    it('returns every row of the key, newest first, with the selected config view', async () => {
        const selected = template('2.0.0')
        const store = {
            findById: vi.fn(() => Effect.succeed(selected)),
            findVersionsByKey: vi.fn(() =>
                Effect.succeed([
                    template('1.0.0'),
                    template('2.0.0'),
                    template('1.1.0'),
                ])
            ),
        }
        const service = new TemplateServiceImpl()

        const result = await run(
            service.versionView({ params: { id: selected.id } }),
            store
        )

        expect(store.findVersionsByKey).toHaveBeenCalledWith('n8n')
        expect(result.versions.map((descriptor) => descriptor.version)).toEqual(
            ['2.0.0', '1.1.0', '1.0.0']
        )
        expect(result.versions[0]?.installable).toBe(true)
        expect(result.versions[2]?.installable).toBe(false)
        expect(result.config.defaults).toEqual({
            N8N_DIAGNOSTICS_ENABLED: 'false',
        })
        expect(result.config.groups.map((group) => group.id)).toContain(
            'runtime'
        )
    })

    it('filters rows and manifests to the selected kind', async () => {
        const selected = template('2.0.0')
        const otherKind = template('2.0.0', {
            id: '22222222-2222-4222-8222-222222222222',
            kind: 'database',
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
        })
        const store = {
            findById: vi.fn(() => Effect.succeed(selected)),
            findVersionsByKey: vi.fn(() =>
                Effect.succeed([template('1.1.0'), otherKind, selected])
            ),
        }
        const service = new TemplateServiceImpl()

        const result = await run(
            service.versionView({ params: { id: selected.id } }),
            store
        )

        expect(result.versions.map((descriptor) => descriptor.version)).toEqual(
            ['2.0.0', '1.1.0']
        )
        expect(result.manifests.map((manifest) => manifest.id)).toEqual([
            'app-port-1.0.0-to-1.1.0',
            'app-data-mount-1.1.0-to-2.0.0',
        ])
        expect(
            result.manifests.every((manifest) => manifest.kind === 'app')
        ).toBe(true)
    })

    it('adds persisted manifests and dedupes them by id', async () => {
        const persisted = {
            id: 'registry-app-2.0.0-to-2.1.0',
            kind: 'app' as const,
            fromVersion: '2.0.0',
            toVersion: '2.1.0',
            title: 'Registry step',
            changelog: null,
            breaking: false,
            changes: [],
            migrations: [],
        }
        const duplicateOfBuiltin = {
            ...persisted,
            id: 'app-port-1.0.0-to-1.1.0',
            fromVersion: '1.0.0',
            toVersion: '1.1.0',
        }
        const selected = template('2.0.0', {
            metadata: { versionManifest: persisted },
        })
        const store = {
            findById: vi.fn(() => Effect.succeed(selected)),
            findVersionsByKey: vi.fn(() =>
                Effect.succeed([
                    template('1.0.0', {
                        metadata: { versionManifest: duplicateOfBuiltin },
                    }),
                    selected,
                ])
            ),
        }
        const service = new TemplateServiceImpl()

        const result = await run(
            service.versionView({ params: { id: selected.id } }),
            store
        )

        expect(result.manifests.map((manifest) => manifest.id)).toEqual([
            'app-port-1.0.0-to-1.1.0',
            'app-data-mount-1.1.0-to-2.0.0',
            'registry-app-2.0.0-to-2.1.0',
        ])
        // The built-in step wins the duplicate id.
        expect(result.manifests[0]?.title).toBe('Typed container port')
    })

    it('refuses an unknown id instead of returning an empty timeline', async () => {
        const store = {
            findById: vi.fn(() => Effect.succeed(null)),
            findVersionsByKey: vi.fn(() => Effect.succeed([])),
        }
        const service = new TemplateServiceImpl()

        await expect(
            run(
                service.versionView({
                    params: {
                        id: '33333333-3333-4333-8333-333333333333',
                    },
                }),
                store
            )
        ).rejects.toBeInstanceOf(ResourceNotFound)
        expect(store.findVersionsByKey).not.toHaveBeenCalled()
    })
})
