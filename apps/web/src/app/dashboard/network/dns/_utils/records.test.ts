import { describe, expect, it } from 'vitest'

import {
    bulkSummary,
    contentError,
    patchBody,
    planAdoption,
    type ZoneRecordShape,
} from './records'

const existing: ZoneRecordShape = {
    id: 'rec-1',
    type: 'A',
    name: 'apps.example.com',
    content: '203.0.113.10',
    ttl: 120,
    proxied: true,
}

describe('planAdoption', () => {
    it('creates when the name answers nothing yet', () => {
        const plan = planAdoption(
            { name: 'apps.example.com', type: 'A', contents: ['203.0.113.10'] },
            []
        )
        expect(plan.mode).toBe('create')
        expect(plan.steps).toEqual([
            {
                kind: 'create',
                name: 'apps.example.com',
                type: 'A',
                content: '203.0.113.10',
            },
        ])
    })

    it('writes nothing when the name already answers the planned value, ignoring case and a trailing dot', () => {
        const plan = planAdoption(
            {
                name: 'apps.example.com',
                type: 'A',
                contents: ['203.0.113.10.'],
            },
            [existing]
        )
        expect(plan.mode).toBe('match')
        expect(plan.steps).toEqual([])
        expect(plan.kept.map((record) => record.id)).toEqual(['rec-1'])
    })

    it('updates the existing row in place instead of deleting and recreating it', () => {
        const plan = planAdoption(
            { name: 'apps.example.com', type: 'A', contents: ['198.51.100.7'] },
            [existing]
        )
        expect(plan.mode).toBe('conflict')
        expect(plan.steps).toEqual([
            {
                kind: 'update',
                id: 'rec-1',
                name: 'apps.example.com',
                type: 'A',
                content: '198.51.100.7',
                ttl: 120,
                proxied: true,
            },
        ])
        expect(plan.kept).toEqual([])
    })

    it('never touches a record of another type at the same name', () => {
        const txt: ZoneRecordShape = {
            id: 'rec-txt',
            type: 'TXT',
            name: 'apps.example.com',
            content: 'verification=abc',
            ttl: 1,
        }
        const plan = planAdoption(
            { name: 'apps.example.com', type: 'A', contents: ['203.0.113.10'] },
            [existing, txt]
        )
        expect(plan.mode).toBe('match')
        expect(plan.kept.map((record) => record.id)).toEqual([
            'rec-1',
            'rec-txt',
        ])
    })
})

describe('patchBody', () => {
    it('keeps type, name and content from the stored record and only changes the field asked', () => {
        expect(patchBody(existing, { ttl: 300 })).toEqual({
            type: 'A',
            name: 'apps.example.com',
            content: '203.0.113.10',
            ttl: 300,
            proxied: true,
        })
    })

    it('refuses a record whose type the writer cannot edit', () => {
        expect(patchBody({ ...existing, type: 'MX' }, { ttl: 300 })).toBeNull()
    })

    it('never sends a proxy flag for a TXT record', () => {
        expect(
            patchBody(
                { ...existing, type: 'TXT', content: '"v=spf1 -all"' },
                { proxied: true }
            )
        ).toEqual({
            type: 'TXT',
            name: 'apps.example.com',
            content: '"v=spf1 -all"',
            ttl: 120,
            proxied: undefined,
        })
    })
})

describe('contentError', () => {
    it('accepts the shape each editable type expects', () => {
        expect(contentError('A', '203.0.113.10')).toBeUndefined()
        expect(contentError('AAAA', '2001:db8::1')).toBeUndefined()
        expect(contentError('CNAME', 'edge.example.net')).toBeUndefined()
        expect(contentError('TXT', 'v=spf1 -all')).toBeUndefined()
    })

    it('rejects an A record that is not an IPv4 address', () => {
        expect(contentError('A', '203.0.113')).toMatch(/IPv4/)
        expect(contentError('A', '999.0.113.10')).toMatch(/IPv4/)
    })

    it('rejects a CNAME that carries a scheme or path', () => {
        expect(contentError('CNAME', 'https://edge.example.net')).toMatch(
            /hostname/
        )
    })
})

describe('bulkSummary', () => {
    it('counts successes and keeps only the failures with their label', () => {
        const summary = bulkSummary([
            { id: 'a', label: 'A one', error: null },
            { id: 'b', label: 'TXT two', error: 'rate limited' },
        ])
        expect(summary.ok).toBe(1)
        expect(summary.failed).toEqual([
            { id: 'b', label: 'TXT two', error: 'rate limited' },
        ])
    })
})
