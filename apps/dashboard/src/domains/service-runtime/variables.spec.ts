import { describe, expect, it } from 'vitest'

import {
    describeReference,
    draftProblems,
    parseEnv,
    resolutionLabel,
    templateProblems,
    variableValueKind,
    type ServiceVariable,
    type VariableDraft,
    type VariableReference,
} from './variables'

const UNCLOSED =
    'a reference starts with ${ and ends with }, and one is unclosed'
const EMPTY = 'a reference cannot be empty'
const NEEDS_TEMPLATE =
    'a dynamic variable needs a template, e.g. "${DATABASE_URL}"'
const FIXED_WITH_TEMPLATE = 'a fixed value cannot carry a template'

const fixed: VariableDraft = {
    key: 'DATABASE_URL',
    value: 'postgres://db:5432/app',
    secret: false,
    scope: 'runtime',
    dynamic: false,
    template: null,
}

const dynamic: VariableDraft = {
    key: 'DATABASE_URL',
    value: '',
    secret: true,
    scope: 'runtime',
    dynamic: true,
    template: 'postgres://${DB_USER}:${DB_PASS}@db:5432/app',
}

describe('parseEnv', () => {
    it('imports every line as a fixed value', () => {
        const result = parseEnv(
            [
                'API_URL=https://api.example.com',
                '# a comment',
                'export SESSION_SECRET="change-me"',
            ].join('\n')
        )

        expect(result.invalid).toEqual([])
        expect(result.duplicates).toEqual([])
        expect(result.items).toEqual([
            {
                key: 'API_URL',
                value: 'https://api.example.com',
                secret: false,
                scope: 'runtime',
                dynamic: false,
                template: null,
            },
            {
                key: 'SESSION_SECRET',
                value: 'change-me',
                secret: true,
                scope: 'runtime',
                dynamic: false,
                template: null,
            },
        ])
    })

    it('never treats a ${ … } inside a .env line as a template', () => {
        const [item] = parseEnv('PROXY_URL=http://${HOST}:8080').items

        expect(item?.dynamic).toBe(false)
        expect(item?.template).toBeNull()
        expect(item?.value).toBe('http://${HOST}:8080')
    })
})

describe('templateProblems', () => {
    it('accepts a single-brace reference', () => {
        expect(templateProblems('${DB_USER}')).toEqual([])
    })

    it('accepts the double-brace spelling', () => {
        expect(templateProblems('${{ DB_USER }}')).toEqual([])
    })

    it('accepts a literal mixed with references', () => {
        expect(
            templateProblems('postgres://${DB_USER}:${DB_PASS}@db:5432/app')
        ).toEqual([])
    })

    it('accepts a deploy-time builtin it cannot resolve', () => {
        expect(templateProblems('${deployer.PUBLIC_URL}')).toEqual([])
    })

    it('reports a reference that is never closed', () => {
        expect(templateProblems('${DB_USER')).toEqual([UNCLOSED])
    })

    it('reports an empty reference', () => {
        expect(templateProblems('${}')).toEqual([EMPTY])
        expect(templateProblems('${{ }}')).toEqual([EMPTY])
        expect(templateProblems('${   }')).toEqual([EMPTY])
    })
})

describe('draftProblems', () => {
    it('accepts a fixed draft', () => {
        expect(draftProblems(fixed)).toEqual([])
    })

    it('accepts a dynamic draft without a literal value', () => {
        expect(draftProblems(dynamic)).toEqual([])
    })

    it('needs a template for a dynamic row', () => {
        expect(draftProblems({ ...dynamic, template: '' })).toEqual([
            NEEDS_TEMPLATE,
        ])
        expect(draftProblems({ ...dynamic, template: null })).toEqual([
            NEEDS_TEMPLATE,
        ])
        expect(draftProblems({ ...dynamic, template: '   ' })).toEqual([
            NEEDS_TEMPLATE,
        ])
    })

    it('rejects a template on a fixed row', () => {
        expect(draftProblems({ ...fixed, template: '${DB_USER}' })).toEqual([
            FIXED_WITH_TEMPLATE,
        ])
    })

    it('rejects a name that is not a key', () => {
        expect(draftProblems({ ...fixed, key: 'DB-URL' })).toEqual([
            'DB-URL is not a valid variable name',
        ])
    })

    it('rejects a dynamic template that never closes', () => {
        expect(draftProblems({ ...dynamic, template: '${DB_USER' })).toEqual([
            UNCLOSED,
        ])
    })
})

describe('resolutionLabel', () => {
    it('names each status', () => {
        expect(resolutionLabel('resolved')).toBe('Resolved')
        expect(resolutionLabel('failed')).toBe('Unresolved')
        expect(resolutionLabel('pending')).toBe('Pending')
    })
})

describe('variableValueKind', () => {
    const row = (
        overrides: Partial<
            Pick<
                ServiceVariable,
                'valueRedacted' | 'dynamic' | 'secret' | 'value'
            >
        >
    ) => ({
        valueRedacted: false,
        dynamic: false,
        secret: false,
        value: 'literal',
        ...overrides,
    })

    it('never treats a secret as empty or literal', () => {
        expect(variableValueKind(row({ secret: true, value: '' }))).toBe(
            'secret'
        )
        expect(variableValueKind(row({ secret: true, value: 'stored' }))).toBe(
            'secret'
        )
    })

    it('calls a non-secret empty value empty', () => {
        expect(variableValueKind(row({ value: '' }))).toBe('empty')
    })

    it('lets a redacted value win over every other shape', () => {
        expect(
            variableValueKind(
                row({
                    valueRedacted: true,
                    dynamic: true,
                    secret: true,
                    value: 'stored',
                })
            )
        ).toBe('withheld')
    })

    it('lets a dynamic row win over a secret literal', () => {
        expect(
            variableValueKind(row({ dynamic: true, secret: true, value: '' }))
        ).toBe('dynamic')
    })
})

describe('describeReference', () => {
    const serviceRef: VariableReference = {
        type: 'service',
        id: '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
        property: 'DATABASE_URL',
        path: 'api.DATABASE_URL',
    }
    const projectRef: VariableReference = {
        type: 'project',
        id: '1a2b3c4d-5e6f-7081-92a3-b4c5d6e7f809',
        property: 'DB_HOST',
        path: 'project.DB_HOST',
    }
    const environmentRef: VariableReference = {
        type: 'environment',
        id: '2b3c4d5e-6f70-8192-a3b4-c5d6e7f80912',
        property: 'SESSION_SECRET',
    }

    it('names the owning service from the template path', () => {
        expect(describeReference(serviceRef)).toBe('service api → DATABASE_URL')
    })

    it('describes a project default', () => {
        expect(describeReference(projectRef)).toBe('project → DB_HOST')
    })

    it('describes a same-scope environment value', () => {
        expect(describeReference(environmentRef)).toBe(
            'environment → SESSION_SECRET'
        )
    })
})
