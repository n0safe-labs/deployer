import { describe, expect, it } from 'vitest'

import { deploymentTemplateSchema } from '@deployer/contracts-entities'

import {
    browseMarketplaceCards,
    templateCreatesOf,
    templateParametersOf,
    validateTemplateParameterValues,
    type TemplateMarketplaceCard,
    type TemplateParameter,
} from './marketplace'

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

function appTemplate(
    metadata: Record<string, unknown> | null = null
): ReturnType<typeof deploymentTemplateSchema.parse> {
    return deploymentTemplateSchema.parse({
        id: APP_ID,
        key: 'n8n',
        name: 'n8n',
        description: 'Workflow automation',
        kind: 'app',
        scope: 'global',
        version: '1.2.0',
        status: 'active',
        isSystem: true,
        metadata,
        config: {
            image: 'n8nio/n8n:1.2.0',
            port: 5678,
            command: ['n8n', 'start'],
            args: [],
            env: APP_ENV,
            generatedSecrets: { N8N_ENCRYPTION_KEY: 'hex32' },
            mounts: [{ volume: 'data', target: '/home/node/.n8n' }],
        },
        createdBy: null,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
    })
}

function databaseTemplate(): ReturnType<typeof deploymentTemplateSchema.parse> {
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
        metadata: null,
        config: {
            engine: 'postgres',
            image: 'postgres:16',
            port: 5432,
            volumePath: '/var/lib/postgresql/data',
            volumeSizeGb: 5,
            databaseName: 'app',
            username: 'app',
            healthcheckTest: ['CMD-SHELL', 'pg_isready'],
        },
        createdBy: null,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
    })
}

function parameter(
    overrides: Partial<TemplateParameter> = {}
): TemplateParameter {
    return {
        key: 'FIELD',
        label: 'Field',
        type: 'string',
        required: false,
        secret: false,
        generated: false,
        defaultValue: null,
        helpText: null,
        placeholder: null,
        options: [],
        pattern: null,
        minLength: null,
        maxLength: null,
        minimum: null,
        maximum: null,
        group: 'environment',
        ...overrides,
    }
}

function declaredParameter(
    overrides: Partial<TemplateParameter> = {}
): TemplateParameter {
    return parameter(overrides)
}

describe('templateParametersOf', () => {
    it('derives parameters from the config view (required empty env, defaults, generated)', () => {
        const parameters = templateParametersOf(appTemplate())
        const byKey = new Map(parameters.map((entry) => [entry.key, entry]))

        expect(byKey.get('API_KEY')).toMatchObject({
            type: 'secret',
            required: true,
            secret: true,
            generated: false,
            // A secret parameter never carries a default the form could prefill.
            defaultValue: null,
        })
        expect(byKey.get('APP_NAME')).toMatchObject({
            type: 'string',
            required: false,
            defaultValue: 'n8n',
        })
        expect(byKey.get('N8N_PORT')).toMatchObject({
            type: 'number',
            defaultValue: '5678',
        })
        expect(byKey.get('FEATURE_ENABLED')).toMatchObject({
            type: 'boolean',
            defaultValue: 'true',
        })
        expect(byKey.get('DATABASE_URL')).toMatchObject({
            type: 'string',
            defaultValue: 'postgres://localhost:5432/n8n',
        })
        expect(byKey.get('N8N_ENCRYPTION_KEY')).toMatchObject({
            type: 'secret',
            generated: true,
            secret: true,
            required: false,
            defaultValue: null,
        })
        // Fixed template settings are owned by the version, not parameters.
        expect(byKey.has('image')).toBe(false)
        expect(byKey.has('port')).toBe(false)
    })

    it('has no parameters for a database (all settings are fixed)', () => {
        expect(templateParametersOf(databaseTemplate())).toEqual([])
    })

    it('lets declared metadata.parameters win per key, strips secret defaults, appends new keys', () => {
        const template = appTemplate({
            parameters: [
                declaredParameter({
                    key: 'APP_NAME',
                    label: 'Application',
                    type: 'select',
                    required: true,
                    defaultValue: 'other',
                    helpText: 'Pick the mode',
                    options: [
                        { value: 'n8n', label: 'n8n' },
                        { value: 'other', label: 'Other' },
                    ],
                    group: 'custom',
                }),
                declaredParameter({
                    key: 'API_KEY',
                    label: 'API key',
                    type: 'secret',
                    required: true,
                    secret: true,
                    defaultValue: 'must-not-survive',
                }),
                declaredParameter({
                    key: 'EXTRA_MODE',
                    label: 'Extra mode',
                    type: 'string',
                    required: false,
                    defaultValue: 'fast',
                }),
                { key: 'BROKEN' },
                'not-a-parameter',
            ],
        })

        const parameters = templateParametersOf(template)
        const byKey = new Map(parameters.map((entry) => [entry.key, entry]))

        expect(byKey.get('APP_NAME')).toMatchObject({
            type: 'select',
            required: true,
            defaultValue: 'other',
            helpText: 'Pick the mode',
            group: 'custom',
            options: [
                { value: 'n8n', label: 'n8n' },
                { value: 'other', label: 'Other' },
            ],
        })
        expect(byKey.get('API_KEY')?.defaultValue).toBeNull()
        expect(byKey.has('BROKEN')).toBe(false)
        // Declared-only keys are appended after the derived ones.
        expect(parameters[parameters.length - 1]?.key).toBe('EXTRA_MODE')
        expect(byKey.get('EXTRA_MODE')).toMatchObject({
            defaultValue: 'fast',
        })
    })

    it('forces a declared generated parameter to be a secret with no default', () => {
        const template = appTemplate({
            parameters: [
                declaredParameter({
                    key: 'CUSTOM_SECRET',
                    type: 'string',
                    required: true,
                    secret: false,
                    generated: true,
                    defaultValue: 'must-not-survive',
                }),
            ],
        })
        const found = templateParametersOf(template).find(
            (entry) => entry.key === 'CUSTOM_SECRET'
        )
        expect(found).toMatchObject({
            secret: true,
            generated: true,
            required: false,
            defaultValue: null,
        })
    })
})

describe('validateTemplateParameterValues', () => {
    it('applies defaults, canonicalizes numbers, and never normalizes secrets', () => {
        const parameters = [
            parameter({ key: 'NAME', defaultValue: 'n8n' }),
            parameter({ key: 'COUNT', type: 'number', defaultValue: '042' }),
            parameter({
                key: 'TOKEN',
                type: 'secret',
                secret: true,
                defaultValue: 'must-not-be-used',
            }),
        ]
        const { fieldErrors, normalizedValues } =
            validateTemplateParameterValues(parameters, { TOKEN: 'shh' })
        expect(fieldErrors).toEqual([])
        expect(normalizedValues).toEqual({ NAME: 'n8n', COUNT: '42' })
        expect(normalizedValues).not.toHaveProperty('TOKEN')
    })

    it('reports required for a missing required value', () => {
        const { fieldErrors } = validateTemplateParameterValues(
            [parameter({ key: 'REQ', required: true })],
            {}
        )
        expect(fieldErrors).toEqual([
            expect.objectContaining({ field: 'REQ', code: 'required' }),
        ])
    })

    it('reports invalid_type for numbers and booleans', () => {
        expect(
            validateTemplateParameterValues(
                [parameter({ key: 'N', type: 'number' })],
                { N: 'abc' }
            ).fieldErrors
        ).toEqual([
            expect.objectContaining({ field: 'N', code: 'invalid_type' }),
        ])
        expect(
            validateTemplateParameterValues(
                [parameter({ key: 'B', type: 'boolean' })],
                { B: 'yes' }
            ).fieldErrors
        ).toEqual([
            expect.objectContaining({ field: 'B', code: 'invalid_type' }),
        ])
    })

    it('reports out_of_range outside minimum/maximum', () => {
        const { fieldErrors } = validateTemplateParameterValues(
            [parameter({ key: 'N', type: 'number', minimum: 1, maximum: 10 })],
            { N: '42' }
        )
        expect(fieldErrors).toEqual([
            expect.objectContaining({ field: 'N', code: 'out_of_range' }),
        ])
    })

    it('reports too_short and too_long for string lengths', () => {
        expect(
            validateTemplateParameterValues(
                [parameter({ key: 'S', minLength: 3 })],
                { S: 'ab' }
            ).fieldErrors
        ).toEqual([expect.objectContaining({ field: 'S', code: 'too_short' })])
        expect(
            validateTemplateParameterValues(
                [parameter({ key: 'S', maxLength: 3 })],
                { S: 'abcd' }
            ).fieldErrors
        ).toEqual([expect.objectContaining({ field: 'S', code: 'too_long' })])
    })

    it('reports pattern_mismatch for a failing pattern and for an uncompilable declaration', () => {
        expect(
            validateTemplateParameterValues(
                [parameter({ key: 'S', pattern: '^[a-z]+$' })],
                { S: 'ABC123' }
            ).fieldErrors
        ).toEqual([
            expect.objectContaining({ field: 'S', code: 'pattern_mismatch' }),
        ])
        expect(
            validateTemplateParameterValues(
                [parameter({ key: 'S', pattern: '(' })],
                { S: 'anything' }
            ).fieldErrors
        ).toEqual([
            expect.objectContaining({ field: 'S', code: 'pattern_mismatch' }),
        ])
    })

    it('reports invalid_option for a select value outside its options', () => {
        const { fieldErrors } = validateTemplateParameterValues(
            [
                parameter({
                    key: 'MODE',
                    type: 'select',
                    options: [{ value: 'a', label: 'A' }],
                }),
            ],
            { MODE: 'c' }
        )
        expect(fieldErrors).toEqual([
            expect.objectContaining({ field: 'MODE', code: 'invalid_option' }),
        ])
    })

    it('reports unknown_field for keys that are not parameters', () => {
        const { fieldErrors } = validateTemplateParameterValues(
            [parameter({ key: 'KNOWN' })],
            { NOPE: 'x' }
        )
        expect(fieldErrors).toEqual([
            expect.objectContaining({ field: 'NOPE', code: 'unknown_field' }),
        ])
    })

    it('refuses a supplied generated value (secret_not_allowed) and never normalizes it', () => {
        const { fieldErrors, normalizedValues } =
            validateTemplateParameterValues(
                [
                    parameter({
                        key: 'GEN',
                        type: 'secret',
                        secret: true,
                        generated: true,
                    }),
                ],
                { GEN: 'caller-supplied' }
            )
        expect(fieldErrors).toEqual([
            expect.objectContaining({
                field: 'GEN',
                code: 'secret_not_allowed',
            }),
        ])
        expect(normalizedValues).not.toHaveProperty('GEN')
        // An empty supplied value is no supply at all.
        expect(
            validateTemplateParameterValues(
                [
                    parameter({
                        key: 'GEN',
                        type: 'secret',
                        secret: true,
                        generated: true,
                    }),
                ],
                { GEN: '' }
            ).fieldErrors
        ).toEqual([])
    })

    it('validates a supplied secret but still omits it from normalizedValues', () => {
        const { fieldErrors, normalizedValues } =
            validateTemplateParameterValues(
                [
                    parameter({
                        key: 'TOKEN',
                        type: 'secret',
                        secret: true,
                        minLength: 8,
                    }),
                ],
                { TOKEN: 'short' }
            )
        expect(fieldErrors).toEqual([
            expect.objectContaining({ field: 'TOKEN', code: 'too_short' }),
        ])
        expect(normalizedValues).toEqual({})
    })
})

describe('templateCreatesOf', () => {
    it('describes the service, volumes, generated secrets and env defaults of an app', () => {
        const creates = templateCreatesOf(appTemplate())
        expect(creates.resources[0]).toEqual({
            type: 'service',
            name: 'n8n',
            detail: 'n8nio/n8n:1.2.0 · port 5678',
        })
        expect(creates.resources).toContainEqual({
            type: 'volume',
            name: 'data',
            detail: '/home/node/.n8n',
        })
        expect(creates.resources).toContainEqual({
            type: 'generated_secret',
            name: 'N8N_ENCRYPTION_KEY',
            detail: 'generated at install',
        })
        expect(creates.resources).toContainEqual({
            type: 'environment',
            name: 'APP_NAME',
            detail: 'template default',
        })
        // Empty env (the required API_KEY with no default) is not a default.
        expect(
            creates.resources.some(
                (resource) =>
                    resource.type === 'environment' &&
                    resource.name === 'API_KEY'
            )
        ).toBe(false)
    })

    it('describes the database and its volume', () => {
        expect(templateCreatesOf(databaseTemplate()).resources).toEqual([
            {
                type: 'database',
                name: 'postgres',
                detail: 'postgres · postgres:16 · port 5432 · 5 GB volume at /var/lib/postgresql/data',
            },
            {
                type: 'volume',
                name: 'postgres-data',
                detail: '/var/lib/postgresql/data',
            },
        ])
    })
})

// ── browseMarketplaceCards ───────────────────────────────────────────────────

function card(
    overrides: Partial<TemplateMarketplaceCard> & { key: string }
): TemplateMarketplaceCard {
    return {
        templateId: '00000000-0000-4000-8000-000000000001',
        name: overrides.key,
        description: null,
        about: null,
        category: 'app',
        categories: ['app'],
        tags: [],
        provider: { kind: 'platform', label: 'Platform', registryId: null },
        kind: 'app',
        latestVersion: '1.0.0',
        versions: [],
        creates: { resources: [] },
        installCount: 0,
        verified: {
            state: 'unverified',
            version: '1.0.0',
            checkedAt: null,
            evidence: null,
        },
        parameters: { total: 0, required: 0, hasSecrets: false },
        releasedAt: null,
        updatedAt: CREATED_AT,
        ...overrides,
    }
}

const n8nCard = card({
    key: 'n8n',
    name: 'n8n',
    description: 'Workflow automation',
    about: 'Long-form about n8n workflow automation',
    categories: ['app', 'automation'],
    tags: ['automation'],
    creates: {
        resources: [
            {
                type: 'service',
                name: 'n8n',
                detail: 'docker.n8nio/n8n:1.62.6 · port 5678',
            },
        ],
    },
    installCount: 10,
    verified: {
        state: 'verified',
        version: '1.0.0',
        checkedAt: '2026-01-02T00:00:00.000Z',
        evidence: { mode: 'install-shape' },
    },
    releasedAt: '2026-01-01T00:00:00.000Z',
})
const postgresCard = card({
    templateId: '00000000-0000-4000-8000-000000000002',
    key: 'postgres',
    name: 'PostgreSQL',
    description: 'Relational database',
    category: 'database',
    categories: ['database'],
    tags: ['database', 'postgres'],
    kind: 'database',
    creates: {
        resources: [
            {
                type: 'database',
                name: 'postgres',
                detail: 'postgres · postgres:16 · port 5432 · 5 GB volume at /var/lib/postgresql/data',
            },
        ],
    },
    installCount: 20,
    releasedAt: '2026-06-01T00:00:00.000Z',
})
const grafanaCard = card({
    templateId: '00000000-0000-4000-8000-000000000003',
    key: 'grafana',
    name: 'Grafana',
    description: 'Dashboards for every metric',
    categories: ['observability'],
    tags: ['observability'],
    provider: { kind: 'registry', label: 'Acme', registryId: 'acme' },
    creates: {
        resources: [
            {
                type: 'service',
                name: 'grafana',
                detail: 'grafana/grafana:11.2.0 · port 3000',
            },
        ],
    },
    installCount: 10,
    releasedAt: '2026-03-01T00:00:00.000Z',
})
const ALL_CARDS = [n8nCard, postgresCard, grafanaCard]

describe('browseMarketplaceCards', () => {
    it('searches name, description and creates details (image)', () => {
        expect(
            browseMarketplaceCards(ALL_CARDS, { q: 'workflow' }).items.map(
                (entry) => entry.key
            )
        ).toEqual(['n8n'])
        expect(
            browseMarketplaceCards(ALL_CARDS, {
                q: 'grafana/grafana',
            }).items.map((entry) => entry.key)
        ).toEqual(['grafana'])
        expect(
            browseMarketplaceCards(ALL_CARDS, { q: 'POSTGRESQL' }).items.map(
                (entry) => entry.key
            )
        ).toEqual(['postgres'])
    })

    it('filters by category, kind, provider, runtime and verifiedOnly', () => {
        expect(
            browseMarketplaceCards(ALL_CARDS, {
                category: 'automation',
            }).items.map((entry) => entry.key)
        ).toEqual(['n8n'])
        expect(
            browseMarketplaceCards(ALL_CARDS, { kind: 'database' }).items.map(
                (entry) => entry.key
            )
        ).toEqual(['postgres'])
        expect(
            browseMarketplaceCards(ALL_CARDS, {
                provider: 'registry',
            }).items.map((entry) => entry.key)
        ).toEqual(['grafana'])
        expect(
            browseMarketplaceCards(ALL_CARDS, {
                runtime: 'postgres',
            }).items.map((entry) => entry.key)
        ).toEqual(['postgres'])
        expect(
            browseMarketplaceCards(ALL_CARDS, { runtime: 'container' }).total
        ).toBe(2)
        expect(
            browseMarketplaceCards(ALL_CARDS, { verifiedOnly: true }).items.map(
                (entry) => entry.key
            )
        ).toEqual(['n8n'])
    })

    it('sorts popular (installCount, then name), newest and name', () => {
        expect(
            browseMarketplaceCards(ALL_CARDS, { sort: 'popular' }).items.map(
                (entry) => entry.key
            )
        ).toEqual(['postgres', 'grafana', 'n8n'])
        expect(
            browseMarketplaceCards(ALL_CARDS, { sort: 'newest' }).items.map(
                (entry) => entry.key
            )
        ).toEqual(['postgres', 'grafana', 'n8n'])
        expect(
            browseMarketplaceCards(ALL_CARDS, { sort: 'name' }).items.map(
                (entry) => entry.key
            )
        ).toEqual(['grafana', 'n8n', 'postgres'])
    })

    it('defaults to popular, page 1, pageSize 24', () => {
        const result = browseMarketplaceCards(ALL_CARDS, {})
        expect(result.page).toBe(1)
        expect(result.pageSize).toBe(24)
        expect(result.items[0]?.key).toBe('postgres')
    })

    it('paginates with total and totalPages', () => {
        const result = browseMarketplaceCards(ALL_CARDS, {
            sort: 'name',
            page: 2,
            pageSize: 2,
        })
        expect(result.items.map((entry) => entry.key)).toEqual(['postgres'])
        expect(result).toMatchObject({
            total: 3,
            page: 2,
            pageSize: 2,
            totalPages: 2,
        })
    })

    it('counts facets over the query only, each card once per value', () => {
        const filtered = browseMarketplaceCards(ALL_CARDS, {
            category: 'automation',
        })
        expect(filtered.items.map((entry) => entry.key)).toEqual(['n8n'])
        // Facets are not collapsed by the category filter.
        expect(filtered.facets.kinds).toEqual(
            expect.arrayContaining([
                { value: 'app', label: 'app', count: 2 },
                { value: 'database', label: 'database', count: 1 },
            ])
        )
        expect(filtered.facets.providers).toEqual(
            expect.arrayContaining([
                { value: 'platform', label: 'Platform', count: 2 },
                { value: 'registry', label: 'Acme', count: 1 },
            ])
        )
        expect(filtered.facets.categories).toEqual(
            expect.arrayContaining([
                { value: 'automation', label: 'automation', count: 1 },
                { value: 'database', label: 'database', count: 1 },
            ])
        )
        expect(filtered.facets.runtimes).toEqual(
            expect.arrayContaining([
                { value: 'container', label: 'container', count: 2 },
                { value: 'postgres', label: 'postgres', count: 1 },
            ])
        )

        const queried = browseMarketplaceCards(ALL_CARDS, { q: 'grafana' })
        expect(queried.facets.kinds).toEqual([
            { value: 'app', label: 'app', count: 1 },
        ])
    })

    it('returns a valid empty page for no matches', () => {
        const result = browseMarketplaceCards(ALL_CARDS, { q: 'no-such-thing' })
        expect(result.items).toEqual([])
        expect(result.total).toBe(0)
        expect(result.totalPages).toBe(0)
        expect(result.facets).toEqual({
            categories: [],
            providers: [],
            runtimes: [],
            kinds: [],
        })
    })

    it('parses the browse input schema (query coercions)', async () => {
        const { templateBrowseCatalogueInputSchema } =
            await import('./marketplace')
        expect(
            templateBrowseCatalogueInputSchema.parse({
                q: 'n8n',
                page: '2',
                pageSize: '10',
                verifiedOnly: 'true',
            })
        ).toMatchObject({ q: 'n8n', page: 2, pageSize: 10, verifiedOnly: true })
        expect(
            templateBrowseCatalogueInputSchema.safeParse({ pageSize: 61 })
                .success
        ).toBe(false)
    })
})
