import { describe, expect, it } from 'vitest'

import {
    DELIVERY_STATUS,
    filterSummary,
    headersToText,
    hostOfUrl,
    kindLabel,
    parseHeadersText,
} from './model'

describe('parseHeadersText', () => {
    it('parses Name: value lines, ignoring blanks and comments', () => {
        expect(
            parseHeadersText(
                'X-Scope-OrgID: tenant\n# comment\n\nX-Custom: value:with:colons'
            )
        ).toEqual({
            'X-Scope-OrgID': 'tenant',
            'X-Custom': 'value:with:colons',
        })
    })

    it('refuses a line without a colon', () => {
        expect(() => parseHeadersText('bad line')).toThrow(
            'Expected "Name: value"'
        )
    })

    it('round-trips through headersToText', () => {
        const headers = { 'X-A': '1', 'X-B': 'two' }
        expect(parseHeadersText(headersToText(headers))).toEqual(headers)
    })
})

describe('filterSummary', () => {
    it('names every set filter and the minimum level', () => {
        expect(
            filterSummary(
                {
                    projectId: 'p1',
                    serviceId: null,
                    environment: 'production',
                    minLevel: 'warn',
                    textPattern: 'database',
                },
                { projects: new Map([['p1', 'Storefront']]) }
            )
        ).toBe(
            'project Storefront · environment production · ≥ warn · contains “database”'
        )
    })
})

describe('labels', () => {
    it('names each destination kind', () => {
        expect(kindLabel('webhook')).toContain('webhook')
        expect(kindLabel('loki')).toContain('Loki')
        expect(kindLabel('otlp')).toContain('OTLP')
    })

    it('reduces a URL to its host', () => {
        expect(hostOfUrl('https://logs.example.com/ingest?x=1')).toBe(
            'logs.example.com'
        )
        expect(hostOfUrl('not a url')).toBe('not a url')
    })

    it('gives every delivery status a distinct word', () => {
        expect(DELIVERY_STATUS.delivered.tone).toBe('live')
        expect(DELIVERY_STATUS.retrying.tone).toBe('motion')
        expect(DELIVERY_STATUS['dead-letter'].tone).toBe('fault')
    })
})
