import { describe, expect, it } from 'vitest'

import {
    TEMPLATE_CATALOGUE,
    TEMPLATE_CATALOGUE_BY_KEY,
} from './template-catalogue'
import {
    mergeConfig,
    previewVersionMigration,
    resolveTemplateChain,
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

describe('version migrations', () => {
    it('applies a registered transform to the stored config', () => {
        const preview = previewVersionMigration({
            fromVersion: '1.0.0',
            toVersion: '1.1.0',
            direction: 'up',
            config: appEntry.config,
        })
        expect(preview.canMigrate).toBe(true)
        expect(preview.selectedTransform?.id).toBe(
            'app-healthcheck-1.0.0-to-1.1.0'
        )
        expect(
            (preview.migratedConfig as { healthcheck?: unknown }).healthcheck
        ).toBeDefined()
        expect(preview.migratedConfig).not.toEqual(appEntry.config)
    })

    it('refuses a version gap with the missing transform named', () => {
        const preview = previewVersionMigration({
            fromVersion: '1.0.0',
            toVersion: '9.9.9',
            direction: 'up',
            config: appEntry.config,
        })
        expect(preview.canMigrate).toBe(false)
        expect(preview.issues[0]?.code).toBe('template.migration.missing')
        expect(preview.issues[0]?.message).toContain(
            'TEMPLATE_VERSION_TRANSFORMS'
        )
    })
})
