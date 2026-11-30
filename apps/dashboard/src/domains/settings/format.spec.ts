import { describe, expect, it } from 'vitest'

import {
    codesText,
    describeUserAgent,
    exportFileName,
    roleLabel,
    splitList,
} from './format'

describe('describeUserAgent', () => {
    it('names the browser and the system', () => {
        expect(
            describeUserAgent(
                'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0'
            )
        ).toBe('Firefox on Linux')
    })

    it('says so when there is nothing to read', () => {
        expect(describeUserAgent(null)).toBe('Unknown device')
        expect(describeUserAgent('')).toBe('Unknown device')
    })
})

describe('roleLabel', () => {
    it('spells a role the way a person says it', () => {
        expect(roleLabel('superAdmin')).toBe('Super admin')
        expect(roleLabel('platform-admin')).toBe('Platform admin')
        expect(roleLabel(null)).toBe('No platform role')
    })
})

describe('small helpers', () => {
    it('joins codes one per line', () => {
        expect(codesText(['a', 'b'])).toBe('a\nb')
    })

    it('stamps the export with the day', () => {
        expect(exportFileName(new Date('2026-03-04T10:00:00Z'))).toBe(
            'deployer-account-2026-03-04.json'
        )
    })

    it('splits on commas and newlines and drops blanks', () => {
        expect(splitList('a, b\n\n c ,')).toEqual(['a', 'b', 'c'])
    })
})
