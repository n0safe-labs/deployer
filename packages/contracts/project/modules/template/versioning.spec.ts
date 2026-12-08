import { describe, expect, it } from 'vitest'
import z from 'zod/v4'

import {
    deploymentTemplateSchema,
    templateConfigSchema,
} from '@deployer/contracts-entities'

import {
    compareTemplateVersions,
    templateConfigViewOf,
    templateVersionDescriptorOf,
    type TemplateConfigField,
    type TemplateConfigGroup,
    type TemplateConfigView,
} from './versioning'

/**
 * Versioning is the contract the version picker and the install form read: an
 * ordering that puts a prerelease below its release, and a config view that
 * never invents a field the install cannot receive.
 */

const APP_ID = '00000000-0000-4000-8000-000000000001'
const DATABASE_ID = '00000000-0000-4000-8000-000000000002'
const CREATED_AT = new Date('2026-01-01T00:00:00.000Z')

const APP_ENV = {
    DATABASE_URL: 'postgres://localhost:5432/n8n',
    API_KEY: '',
    N8N_PORT: '5678',
    FEATURE_ENABLED: 'true',
    APP_NAME: 'n8n',
}

function appTemplate(options: {
    metadata?: Record<string, unknown> | null
    config?: z.input<typeof templateConfigSchema>
    version?: string
}): ReturnType<typeof deploymentTemplateSchema.parse> {
    return deploymentTemplateSchema.parse({
        id: APP_ID,
        key: 'n8n',
        name: 'n8n',
        description: null,
        kind: 'app',
        scope: 'global',
        version: options.version ?? '1.2.0',
        status: 'active',
        isSystem: true,
        metadata: options.metadata ?? null,
        config: options.config ?? {
            image: 'n8nio/n8n:1.2.0',
            port: 5678,
            command: ['n8n', 'start'],
            args: ['--foo'],
            env: APP_ENV,
            generatedSecrets: { N8N_ENCRYPTION_KEY: 'hex32' },
            mounts: [{ volume: 'data', target: '/home/node/.n8n' }],
        },
        createdBy: null,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
    })
}

function databaseTemplate(
    metadata: Record<string, unknown> | null = null
): ReturnType<typeof deploymentTemplateSchema.parse> {
    return deploymentTemplateSchema.parse({
        id: DATABASE_ID,
        key: 'postgres',
        name: 'PostgreSQL',
        description: null,
        kind: 'database',
        scope: 'global',
        version: '16.0.0',
        status: 'active',
        isSystem: true,
        metadata,
        config: {
            engine: 'postgres',
            image: 'postgres:16',
            port: 5432,
            volumePath: '/var/lib/postgresql/data',
            volumeSizeGb: 5,
            databaseName: 'app',
            username: 'app',
            healthcheckTest: ['CMD-SHELL', 'pg_isready'],
            initScript: 'CREATE TABLE events (id uuid);',
        },
        createdBy: null,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
    })
}

function groupOf(view: TemplateConfigView, id: string): TemplateConfigGroup {
    const group = view.groups.find((candidate) => candidate.id === id)
    if (group === undefined) throw new Error(`missing group ${id}`)
    return group
}

function fieldOf(group: TemplateConfigGroup, key: string): TemplateConfigField {
    const field = group.fields.find((candidate) => candidate.key === key)
    if (field === undefined) throw new Error(`missing field ${key}`)
    return field
}

describe('compareTemplateVersions', () => {
    it('orders numbers, not strings', () => {
        expect(compareTemplateVersions('1.10.0', '1.9.0')).toBeGreaterThan(0)
        expect(compareTemplateVersions('2.0.0', '1.99.99')).toBeGreaterThan(0)
        expect(compareTemplateVersions('1.0.0', '1.0.0')).toBe(0)
    })

    it('sorts a prerelease below its release', () => {
        expect(compareTemplateVersions('1.0.0-alpha', '1.0.0')).toBeLessThan(0)
        expect(compareTemplateVersions('1.0.0', '1.0.0-alpha')).toBeGreaterThan(
            0
        )
    })

    it('compares prerelease identifiers numerically', () => {
        expect(
            compareTemplateVersions('1.0.0-alpha.2', '1.0.0-alpha.10')
        ).toBeLessThan(0)
        expect(
            compareTemplateVersions('1.0.0-alpha', '1.0.0-alpha.1')
        ).toBeLessThan(0)
    })

    it('ignores build metadata', () => {
        expect(compareTemplateVersions('1.2.3+build.1', '1.2.3')).toBe(0)
    })

    it('falls back to locale compare for a non-semver value', () => {
        expect(Math.sign(compareTemplateVersions('nightly', 'stable'))).toBe(
            Math.sign('nightly'.localeCompare('stable'))
        )
    })
})

describe('templateVersionDescriptorOf', () => {
    it('describes a built-in row from the catalogue', () => {
        const template = appTemplate({})
        const descriptor = templateVersionDescriptorOf(template)

        expect(descriptor).toMatchObject({
            templateId: APP_ID,
            version: '1.2.0',
            status: 'active',
            releasedAt: null,
            changelog: null,
            breaking: false,
            deprecated: false,
            installable: true,
            source: 'builtin',
            registry: null,
            requirements: null,
        })
        expect(descriptor.config).toEqual(template.config)
    })

    it('reads version info and registry provenance from metadata', () => {
        const template = appTemplate({
            metadata: {
                versionInfo: {
                    releasedAt: '2026-02-01T00:00:00.000Z',
                    changelog: 'Adds mount support.',
                    breaking: true,
                    deprecated: false,
                },
                registry: {
                    id: 'acme',
                    name: 'Acme templates',
                    url: 'https://templates.acme.dev',
                    trust: 'untrusted',
                },
            },
        })

        const descriptor = templateVersionDescriptorOf(template)
        expect(descriptor.source).toBe('registry')
        expect(descriptor.registry).toEqual({
            id: 'acme',
            name: 'Acme templates',
            url: 'https://templates.acme.dev',
            trust: 'untrusted',
        })
        expect(descriptor.releasedAt).toBe('2026-02-01T00:00:00.000Z')
        expect(descriptor.changelog).toBe('Adds mount support.')
        expect(descriptor.breaking).toBe(true)
        expect(descriptor.deprecated).toBe(false)
    })

    it('honours an explicit installable override', () => {
        const template = appTemplate({
            metadata: { versionInfo: { installable: false } },
        })
        expect(templateVersionDescriptorOf(template).installable).toBe(false)
    })

    it('is not installable when the config fails its kind schema', () => {
        const template = appTemplate({
            config: { hostPattern: '{{host}}', namingStrategy: 'branch' },
        })
        const descriptor = templateVersionDescriptorOf(template)
        expect(descriptor.installable).toBe(false)
        expect(descriptor.requirements).toBeNull()
    })

    it('publishes the requirements the kind schema declares', () => {
        const template = appTemplate({
            config: {
                image: 'n8nio/n8n:1.2.0',
                requires: { architectures: ['amd64'] },
            },
        })
        expect(templateVersionDescriptorOf(template).requirements).toEqual({
            architectures: ['amd64'],
            engineVersions: [],
            images: [],
            operatingSystems: [],
        })
    })
})

describe('templateConfigViewOf', () => {
    it('groups env fields with runtime settings and generated secrets', () => {
        const template = appTemplate({
            metadata: {
                configGroups: [
                    {
                        id: 'database',
                        label: 'Database',
                        fields: ['DATABASE_URL'],
                    },
                    {
                        id: 'tuning',
                        label: 'Tuning',
                        description: 'Optional limits.',
                        fields: ['N8N_PORT', 'FEATURE_ENABLED'],
                    },
                ],
                envLabels: { APP_NAME: 'Application name' },
                envDescriptions: { API_KEY: 'Token the app calls out with.' },
            },
        })

        const view = templateConfigViewOf(template)
        expect(view.groups.map((group) => group.id)).toEqual([
            'runtime',
            'database',
            'tuning',
            'environment',
            'secrets',
        ])

        const runtime = groupOf(view, 'runtime')
        expect(runtime.label).toBe('Template settings')
        expect(runtime.fields.map((field) => field.key)).toEqual([
            'image',
            'port',
            'command',
            'args',
            'mounts',
        ])
        expect(fieldOf(runtime, 'image')).toMatchObject({
            kind: 'text',
            editable: false,
            required: false,
            defaultValue: 'n8nio/n8n:1.2.0',
        })
        expect(fieldOf(runtime, 'port')).toMatchObject({
            kind: 'number',
            defaultValue: '5678',
        })
        expect(fieldOf(runtime, 'command').defaultValue).toBe('n8n start')
        expect(fieldOf(runtime, 'args').defaultValue).toBe('--foo')
        expect(fieldOf(runtime, 'mounts').defaultValue).toBe('/home/node/.n8n')

        expect(groupOf(view, 'database').label).toBe('Database')
        expect(groupOf(view, 'tuning').description).toBe('Optional limits.')

        const databaseOverride = groupOf(view, 'database')
        expect(fieldOf(databaseOverride, 'DATABASE_URL')).toMatchObject({
            label: 'Database URL',
            group: 'database',
            kind: 'url',
            required: false,
            secret: false,
            editable: true,
            defaultValue: 'postgres://localhost:5432/n8n',
        })

        const tuning = groupOf(view, 'tuning')
        expect(fieldOf(tuning, 'N8N_PORT')).toMatchObject({
            kind: 'number',
            group: 'tuning',
        })
        expect(fieldOf(tuning, 'FEATURE_ENABLED').kind).toBe('boolean')

        const environment = groupOf(view, 'environment')
        expect(environment.label).toBe('Environment variables')
        expect(environment.fields.map((field) => field.key)).toEqual([
            'API_KEY',
            'APP_NAME',
        ])
        expect(fieldOf(environment, 'APP_NAME')).toMatchObject({
            label: 'Application name',
            kind: 'text',
        })
        expect(fieldOf(environment, 'API_KEY')).toMatchObject({
            label: 'API key',
            kind: 'secret',
            secret: true,
            required: true,
            description: 'Token the app calls out with.',
        })

        const secrets = groupOf(view, 'secrets')
        expect(secrets.label).toBe('Generated secrets')
        expect(fieldOf(secrets, 'N8N_ENCRYPTION_KEY')).toMatchObject({
            label: 'N8n encryption key',
            kind: 'secret',
            required: true,
            generated: true,
            secret: true,
            editable: false,
            defaultValue: null,
        })

        expect(view.defaults).toEqual(APP_ENV)
        expect(view.required).toEqual(['API_KEY', 'N8N_ENCRYPTION_KEY'])
        expect(view.generated).toEqual(['N8N_ENCRYPTION_KEY'])
        expect(view.editable).toEqual([
            'DATABASE_URL',
            'N8N_PORT',
            'FEATURE_ENABLED',
            'API_KEY',
            'APP_NAME',
        ])
    })

    it('applies label overrides to generated secrets too', () => {
        const view = templateConfigViewOf(
            appTemplate({
                metadata: {
                    envLabels: { N8N_ENCRYPTION_KEY: 'Encryption key' },
                },
            })
        )
        expect(
            fieldOf(groupOf(view, 'secrets'), 'N8N_ENCRYPTION_KEY').label
        ).toBe('Encryption key')
    })

    it('shows a database as read-only database settings', () => {
        const view = templateConfigViewOf(databaseTemplate())
        expect(view.groups.map((group) => group.id)).toEqual(['database'])

        const database = groupOf(view, 'database')
        expect(database.label).toBe('Database settings')
        expect(database.fields.map((field) => field.key)).toEqual([
            'engine',
            'image',
            'port',
            'volumePath',
            'volumeSizeGb',
            'databaseName',
            'username',
            'healthcheckTest',
            'initScript',
        ])
        expect(fieldOf(database, 'engine').defaultValue).toBe('postgres')
        expect(fieldOf(database, 'volumeSizeGb')).toMatchObject({
            kind: 'number',
            defaultValue: '5',
        })
        expect(fieldOf(database, 'healthcheckTest').defaultValue).toBe(
            'CMD-SHELL pg_isready'
        )
        expect(fieldOf(database, 'initScript').defaultValue).toBe('declared')
        for (const field of database.fields) {
            expect(field.editable).toBe(false)
            expect(field.generated).toBe(false)
            expect(field.secret).toBe(false)
            expect(field.required).toBe(false)
        }

        expect(view.defaults).toEqual({})
        expect(view.required).toEqual([])
        expect(view.generated).toEqual([])
        expect(view.editable).toEqual([])
    })

    it('invents no fields for a kind without an install config', () => {
        const template = deploymentTemplateSchema.parse({
            id: '00000000-0000-4000-8000-000000000003',
            key: 'branch-route',
            name: 'Branch route',
            description: null,
            kind: 'route',
            scope: 'global',
            version: '1.0.0',
            status: 'active',
            isSystem: false,
            metadata: null,
            config: {
                hostPattern: '{{branch}}.example.com',
                namingStrategy: 'branch',
            },
            createdBy: null,
            createdAt: CREATED_AT,
            updatedAt: CREATED_AT,
        })

        expect(templateConfigViewOf(template)).toEqual({
            groups: [],
            defaults: {},
            required: [],
            generated: [],
            editable: [],
        })
    })
})
