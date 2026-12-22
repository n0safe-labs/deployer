import { describe, expect, it } from 'vitest'

import {
    TEMPLATE_CATALOGUE,
    TEMPLATE_CATALOGUE_BY_KEY,
} from '../template-catalogue/template-catalogue'

import {
    compareTemplateVersions,
    diffTemplateConfig,
    latestTemplateVersions,
    mergeConfig,
    previewVersionMigration,
    resolveTemplateChain,
    validateCompatibility,
    validateTemplate,
} from './template-rules'

const appEntry = TEMPLATE_CATALOGUE_BY_KEY.get('n8n')!.template
const databaseEntry = TEMPLATE_CATALOGUE_BY_KEY.get('postgres')!.template

describe('template catalogue', () => {
    it('ships at least 40 entries with unique keys', () => {
        expect(TEMPLATE_CATALOGUE.length).toBeGreaterThanOrEqual(40)
        const keys = TEMPLATE_CATALOGUE.map((entry) => entry.template.key)
        expect(new Set(keys).size).toBe(keys.length)
    })

    it('covers every managed database engine', () => {
        const engines = new Set(
            TEMPLATE_CATALOGUE.filter(
                (entry) => entry.template.kind === 'database'
            ).map(
                (entry) => (entry.template.config as { engine: string }).engine
            )
        )
        expect([...engines].sort()).toEqual([
            'mariadb',
            'mongodb',
            'mysql',
            'postgres',
            'redis',
        ])
    })

    it('gives every entry a logo and a port', () => {
        for (const entry of TEMPLATE_CATALOGUE) {
            expect(entry.metadata.logo, entry.template.key).toBeTruthy()
            expect(entry.metadata.port, entry.template.key).toBeGreaterThan(0)
        }
    })
})

describe('validateTemplate', () => {
    it('accepts the app and database catalogue', () => {
        expect(validateTemplate(appEntry).valid).toBe(true)
        expect(validateTemplate(databaseEntry).valid).toBe(true)
    })

    it('refuses a secret that collides with a literal env value', () => {
        const result = validateTemplate({
            ...appEntry,
            config: {
                image: 'example/app:1',
                env: { TOKEN: 'literal' },
                generatedSecrets: { TOKEN: 'hex32' },
                mounts: [],
                command: [],
                args: [],
            },
        })
        expect(result.valid).toBe(false)
        expect(result.issues.map((issue) => issue.code)).toContain(
            'template.secret.collision'
        )
    })

    it('refuses a relative mount target', () => {
        const result = validateTemplate({
            ...appEntry,
            config: {
                image: 'example/app:1',
                env: {},
                generatedSecrets: {},
                mounts: [{ volume: 'data', target: 'data', readOnly: false }],
                command: [],
                args: [],
            },
        })
        expect(result.valid).toBe(false)
        expect(result.issues.map((issue) => issue.code)).toContain(
            'template.mount.relative'
        )
    })
})

describe('mergeConfig', () => {
    it('merges objects and replaces arrays', () => {
        expect(
            mergeConfig(
                { env: { A: '1' }, mounts: [{ target: '/a' }] },
                { env: { B: '2' }, mounts: [{ target: '/b' }] }
            )
        ).toEqual({
            env: { A: '1', B: '2' },
            mounts: [{ target: '/b' }],
        })
    })
})

describe('resolveTemplateChain', () => {
    const base = {
        id: '11111111-1111-4111-8111-111111111111',
        key: 'k',
        name: 'n',
        description: null,
        kind: 'app' as const,
        scope: 'global' as const,
        version: '1.0.0',
        status: 'active' as const,
        isSystem: true,
        metadata: null,
        config: {
            image: 'a:1',
            env: { A: '1' },
            generatedSecrets: {},
            mounts: [],
            command: [],
            args: [],
        },
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
    }
    const override = {
        ...base,
        id: '22222222-2222-4222-8222-222222222222',
        key: 'k2',
        config: {
            image: 'b:2',
            env: { A: '2' },
            generatedSecrets: {},
            mounts: [],
            command: [],
            args: [],
        },
    }

    it('applies the later layer over the earlier one and explains the trace', () => {
        const result = resolveTemplateChain(
            {
                kind: 'app',
                chain: {
                    globalTemplateId: base.id,
                    projectTemplateId: override.id,
                },
                strict: true,
            },
            new Map([
                [base.id, base],
                [override.id, override],
            ])
        )
        expect(result.resolved).toBe(true)
        expect((result.resolvedConfig as { image: string }).image).toBe('b:2')
        expect(result.chainTrace.map((layer) => layer.source)).toEqual([
            'template',
            'none',
            'template',
            'none',
            'none',
        ])
    })

    it('reports a missing layer instead of resolving silently', () => {
        const result = resolveTemplateChain(
            {
                kind: 'app',
                chain: {
                    globalTemplateId: '33333333-3333-4333-8333-333333333333',
                },
                strict: true,
            },
            new Map()
        )
        expect(result.resolved).toBe(false)
        expect(result.issues[0]?.code).toBe('template.resolve.missing')
    })

    it('reports an empty chain instead of resolving to nothing', () => {
        const result = resolveTemplateChain(
            { kind: 'app', chain: {}, strict: true },
            new Map()
        )
        expect(result.resolved).toBe(false)
        expect(result.issues.map((issue) => issue.code)).toContain(
            'template.resolve.empty'
        )
    })
})

const legacyAppConfig = {
    image: 'example/app:1',
    command: [],
    args: [],
    env: { PORT: '3000', DATA_DIR: '/data' },
    generatedSecrets: {},
    mounts: [],
}

const modernAppConfig = {
    image: 'example/app:2',
    port: 3000,
    command: [],
    args: [],
    env: {},
    generatedSecrets: {},
    mounts: [{ volume: 'data', target: '/data', readOnly: false }],
}

const legacyDatabaseConfig = {
    engine: 'postgres' as const,
    image: 'postgres:16-alpine',
    port: 5432,
    volumePath: '/var/lib/postgresql/data',
    volumeSizeGb: 1,
    databaseName: 'app',
    username: 'app',
    healthcheckTest: [],
}

describe('version migrations', () => {
    it('orders semver releases and prereleases', () => {
        expect(compareTemplateVersions('1.0.0', '1.1.0')).toBeLessThan(0)
        expect(compareTemplateVersions('2.0.0', '1.9.9')).toBeGreaterThan(0)
        expect(compareTemplateVersions('1.0.0-alpha', '1.0.0')).toBeLessThan(0)
    })

    it('chains two real app steps and moves env port + data dir into typed fields', () => {
        const preview = previewVersionMigration({
            fromVersion: '1.0.0',
            toVersion: '2.0.0',
            direction: 'up',
            config: legacyAppConfig,
            kind: 'app',
        })
        expect(preview.canMigrate).toBe(true)
        expect(preview.transforms.map((transform) => transform.id)).toEqual([
            'app-port-env-1.0.0-to-1.1.0',
            'app-data-mount-1.1.0-to-2.0.0',
        ])
        expect(preview.migratedConfig).toMatchObject({
            port: 3000,
            mounts: [{ volume: 'data', target: '/data', readOnly: false }],
        })
        expect(
            (preview.migratedConfig as { env: Record<string, string> }).env
        ).toEqual({})
        expect(preview.changes.map((change) => change.path.join('.'))).toEqual(
            expect.arrayContaining([
                'env.PORT',
                'env.DATA_DIR',
                'port',
                'mounts',
            ])
        )
    })

    it('round-trips the app steps down to the legacy shape', () => {
        const preview = previewVersionMigration({
            fromVersion: '2.0.0',
            toVersion: '1.0.0',
            direction: 'down',
            config: modernAppConfig,
            kind: 'app',
        })
        expect(preview.canMigrate).toBe(true)
        expect(preview.migratedConfig).toEqual({
            image: 'example/app:2',
            command: [],
            args: [],
            env: { DATA_DIR: '/data', PORT: '3000' },
            generatedSecrets: {},
            mounts: [],
        })
    })

    it('round-trips the database healthcheck and volume steps', () => {
        const up = previewVersionMigration({
            fromVersion: '1.0.0',
            toVersion: '2.0.0',
            direction: 'up',
            config: legacyDatabaseConfig,
            kind: 'database',
        })
        expect(up.canMigrate).toBe(true)
        expect(up.migratedConfig).toMatchObject({
            volumeSizeGb: 5,
        })
        expect(
            (up.migratedConfig as { healthcheckTest: string[] }).healthcheckTest
        ).toEqual(['CMD-SHELL', 'pg_isready -U app -d app'])

        const down = previewVersionMigration({
            fromVersion: '2.0.0',
            toVersion: '1.0.0',
            direction: 'down',
            config: up.migratedConfig,
            kind: 'database',
        })
        expect(down.canMigrate).toBe(true)
        expect(down.migratedConfig).toEqual(legacyDatabaseConfig)
    })

    it('refuses a version gap instead of inventing a step', () => {
        const preview = previewVersionMigration({
            fromVersion: '1.0.0',
            toVersion: '9.9.9',
            direction: 'up',
            config: legacyAppConfig,
            kind: 'app',
        })
        expect(preview.canMigrate).toBe(false)
        expect(preview.issues[0]?.code).toBe('template.migration.gap')
        expect(preview.issues[0]?.message).toContain(
            'TEMPLATE_VERSION_TRANSFORMS'
        )
    })

    it('refuses an up migration that would downgrade', () => {
        const preview = previewVersionMigration({
            fromVersion: '2.0.0',
            toVersion: '1.0.0',
            direction: 'up',
            config: modernAppConfig,
            kind: 'app',
        })
        expect(preview.canMigrate).toBe(false)
        expect(preview.issues[0]?.code).toBe('template.migration.downgrade')
    })

    it('refuses a down migration that would upgrade', () => {
        const preview = previewVersionMigration({
            fromVersion: '1.0.0',
            toVersion: '2.0.0',
            direction: 'down',
            config: legacyAppConfig,
            kind: 'app',
        })
        expect(preview.canMigrate).toBe(false)
        expect(preview.issues[0]?.code).toBe('template.migration.direction')
    })

    it('refuses a kind that has no registered version history', () => {
        const preview = previewVersionMigration({
            fromVersion: '1.0.0',
            toVersion: '1.1.0',
            direction: 'up',
            config: { strategy: 'rolling' },
            kind: 'route',
        })
        expect(preview.canMigrate).toBe(false)
        expect(preview.issues[0]?.code).toBe('template.migration.kind')
    })

    it('refuses a lossy downgrade that would drop a second mount', () => {
        const preview = previewVersionMigration({
            fromVersion: '2.0.0',
            toVersion: '1.1.0',
            direction: 'down',
            config: {
                ...modernAppConfig,
                mounts: [
                    ...modernAppConfig.mounts,
                    { volume: 'cache', target: '/cache', readOnly: false },
                ],
            },
            kind: 'app',
        })
        expect(preview.canMigrate).toBe(false)
        expect(preview.issues.map((issue) => issue.code)).toContain(
            'template.migration.ambiguous'
        )
    })

    it('reports the latest version the registry reaches per kind', () => {
        expect(latestTemplateVersions()).toEqual(
            expect.arrayContaining([
                { kind: 'app', version: '2.0.0' },
                { kind: 'database', version: '2.0.0' },
            ])
        )
    })

    it('diffs exact config paths', () => {
        const changes = diffTemplateConfig(
            { env: { PORT: '3000' }, port: null },
            { env: {}, port: 3000 }
        )
        expect(changes).toEqual([
            { path: ['env', 'PORT'], change: 'removed', before: '3000' },
            { path: ['port'], change: 'changed', before: null, after: 3000 },
        ])
    })
})

describe('compatibility', () => {
    const requirements = {
        architectures: ['amd64'],
        engineVersions: ['>=24.0.0'],
        images: ['postgres:16-alpine'],
        operatingSystems: ['linux'],
    }

    it('reports unknown when the node facts were not reported', () => {
        const result = validateCompatibility(
            { templateId: '11111111-1111-4111-8111-111111111111' },
            requirements
        )
        expect(result.compatible).toBe(false)
        expect(result.status).toBe('unknown')
        expect(result.warnings).toHaveLength(4)
        expect(result.checks.every((check) => check.status === 'unknown')).toBe(
            true
        )
    })

    it('fails every declared requirement against a mismatched node', () => {
        const result = validateCompatibility(
            {
                templateId: '11111111-1111-4111-8111-111111111111',
                target: {
                    architecture: 'arm64',
                    engineVersion: '23.0.0',
                    os: 'windows',
                    availableImages: ['other:1'],
                },
            },
            requirements
        )
        expect(result.compatible).toBe(false)
        expect(result.status).toBe('incompatible')
        expect(result.reasons).toHaveLength(4)
    })

    it('passes only when every declared fact matches', () => {
        const result = validateCompatibility(
            {
                templateId: '11111111-1111-4111-8111-111111111111',
                target: {
                    architecture: 'x86_64',
                    engineVersion: '25.0.2',
                    os: 'linux',
                    availableImages: ['docker.io/library/postgres:16-alpine'],
                },
            },
            requirements
        )
        expect(result.compatible).toBe(true)
        expect(result.status).toBe('compatible')
        expect(result.reasons).toEqual([])
    })

    it('does not invent compatibility when nothing was supplied', () => {
        const result = validateCompatibility({})
        expect(result.compatible).toBe(false)
        expect(result.status).toBe('unknown')
        expect(result.warnings).toHaveLength(1)
    })

    it('still evaluates the provider/build/deploy pairing', () => {
        const result = validateCompatibility({
            provider: 'static',
            buildStrategy: 'dockerfile',
            deployStrategy: 'recreate',
            environment: 'production',
        })
        expect(result.status).toBe('incompatible')
        expect(result.reasons[0]).toContain('static provider')
    })
})
