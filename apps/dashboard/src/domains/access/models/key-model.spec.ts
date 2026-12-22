import { describe, expect, it } from 'vitest'

import {
    buildCreateKeyPayload,
    buildRotateKeyPayload,
    defaultKeyScope,
    MAX_KEY_ALLOWLIST_ENTRIES,
    parseAllowlistInput,
    scopeIdLabel,
} from './key-model'

describe('defaultKeyScope', () => {
    it('prefers an environment, the narrowest scope available', () => {
        expect(
            defaultKeyScope([
                { id: 'p1', environments: 0 },
                { id: 'p2', environments: 2 },
            ])
        ).toEqual({ type: 'environment', projectId: 'p2' })
    })

    it('falls back to a project when no project has an environment', () => {
        expect(
            defaultKeyScope([
                { id: 'p1', environments: 0 },
                { id: 'p2', environments: 0 },
            ])
        ).toEqual({ type: 'project', projectId: 'p1' })
    })

    it('falls back to the platform only when there is no project at all', () => {
        expect(defaultKeyScope([])).toEqual({
            type: 'platform',
            projectId: null,
        })
    })
})

describe('buildCreateKeyPayload', () => {
    const base = {
        name: '  ci-deploy  ',
        role: '',
        defaultRole: 'viewer',
        expiryDays: 30,
        maxExpiryDays: 365,
        scopeType: 'environment' as const,
        projectId: 'p1',
        environmentId: 'e1',
    }

    it('trims the name, falls back to the default role, and carries the environment scope', () => {
        expect(buildCreateKeyPayload(base)).toEqual({
            name: 'ci-deploy',
            role: 'viewer',
            expiresInDays: 30,
            scope: {
                type: 'environment',
                projectId: 'p1',
                environmentId: 'e1',
            },
            ipAllowlist: [],
        })
    })

    it('carries a parsed IP allowlist, defaulting to unrestricted', () => {
        expect(
            buildCreateKeyPayload({
                ...base,
                ipAllowlist: ['203.0.113.0/24'],
            }).ipAllowlist
        ).toEqual(['203.0.113.0/24'])
        expect(buildCreateKeyPayload(base).ipAllowlist).toEqual([])
    })

    it('keeps an explicitly chosen role over the default', () => {
        expect(buildCreateKeyPayload({ ...base, role: 'deployer' }).role).toBe(
            'deployer'
        )
    })

    it('builds a platform payload with no project or environment', () => {
        expect(
            buildCreateKeyPayload({ ...base, scopeType: 'platform' }).scope
        ).toEqual({ type: 'platform' })
    })

    it('builds a project payload naming the project', () => {
        expect(
            buildCreateKeyPayload({ ...base, scopeType: 'project' }).scope
        ).toEqual({ type: 'project', projectId: 'p1' })
    })

    it('falls back to the service cap when no expiry preset resolved', () => {
        expect(
            buildCreateKeyPayload({ ...base, expiryDays: undefined })
                .expiresInDays
        ).toBe(365)
    })
})

describe('scopeIdLabel', () => {
    it('uses the id when no name was resolved, and never invents one', () => {
        expect(scopeIdLabel('project', '1234567890')).toBe('Project 12345678')
        expect(scopeIdLabel('environment', null)).toBe('Environment')
    })
})

describe('parseAllowlistInput', () => {
    it('splits on commas, whitespace and new lines and drops empty or duplicate entries', () => {
        expect(
            parseAllowlistInput(
                ' 203.0.113.7, 198.51.100.0/24\n10.0.0.0/8\t203.0.113.7, ,\n'
            )
        ).toEqual(['203.0.113.7', '198.51.100.0/24', '10.0.0.0/8'])
        expect(parseAllowlistInput('   ,\n ')).toEqual([])
    })

    it('caps the list at the identity limit', () => {
        const many = Array.from(
            { length: MAX_KEY_ALLOWLIST_ENTRIES + 5 },
            (_, index) => `10.0.0.${String(index % 255)}`
        ).join(', ')

        expect(parseAllowlistInput(many)).toHaveLength(
            MAX_KEY_ALLOWLIST_ENTRIES
        )
    })
})

describe('buildRotateKeyPayload', () => {
    it('builds an allowlist override from raw sheet text and keeps the overlap', () => {
        expect(
            buildRotateKeyPayload({
                allowlistInput: '203.0.113.0/24, 198.51.100.7',
                overlapHours: 24,
            })
        ).toEqual({
            overlapHours: 24,
            ipAllowlist: ['203.0.113.0/24', '198.51.100.7'],
        })
    })

    it('sends an empty list when the operator clears the allowlist', () => {
        expect(
            buildRotateKeyPayload({
                allowlistInput: '  ',
                overlapHours: 24,
            })
        ).toEqual({ overlapHours: 24, ipAllowlist: [] })
    })
})
