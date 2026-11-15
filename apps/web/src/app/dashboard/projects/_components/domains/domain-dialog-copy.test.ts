import { describe, expect, it } from 'vitest'

import { changePrimaryCopy, removeDomainCopy } from './domain-dialog-copy'

const domain = (
    over: Partial<Parameters<typeof changePrimaryCopy>[0]['target']> = {}
) => ({
    domain: 'shop.example.test',
    isPrimary: false,
    verificationMethod: 'txt_record',
    verificationStatus: 'verified',
    ...over,
})

describe('domain dialog copy', () => {
    it('names the old primary and says the primary label moves', () => {
        const copy = changePrimaryCopy({
            target: domain({ domain: 'www.example.test' }),
            currentPrimary: domain({
                domain: 'shop.example.test',
                isPrimary: true,
            }),
        })
        expect(copy.title).toBe('Make www.example.test the primary domain?')
        expect(copy.effects.join(' ')).toContain(
            'shop.example.test is the primary domain now; the primary label moves to www.example.test.'
        )
        expect(copy.effects.join(' ')).toContain(
            'no redirect from shop.example.test to www.example.test is created'
        )
        expect(copy.unknown.join(' ')).toContain('returns no redirect rules')
    })

    it('says so when there is no current primary and when the target is unverified', () => {
        const copy = changePrimaryCopy({
            target: domain({ verificationStatus: 'pending' }),
            currentPrimary: null,
        })
        expect(copy.effects[0]).toContain('No other domain is labelled primary')
        expect(copy.effects[2]).toBe('No redirect is created.')
        expect(copy.unknown.join(' ')).toContain('not verified yet')
    })

    it('states that no previous primary is restored on removal', () => {
        const copy = removeDomainCopy({
            target: domain({ isPrimary: true }),
            currentPrimary: domain({ isPrimary: true }),
            otherDomains: [
                domain({ domain: 'www.example.test' }),
                domain({ domain: 'api.example.test' }),
            ],
        })
        const joined = copy.effects.join(' ')
        expect(joined).toContain('no primary is restored automatically')
        expect(joined).toContain(
            'Pick the next primary from: www.example.test, api.example.test.'
        )
        expect(copy.confirmLabel).toBe('Remove domain')
    })

    it('names the records left at the provider and the fields the API omits', () => {
        const copy = removeDomainCopy({
            target: domain({
                isPrimary: false,
                verificationMethod: 'cname_record',
            }),
            currentPrimary: domain({ isPrimary: true }),
            otherDomains: [domain()],
        })
        const joined = copy.effects.join(' ')
        expect(joined).toContain('CNAME ownership record')
        expect(joined).toContain('stays at your DNS provider')
        expect(joined).toContain('point shop.example.test at this stack')
        expect(joined).toContain('shop.example.test stays the project')
        expect(copy.unknown.join(' ')).toContain('returned only after removal')
        expect(copy.unknown.join(' ')).toContain(
            'not returned by the domain list'
        )
    })

    it('says a lone primary domain leaves the project without one', () => {
        const copy = removeDomainCopy({
            target: domain({ isPrimary: true }),
            currentPrimary: domain({ isPrimary: true }),
            otherDomains: [],
        })
        expect(copy.effects.join(' ')).toContain(
            'This is the only domain in the project'
        )
    })
})
