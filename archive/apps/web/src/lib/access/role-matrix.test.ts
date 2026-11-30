import { describe, expect, it } from 'vitest'

import { roleMatrixRows, roleSummary } from './role-matrix'

const maintainer = {
    name: 'maintainer',
    rank: 2,
    label: 'Maintainer',
    description: 'Deploy and manage services.',
    permissions: ['service:deploy', 'service:deploy', 'not:a-permission'],
}

describe('roleMatrixRows', () => {
    it('orders roles strongest first and keeps label/description', () => {
        const rows = roleMatrixRows([
            { ...maintainer, name: 'member', rank: 0, label: 'Member' },
            maintainer,
        ])
        expect(rows.map((r) => r.name)).toEqual(['maintainer', 'member'])
        expect(rows[0]?.label).toBe('Maintainer')
        expect(rows[0]?.description).toBe('Deploy and manage services.')
    })

    it('describes catalog permissions once and drops unknown strings', () => {
        const [row] = roleMatrixRows([maintainer])
        expect(row?.capabilities).toHaveLength(1)
        expect(row?.capabilities[0]).toContain('Deploy')
    })

    it('falls back to an empty description when the catalogue has none', () => {
        const [row] = roleMatrixRows([{ ...maintainer, description: null }])
        expect(row?.description).toBe('')
    })
})

describe('roleSummary', () => {
    it('names the role and what it can do', () => {
        expect(roleSummary(maintainer)).toBe(
            'Maintainer — Deploy and manage services.'
        )
    })

    it('returns null for an unknown role', () => {
        expect(roleSummary(undefined)).toBeNull()
    })
})
