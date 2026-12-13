import { describe, expect, it } from 'vitest'

import {
    buildCreateKeyPayload,
    defaultKeyScope,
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
        })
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
