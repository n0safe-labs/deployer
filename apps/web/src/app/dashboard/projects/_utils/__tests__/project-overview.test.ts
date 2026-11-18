import { describe, expect, it } from 'vitest'

import {
    PROJECT_PAGE_SIZE,
    projectDeleteScope,
    projectListInput,
    projectListSort,
    projectRunHref,
} from '../project-overview'

describe('project list helpers', () => {
    it('maps the URL sort to a field the contract accepts', () => {
        expect(projectListSort('')).toEqual({ key: 'updatedAt', dir: 'desc' })
        expect(projectListSort('name')).toEqual({ key: 'name', dir: 'asc' })
        expect(projectListSort('name.desc')).toEqual({
            key: 'name',
            dir: 'desc',
        })
        // An unknown key must not reach the API as `sortBy`.
        expect(projectListSort('lastDeploy')).toEqual({
            key: 'updatedAt',
            dir: 'desc',
        })
    })

    it('pages the server read and trims the search text', () => {
        expect(
            projectListInput({ q: '  shop  ', sort: '', page: 1 }).query
        ).toEqual({
            limit: PROJECT_PAGE_SIZE,
            offset: 0,
            sortBy: 'updatedAt',
            sortDirection: 'desc',
            q: 'shop',
        })
        expect(
            projectListInput({ q: '', sort: 'name', page: 3 }).query.offset
        ).toBe(2 * PROJECT_PAGE_SIZE)
        expect(
            projectListInput({ q: '', sort: '', page: 1 }).query
        ).not.toHaveProperty('q')
    })

    it('addresses a run, not the service that owns it', () => {
        expect(projectRunHref('d1')).toBe('/dashboard/deployments/d1')
    })

    it('names a blast radius past any client window', () => {
        // The old join counted a 100-row window: this project would read 0.
        expect(
            projectDeleteScope({ services: 250, environments: 12 })
        ).toBe('250 services and 12 environments')
        expect(projectDeleteScope({ services: 1, environments: 1 })).toBe(
            '1 service and 1 environment'
        )
    })
})
