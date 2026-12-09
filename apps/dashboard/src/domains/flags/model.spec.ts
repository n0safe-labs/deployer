import { describe, expect, it } from 'vitest'

import {
    buildScopeChoices,
    defaultEditorText,
    editorText,
    evaluationReasonLabel,
    evaluationTone,
    eventActionLabel,
    parseEditorValue,
    rolloutSummary,
    scopeLabel,
    valueSummary,
    EMPTY_SCOPE_CHOICES,
} from './model'

describe('parseEditorValue', () => {
    it('parses booleans without accepting other words', () => {
        expect(parseEditorValue('boolean', 'TRUE')).toEqual({
            ok: true,
            value: true,
        })
        expect(parseEditorValue('boolean', 'false')).toEqual({
            ok: true,
            value: false,
        })
        expect(parseEditorValue('boolean', 'yes')).toMatchObject({ ok: false })
    })

    it('keeps a string verbatim, including empty text', () => {
        expect(parseEditorValue('string', '  spaced  ')).toEqual({
            ok: true,
            value: '  spaced  ',
        })
        expect(parseEditorValue('string', '')).toEqual({ ok: true, value: '' })
    })

    it('parses only finite numbers', () => {
        expect(parseEditorValue('number', '12.5')).toEqual({
            ok: true,
            value: 12.5,
        })
        expect(parseEditorValue('number', '')).toMatchObject({ ok: false })
        expect(parseEditorValue('number', 'Infinity')).toMatchObject({
            ok: false,
        })
    })

    it('accepts a JSON object or array and refuses a primitive', () => {
        expect(parseEditorValue('json', '{"a":1}')).toEqual({
            ok: true,
            value: { a: 1 },
        })
        expect(parseEditorValue('json', '[1,2]')).toEqual({
            ok: true,
            value: [1, 2],
        })
        expect(parseEditorValue('json', 'null')).toMatchObject({ ok: false })
        expect(parseEditorValue('json', '42')).toMatchObject({ ok: false })
        expect(parseEditorValue('json', '{')).toMatchObject({ ok: false })
    })

    it('round-trips an existing value through the editor text', () => {
        const value = { retries: 3, modes: ['fast', 'safe'] }
        const parsed = parseEditorValue('json', editorText('json', value))
        expect(parsed).toEqual({ ok: true, value })
    })
})

describe('defaultEditorText', () => {
    it('gives every kind an editable starting point', () => {
        expect(defaultEditorText('boolean')).toBe('true')
        expect(defaultEditorText('string')).toBe('')
        expect(defaultEditorText('number')).toBe('0')
        expect(defaultEditorText('json')).toBe('{}')
    })
})

describe('valueSummary', () => {
    it('quotes strings and shows JSON compactly', () => {
        expect(valueSummary('string', 'hello')).toBe('"hello"')
        expect(valueSummary('json', { a: 1 })).toBe('{"a":1}')
        expect(valueSummary('number', 42)).toBe('42')
        expect(valueSummary('boolean', false)).toBe('false')
    })

    it('cuts a long value with an ellipsis', () => {
        const summary = valueSummary('json', { long: 'x'.repeat(200) }, 20)
        expect(summary).toHaveLength(20)
        expect(summary.endsWith('…')).toBe(true)
    })
})

describe('scopeLabel', () => {
    const choices = {
        projects: [{ value: 'p1', label: 'Storefront' }],
        environments: [{ value: 'e1', label: 'Production' }],
        services: [{ value: 's1', label: 'api', projectId: 'p1' }],
    }

    it('names the target from the tree when it is known', () => {
        expect(
            scopeLabel(
                'project',
                { projectId: 'p1', environmentId: null, serviceId: null },
                choices
            )
        ).toBe('Project Storefront')
        expect(
            scopeLabel(
                'environment',
                { projectId: null, environmentId: 'e1', serviceId: null },
                choices
            )
        ).toBe('Environment Production')
        expect(
            scopeLabel(
                'service',
                { projectId: null, environmentId: null, serviceId: 's1' },
                choices
            )
        ).toBe('Service api')
    })

    it('falls back to a short id rather than inventing a name', () => {
        expect(
            scopeLabel(
                'service',
                {
                    projectId: null,
                    environmentId: null,
                    serviceId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
                },
                EMPTY_SCOPE_CHOICES
            )
        ).toBe('Service ffffffff')
        expect(
            scopeLabel('platform', {
                projectId: null,
                environmentId: null,
                serviceId: null,
            })
        ).toBe('Platform')
    })
})

describe('buildScopeChoices', () => {
    it('uses stored project/environment/service ids and skips browser-only services', () => {
        const choices = buildScopeChoices({
            groups: [
                {
                    id: 'g1',
                    parentId: null,
                    slug: 'storefront',
                    name: 'Storefront',
                    description: '',
                    projectId: 'p1',
                    reserved: false,
                },
                {
                    id: 'g2',
                    parentId: null,
                    slug: 'company',
                    name: 'Company',
                    description: '',
                    projectId: null,
                    reserved: false,
                },
            ],
            services: [
                {
                    id: 's1',
                    groupId: 'g1',
                    slug: 'api',
                    name: 'api',
                    projectId: 'p1',
                },
                {
                    id: 's2',
                    groupId: 'g2',
                    slug: 'draft',
                    name: 'Draft',
                    projectId: null,
                },
            ],
            environments: [
                {
                    id: 'e1',
                    nodeId: 'g1',
                    name: 'Production',
                    kind: 'production',
                    order: 0,
                    enforced: false,
                },
            ],
            settings: [],
            serviceEnvironments: {},
            blueprints: [],
            ports: [],
            bindings: [],
            policies: [],
        })

        expect(choices.projects).toEqual([{ value: 'p1', label: 'Storefront' }])
        expect(choices.environments).toEqual([
            { value: 'e1', label: 'Production' },
        ])
        expect(choices.services).toEqual([
            { value: 's1', label: 'api', projectId: 'p1' },
        ])
    })
})

describe('evaluation and event labels', () => {
    it('names each refusal honestly', () => {
        expect(evaluationReasonLabel('matched')).toBe('Matched')
        expect(evaluationReasonLabel('unknown')).toContain('Unknown')
        expect(evaluationReasonLabel('disabled')).toContain('kill switch')
        expect(evaluationTone('matched')).toBe('live')
        expect(evaluationTone('kind_mismatch')).toBe('fault')
    })

    it('labels rollout and audit actions', () => {
        expect(rolloutSummary(100)).toBe('100%')
        expect(rolloutSummary(0)).toContain('nobody')
        expect(rolloutSummary(25)).toContain('25%')
        expect(eventActionLabel('value_changed')).toBe('Value changed')
        expect(eventActionLabel('scope_changed')).toBe('Scope changed')
    })
})
