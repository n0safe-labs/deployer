import { describe, expect, it } from 'vitest'

import { defaultKeyScope, scopeIdLabel } from './key-model'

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

describe('scopeIdLabel', () => {
    it('uses the id when no name was resolved, and never invents one', () => {
        expect(scopeIdLabel('project', '1234567890')).toBe('Project 12345678')
        expect(scopeIdLabel('environment', null)).toBe('Environment')
    })
})
