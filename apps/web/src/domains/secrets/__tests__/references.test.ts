import { describe, expect, it } from 'vitest'

import { collectSecretReferences, referenceOf } from '../references'

const service = (
    id: string,
    name: string,
    authSecretRef?: string | null,
    projectId = 'p-1'
) => ({
    id,
    name,
    projectId,
    providerId: 'github',
    providerConfig: authSecretRef === undefined ? null : { authSecretRef },
})

describe('referenceOf', () => {
    it('falls back to the built-in reference when none is stored', () => {
        expect(referenceOf(service('s-1', 'api'))).toBe('default')
        expect(referenceOf(service('s-1', 'api', null))).toBe('default')
        expect(referenceOf(service('s-1', 'api', '  '))).toBe('default')
        expect(
            referenceOf(service('s-1', 'api', 'secret://github/token'))
        ).toBe('secret://github/token')
    })
})

describe('collectSecretReferences', () => {
    it('groups by reference and sorts references and members', () => {
        const groups = collectSecretReferences([
            service('s-1', 'web', 'secret://scm/github'),
            service('s-2', 'api'),
            service('s-3', 'worker', 'secret://scm/github'),
            service('s-4', 'cron', 'secret://scm/gitlab'),
        ])
        expect(groups.map((group) => group.reference)).toEqual([
            'default',
            'secret://scm/github',
            'secret://scm/gitlab',
        ])
        expect(groups[1]?.services.map((entry) => entry.name)).toEqual([
            'web',
            'worker',
        ])
    })

    it('is empty when there are no services', () => {
        expect(collectSecretReferences([])).toEqual([])
    })
})
