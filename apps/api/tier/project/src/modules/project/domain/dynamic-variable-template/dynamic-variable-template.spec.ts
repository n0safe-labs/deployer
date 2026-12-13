import { describe, expect, it } from 'vitest'

import {
    resolveVariableTemplate,
    resolveVariableTemplates,
    templateProblems,
    templateTokens,
} from './dynamic-variable-template'

import type {
    TemplateScope,
    TemplateScopeValue,
} from './dynamic-variable-template'

function value(
    input: string,
    overrides: Partial<TemplateScopeValue> = {}
): TemplateScopeValue {
    return { value: input, isSecret: false, ...overrides }
}

function mapOf(
    entries: Record<string, TemplateScopeValue>
): Map<string, TemplateScopeValue> {
    return new Map(Object.entries(entries))
}

function servicesOf(
    entries: Record<string, Record<string, TemplateScopeValue>>
): Map<string, ReadonlyMap<string, TemplateScopeValue>> {
    return new Map(
        Object.entries(entries).map(([name, fields]) => [name, mapOf(fields)])
    )
}

function scope(overrides: Partial<TemplateScope> = {}): TemplateScope {
    return {
        self: new Map(),
        project: new Map(),
        services: new Map(),
        ...overrides,
    }
}

function resolve(
    key: string,
    template: string,
    overrides: Partial<TemplateScope> = {}
) {
    return resolveVariableTemplate({ key, template, scope: scope(overrides) })
}

describe('templateTokens', () => {
    it('classifies every owned form, both brace spellings', () => {
        const tokens = templateTokens(
            '${KEY} ${{ KEY }} ${env.KEY} ${secrets.KEY} ${project.KEY} ${dep.api.url}'
        )

        expect(tokens.map((token) => token.scope)).toEqual([
            'self',
            'self',
            'self',
            'self',
            'project',
            'service',
        ])
        expect(tokens.map((token) => token.key)).toEqual([
            'KEY',
            'KEY',
            'KEY',
            'KEY',
            'KEY',
            'url',
        ])
        expect(tokens.map((token) => token.explicitSecret)).toEqual([
            false,
            false,
            false,
            true,
            false,
            false,
        ])
        expect(tokens[5]).toMatchObject({ service: 'api' })
        expect(tokens[0]).not.toHaveProperty('service')
    })

    it('lexically reports a two-segment dependency as a service candidate', () => {
        const [token] = templateTokens('${api.PORT}')

        expect(token).toMatchObject({
            scope: 'service',
            service: 'api',
            key: 'PORT',
            raw: '${api.PORT}',
        })
    })

    it('marks deploy-time builtins and unknown families as foreign', () => {
        const tokens = templateTokens(
            '${deployer.PUBLIC_URL} ${SELF.URL} ${services.api.INTERNAL_URL} ${a.b.c.d} ${DEP.API.URL}'
        )

        expect(tokens.map((token) => token.scope)).toEqual([
            'foreign',
            'foreign',
            'foreign',
            'foreign',
            'foreign',
        ])
        expect(tokens[0]?.key).toBe('deployer.PUBLIC_URL')
        expect(tokens[2]?.key).toBe('services.api.INTERNAL_URL')
    })

    it('offsets index the whole matched token, whichever spelling', () => {
        const template = 'a ${X} b ${{Y}} c'
        const tokens = templateTokens(template)

        expect(tokens.map((token) => [token.start, token.end])).toEqual([
            [2, 6],
            [9, 15],
        ])
        for (const token of tokens) {
            expect(template.slice(token.start, token.end)).toBe(token.raw)
        }
    })

    it('skips empty and unclosed braces instead of throwing', () => {
        expect(templateTokens('${} ${X')).toEqual([])
    })
})

describe('templateProblems', () => {
    it('accepts an owned + foreign template', () => {
        expect(
            templateProblems(
                '${project.DB_HOST}:${deployer.INTERNAL_PORT}${api.PORT}'
            )
        ).toEqual([])
    })

    it('reports an unclosed token, including after a valid one', () => {
        expect(templateProblems('${USER')).toHaveLength(1)
        expect(templateProblems('${USER')[0]).toContain('Unclosed')
        expect(templateProblems('${{USER')[0]).toContain('Unclosed')

        const afterValid = templateProblems('${A} then ${B')
        expect(afterValid).toHaveLength(1)
        expect(afterValid[0]).toContain('Unclosed')
    })

    it('reports empty tokens in either spelling', () => {
        for (const template of ['${}', '${ }', '${{}}', '${{ }}']) {
            const problems = templateProblems(template)
            expect(problems).toHaveLength(1)
            expect(problems[0]).toContain('Empty')
        }
    })

    it('treats an unrecognised path as foreign, not as a syntax problem', () => {
        expect(templateProblems('${a.b.c.d}')).toEqual([])
        expect(templateProblems('${env.KEY.EXTRA}')).toEqual([])
        expect(templateProblems('${deployer.PUBLIC_URL}')).toEqual([])
        expect(templateProblems('${my-key}')).toEqual([])
    })
})

describe('resolveVariableTemplate', () => {
    it('resolves a template with no tokens to itself', () => {
        expect(
            resolve('DATABASE_URL', 'postgres://localhost:5432/app')
        ).toEqual({
            status: 'resolved',
            value: 'postgres://localhost:5432/app',
            secret: false,
            references: [],
        })
    })

    it('substitutes a bare key from the same scope', () => {
        expect(
            resolve('DATABASE_URL', '${PG_URL}', {
                self: mapOf({
                    PG_URL: value('postgres://db', { id: 'row-pg' }),
                }),
                environmentId: 'env-1',
            })
        ).toEqual({
            status: 'resolved',
            value: 'postgres://db',
            secret: false,
            references: [
                {
                    type: 'environment',
                    id: 'row-pg',
                    property: 'PG_URL',
                    path: 'PG_URL',
                },
            ],
        })
    })

    it('falls back to the environment id when the row has no id', () => {
        expect(
            resolve('DATABASE_URL', '${PG_URL}', {
                self: mapOf({ PG_URL: value('postgres://db') }),
                environmentId: 'env-1',
            })
        ).toMatchObject({
            status: 'resolved',
            references: [
                { type: 'environment', id: 'env-1', property: 'PG_URL' },
            ],
        })
    })

    it('resolves `${env.KEY}` identically, keeping the explicit path', () => {
        const input = {
            self: mapOf({ PG_URL: value('postgres://db', { id: 'row-pg' }) }),
        }

        const bare = resolve('DATABASE_URL', '${PG_URL}', input)
        const explicit = resolve('DATABASE_URL', '${env.PG_URL}', input)

        expect(explicit).toMatchObject({
            status: 'resolved',
            value: 'postgres://db',
        })
        expect(bare).toMatchObject({ value: 'postgres://db' })
        expect(explicit).toMatchObject({
            references: [
                {
                    type: 'environment',
                    id: 'row-pg',
                    property: 'PG_URL',
                    path: 'env.PG_URL',
                },
            ],
        })
    })

    it('accepts the double-brace spelling too', () => {
        expect(
            resolve('DATABASE_URL', 'postgres://${{ PG_URL }}', {
                self: mapOf({ PG_URL: value('db') }),
            })
        ).toMatchObject({
            status: 'resolved',
            value: 'postgres://db',
            references: [{ property: 'PG_URL', path: 'PG_URL' }],
        })
    })

    it('interpolates several tokens between literal text', () => {
        expect(
            resolve('DATABASE_URL', 'postgres://${USER}:${PASS}@db:5432/app', {
                self: mapOf({
                    USER: value('app'),
                    PASS: value('hunter2'),
                }),
            })
        ).toMatchObject({
            status: 'resolved',
            value: 'postgres://app:hunter2@db:5432/app',
            secret: false,
            references: [{ property: 'USER' }, { property: 'PASS' }],
        })
    })

    it('resolves a project default and references the project', () => {
        expect(
            resolve('DATABASE_URL', 'postgres://${project.DB_HOST}:5432/app', {
                project: mapOf({ DB_HOST: value('db.internal') }),
                projectId: 'proj-1',
            })
        ).toEqual({
            status: 'resolved',
            value: 'postgres://db.internal:5432/app',
            secret: false,
            references: [
                {
                    type: 'project',
                    id: 'proj-1',
                    property: 'DB_HOST',
                    path: 'project.DB_HOST',
                },
            ],
        })
    })

    it('resolves a declared dependency in both spellings', () => {
        const input = {
            services: servicesOf({
                api: {
                    PORT: value('3000'),
                    url: value('https://api.example.com'),
                },
            }),
            serviceIds: new Map([['api', 'svc-api']]),
        }

        expect(resolve('API_PORT', '${api.PORT}', input)).toEqual({
            status: 'resolved',
            value: '3000',
            secret: false,
            references: [
                {
                    type: 'service',
                    id: 'svc-api',
                    property: 'PORT',
                    path: 'api.PORT',
                },
            ],
        })
        expect(resolve('API_URL', '${dep.api.url}', input)).toMatchObject({
            status: 'resolved',
            value: 'https://api.example.com',
            references: [
                {
                    type: 'service',
                    id: 'svc-api',
                    property: 'url',
                    path: 'dep.api.url',
                },
            ],
        })
    })

    it('resolves the url and internalUrl fields the scope provides', () => {
        const input = {
            services: servicesOf({
                api: {
                    url: value('https://api.example.com'),
                    internalUrl: value('http://api:3000'),
                },
            }),
        }

        expect(
            resolve('API_ORIGIN', '${api.internalUrl}|${dep.api.url}', input)
        ).toEqual({
            status: 'resolved',
            value: 'http://api:3000|https://api.example.com',
            secret: false,
            references: [
                {
                    type: 'service',
                    id: 'api',
                    property: 'internalUrl',
                    path: 'api.internalUrl',
                },
                {
                    type: 'service',
                    id: 'api',
                    property: 'url',
                    path: 'dep.api.url',
                },
            ],
        })
    })

    it('fails a missing self key, naming the variable and the token', () => {
        expect(resolve('DATABASE_URL', '${PGUSER}')).toEqual({
            status: 'failed',
            error: "'DATABASE_URL' references '${PGUSER}', which is not set in this environment.",
            references: [],
        })
    })

    it('fails a missing project default', () => {
        expect(resolve('DATABASE_URL', '${project.DB_HOST}')).toEqual({
            status: 'failed',
            error: "'DATABASE_URL' references '${project.DB_HOST}', which is not set in the project defaults.",
            references: [],
        })
    })

    it('fails an explicit dependency that is not declared', () => {
        expect(resolve('DATABASE_URL', '${dep.db.url}')).toEqual({
            status: 'failed',
            error: "'DATABASE_URL' references '${dep.db.url}', but 'db' is not a dependency of this service.",
            references: [],
        })
    })

    it('fails a declared dependency that does not expose the field', () => {
        const input = {
            services: servicesOf({ db: { HOST: value('db.internal') } }),
        }

        expect(resolve('DATABASE_URL', '${db.url}', input)).toEqual({
            status: 'failed',
            error: "'DATABASE_URL' references '${db.url}', but 'db' does not expose 'url'.",
            references: [],
        })
        expect(resolve('DATABASE_URL', '${dep.db.url}', input)).toMatchObject({
            status: 'failed',
            error: "'DATABASE_URL' references '${dep.db.url}', but 'db' does not expose 'url'.",
        })
    })

    it('marks `${secrets.KEY}` secret and returns the plaintext to the caller', () => {
        expect(
            resolve('DATABASE_URL', '${secrets.PASSWORD}', {
                self: mapOf({
                    PASSWORD: value('hunter2', { id: 'row-pw' }),
                }),
            })
        ).toEqual({
            status: 'resolved',
            value: 'hunter2',
            secret: true,
            references: [
                {
                    type: 'environment',
                    id: 'row-pw',
                    property: 'PASSWORD',
                    path: 'secrets.PASSWORD',
                },
            ],
        })
    })

    it('marks the result secret when any referenced value is secret', () => {
        expect(
            resolve('DATABASE_URL', '${PG_USER}:${PG_PASS}', {
                self: mapOf({
                    PG_USER: value('app'),
                    PG_PASS: value('hunter2', { isSecret: true }),
                }),
            })
        ).toMatchObject({
            status: 'resolved',
            value: 'app:hunter2',
            secret: true,
        })
    })

    it('keeps a deploy-time builtin byte-for-byte and out of the references', () => {
        expect(
            resolve(
                'PUBLIC_URL',
                'https://${deployer.PUBLIC_HOST}/app?x=${services.api.INTERNAL_URL}'
            )
        ).toEqual({
            status: 'resolved',
            value: 'https://${deployer.PUBLIC_HOST}/app?x=${services.api.INTERNAL_URL}',
            secret: false,
            references: [],
        })
    })

    it('resolves a template made only of foreign tokens to itself', () => {
        expect(resolve('PUBLIC_URL', '${SELF.PUBLIC_URL}')).toEqual({
            status: 'resolved',
            value: '${SELF.PUBLIC_URL}',
            secret: false,
            references: [],
        })
    })

    it('mixes owned and foreign tokens in one template', () => {
        expect(
            resolve(
                'ASSET_BASE',
                '${project.HOST}:${deployer.INTERNAL_PORT}${project.PATH}',
                {
                    project: mapOf({
                        HOST: value('cdn'),
                        PATH: value('/assets'),
                    }),
                    projectId: 'proj-1',
                }
            )
        ).toEqual({
            status: 'resolved',
            value: 'cdn:${deployer.INTERNAL_PORT}/assets',
            secret: false,
            references: [
                {
                    type: 'project',
                    id: 'proj-1',
                    property: 'HOST',
                    path: 'project.HOST',
                },
                {
                    type: 'project',
                    id: 'proj-1',
                    property: 'PATH',
                    path: 'project.PATH',
                },
            ],
        })
    })

    it('leaves an undeclared two-segment dependency foreign', () => {
        expect(resolve('API_URL', '${api.url}')).toEqual({
            status: 'resolved',
            value: '${api.url}',
            secret: false,
            references: [],
        })
    })

    it('keeps reserved prefixes owned even when a service shares the name', () => {
        expect(
            resolve('PORT', '${env.PORT}', {
                self: mapOf({ PORT: value('3000') }),
                services: servicesOf({ env: { PORT: value('9999') } }),
            })
        ).toEqual({
            status: 'resolved',
            value: '3000',
            secret: false,
            references: [
                {
                    type: 'environment',
                    id: 'environment',
                    property: 'PORT',
                    path: 'env.PORT',
                },
            ],
        })
    })

    it('fails a syntactically invalid template with its key named', () => {
        const result = resolve('DATABASE_URL', 'postgres://${PGUSER')

        expect(result).toMatchObject({
            status: 'failed',
            error: expect.stringContaining(
                "'DATABASE_URL' has an invalid template"
            ),
        })
        expect(result).toMatchObject({
            error: expect.stringContaining('Unclosed'),
        })
    })

    it('deduplicates references in first-appearance order across all scopes', () => {
        const result = resolve(
            'COMBINED',
            '${KEY} ${env.KEY} ${project.PROJECT_KEY} ${api.url} ${dep.api.url}',
            {
                self: mapOf({ KEY: value('k', { id: 'row-key' }) }),
                project: mapOf({ PROJECT_KEY: value('p') }),
                services: servicesOf({
                    api: { url: value('http://api:3000') },
                }),
                projectId: 'proj-1',
                serviceIds: new Map([['api', 'svc-api']]),
            }
        )

        expect(result.status).toBe('resolved')
        expect(result.references).toEqual([
            {
                type: 'environment',
                id: 'row-key',
                property: 'KEY',
                path: 'KEY',
            },
            {
                type: 'project',
                id: 'proj-1',
                property: 'PROJECT_KEY',
                path: 'project.PROJECT_KEY',
            },
            {
                type: 'service',
                id: 'svc-api',
                property: 'url',
                path: 'api.url',
            },
        ])
    })
})

describe('resolveVariableTemplates', () => {
    it('resolves nested dynamic rows transitively, including secret taint', () => {
        const results = resolveVariableTemplates(
            [
                { key: 'A', template: 'a=${B}' },
                { key: 'B', template: 'b=${C}' },
                { key: 'C', template: 'c=${secrets.PASSWORD}' },
            ],
            scope({
                self: mapOf({
                    PASSWORD: value('hunter2', { id: 'row-pw' }),
                }),
                environmentId: 'env-1',
            })
        )

        expect(results.get('C')).toEqual({
            status: 'resolved',
            value: 'c=hunter2',
            secret: true,
            references: [
                {
                    type: 'environment',
                    id: 'row-pw',
                    property: 'PASSWORD',
                    path: 'secrets.PASSWORD',
                },
            ],
        })
        expect(results.get('B')).toMatchObject({
            status: 'resolved',
            value: 'b=c=hunter2',
            secret: true,
            references: [
                {
                    type: 'environment',
                    id: 'env-1',
                    property: 'C',
                    path: 'C',
                },
            ],
        })
        expect(results.get('A')).toMatchObject({
            status: 'resolved',
            value: 'a=b=c=hunter2',
            secret: true,
        })
    })

    it('prefers a dynamic row over a stale value with the same key', () => {
        const results = resolveVariableTemplates(
            [
                { key: 'A', template: 'fresh' },
                { key: 'B', template: '${A}' },
            ],
            scope({ self: mapOf({ A: value('stale', { id: 'row-a' }) }) })
        )

        expect(results.get('B')).toMatchObject({
            status: 'resolved',
            value: 'fresh',
        })
    })

    it('fails every row on a cycle with the cycle path', () => {
        const results = resolveVariableTemplates(
            [
                { key: 'A', template: '${B}' },
                { key: 'B', template: '${A}' },
            ],
            scope()
        )

        expect(results.get('A')).toEqual({
            status: 'failed',
            error: 'Environment variable cycle: A → B → A',
            references: [],
        })
        expect(results.get('B')).toEqual({
            status: 'failed',
            error: 'Environment variable cycle: A → B → A',
            references: [],
        })
    })

    it('names the failed dependency when a row cannot be resolved', () => {
        const results = resolveVariableTemplates(
            [
                { key: 'A', template: '${MISSING}' },
                { key: 'B', template: '${A}' },
                { key: 'C', template: 'ok' },
            ],
            scope()
        )

        expect(results.get('A')).toEqual({
            status: 'failed',
            error: "'A' references '${MISSING}', which is not set in this environment.",
            references: [],
        })
        expect(results.get('B')).toEqual({
            status: 'failed',
            error: "'B' references '${A}', which cannot be resolved: 'A' references '${MISSING}', which is not set in this environment.",
            references: [],
        })
        expect(results.get('C')).toMatchObject({
            status: 'resolved',
            value: 'ok',
        })
    })

    it('reports a failed row even when another row references it first', () => {
        const results = resolveVariableTemplates(
            [
                { key: 'B', template: '${A}' },
                { key: 'A', template: '${}' },
            ],
            scope()
        )

        expect(results.get('A')).toMatchObject({
            status: 'failed',
            error: expect.stringContaining("'A' has an invalid template"),
        })
        expect(results.get('B')).toMatchObject({
            status: 'failed',
            error: expect.stringContaining(
                "'B' references '${A}', which cannot be resolved"
            ),
        })
    })

    it('falls back to scope.self for keys that are not dynamic rows', () => {
        const results = resolveVariableTemplates(
            [{ key: 'A', template: '${BASE}/a' }],
            scope({ self: mapOf({ BASE: value('https://example.com') }) })
        )

        expect(results.get('A')).toMatchObject({
            status: 'resolved',
            value: 'https://example.com/a',
        })
    })
})
