import { describe, expect, it } from 'vitest'

import { isVerifiedDomain, pruneUnverifiedDomains } from './verified-domains'

const domain = (
    over: Partial<{
        id: string
        domain: string
        verificationStatus: string
    }> = {}
) => ({
    id: 'd1',
    domain: 'shop.example.test',
    verificationStatus: 'verified',
    ...over,
})

describe('isVerifiedDomain', () => {
    it('accepts only the verified state', () => {
        expect(isVerifiedDomain(domain())).toBe(true)
        expect(
            isVerifiedDomain(domain({ verificationStatus: 'pending' }))
        ).toBe(false)
        expect(isVerifiedDomain(domain({ verificationStatus: 'failed' }))).toBe(
            false
        )
    })
})

describe('pruneUnverifiedDomains', () => {
    it('keeps verified selections and drops unverified or unknown hosts', () => {
        expect(
            pruneUnverifiedDomains(
                ['shop.example.test', 'pending.test', 'typed.example.test'],
                [
                    domain(),
                    domain({
                        id: 'd2',
                        domain: 'pending.test',
                        verificationStatus: 'pending',
                    }),
                ]
            )
        ).toEqual(['shop.example.test'])
    })

    it('drops everything when the project has no domains', () => {
        expect(pruneUnverifiedDomains(['shop.example.test'], [])).toEqual([])
    })
})
