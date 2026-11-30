import { describe, expect, it } from 'vitest'

import {
    DEPLOYMENT_PAGE_SIZE,
    ledgerCaption,
    ledgerEmpty,
    ledgerListInput,
    ledgerSort,
    plural,
} from './ledger'

describe('deployments ledger', () => {
    it('maps the URL grammar to one list read', () => {
        const input = ledgerListInput({
            q: ' api ',
            status: 'failed',
            env: 'production',
            project: 'p1',
            service: 's1',
            node: 'n1',
            sort: 'status',
            page: 3,
        })
        expect(input.query.limit).toBe(DEPLOYMENT_PAGE_SIZE)
        expect(input.query.offset).toBe(2 * DEPLOYMENT_PAGE_SIZE)
        expect(input.query.sortBy).toBe('status')
        expect(input.query.sortDirection).toBe('asc')
        expect(input.query.q).toBe('api')
        expect(input.query.filter).toEqual({
            projectId: { operator: 'eq', value: 'p1' },
            serviceId: { operator: 'eq', value: 's1' },
            status: { operator: 'eq', value: 'failed' },
            environment: { operator: 'eq', value: 'production' },
            nodeId: { operator: 'eq', value: 'n1' },
        })
    })

    it('sends no filter object when nothing is scoped', () => {
        const input = ledgerListInput({
            q: '',
            status: '',
            env: '',
            project: '',
            service: '',
            node: '',
            sort: '',
            page: 0,
        })
        expect(input.query.filter).toBeUndefined()
        expect(input.query.offset).toBe(0)
        // The contract's own default, stated once instead of assumed.
        expect(input.query.sortBy).toBe('createdAt')
        expect(input.query.sortDirection).toBe('desc')
    })

    it('falls back to the default sort instead of an unknown field', () => {
        expect(ledgerSort('service')).toEqual({
            key: 'createdAt',
            dir: 'desc',
        })
        expect(ledgerSort('createdAt')).toEqual({
            key: 'createdAt',
            dir: 'asc',
        })
        expect(ledgerSort('status.desc')).toEqual({
            key: 'status',
            dir: 'desc',
        })
    })

    it('counts cancelled runs, so the parts add up to the page', () => {
        const caption = ledgerCaption({
            total: 47,
            rows: [
                { status: 'failed' },
                { status: 'cancelled' },
                { status: 'building' },
                { status: 'success' },
            ],
        })
        expect(caption).toBe(
            '47 runs match this view · 4 shown · 1 failed · 1 cancelled · 1 in progress'
        )
    })

    it('never reports fewer total runs than it shows', () => {
        expect(
            ledgerCaption({
                total: 0,
                rows: [{ status: 'success' }, { status: 'success' }],
            })
        ).toContain('2 runs match this view')
    })

    it('separates a node scope from a mesh that never deployed', () => {
        const common = { projectsHref: '/p', servicesHref: '/s' }
        expect(ledgerEmpty({ ...common, node: 'abcdef123', services: 3 })).toMatchObject(
            {
                title: 'No runs on this node',
                clearsNode: true,
            }
        )
        expect(ledgerEmpty({ ...common, node: '', services: 0 })).toMatchObject({
            title: 'No deployments yet',
            action: { label: 'Go to projects', href: '/p' },
        })
        expect(ledgerEmpty({ ...common, node: '', services: 4 })).toMatchObject({
            title: 'No runs in this view',
            action: { label: 'Open services', href: '/s' },
        })
    })

    it('prints a unit with every count', () => {
        expect(plural(1, 'run', 'runs')).toBe('1 run')
        expect(plural(1284, 'run', 'runs')).toBe('1,284 runs')
    })
})
