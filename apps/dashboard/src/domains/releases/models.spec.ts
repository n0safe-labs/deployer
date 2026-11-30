import { describe, expect, it } from 'vitest'

import {
    changeSentence,
    ledgerInput,
    percentLabel,
    rangeWords,
    releaseTitle,
    shortCommit,
    sourceLabel,
} from './models'

const base = {
    q: '',
    status: 'all',
    env: 'all',
    service: '',
    sort: null,
    offset: 0,
    limit: 20,
}

describe('ledgerInput', () => {
    it('leaves out everything that is a default', () => {
        expect(ledgerInput(base)).toEqual({
            sortBy: 'createdAt',
            sortDirection: 'desc',
            limit: 20,
            offset: 0,
        })
    })

    it('sends the filters that were set and only sortable columns', () => {
        expect(
            ledgerInput({
                ...base,
                q: ' api ',
                status: 'failed',
                env: 'production',
                service: 'abc',
                sort: { id: 'name', direction: 'asc' },
                offset: 40,
            })
        ).toEqual({
            sortBy: 'createdAt',
            sortDirection: 'asc',
            limit: 20,
            offset: 40,
            q: 'api',
            status: 'failed',
            environment: 'production',
            serviceId: 'abc',
        })
    })
})

describe('labels', () => {
    it('shortens a commit and words the source', () => {
        expect(shortCommit('abcdef1234')).toBe('abcdef1')
        expect(shortCommit(null)).toBeNull()
        expect(sourceLabel('main', 'abcdef1234')).toBe('main at abcdef1')
        expect(sourceLabel(null, null)).toBeNull()
    })

    it('titles a release by its service when it is known', () => {
        expect(
            releaseTitle({ serviceName: 'api', name: 'run 1', environment: 'staging' })
        ).toBe('api in staging')
        expect(
            releaseTitle({ serviceName: null, name: 'run 1', environment: 'staging' })
        ).toBe('run 1 in staging')
    })
})

describe('insights wording', () => {
    it('says "no earlier data" instead of comparing with an unread window', () => {
        expect(changeSentence(5, null, '7d')).toBe('No earlier data to compare with')
        expect(changeSentence(5, 3, '7d')).toBe('2 more than the previous 7 days')
        expect(changeSentence(1, 3, '1d')).toBe('2 fewer than the previous 24 hours')
        expect(changeSentence(3, 3, '30d')).toBe('Same as the previous 30 days')
    })

    it('rounds a rate and leaves a missing one empty', () => {
        expect(percentLabel(92.6)).toBe('93%')
        expect(percentLabel(null)).toBeNull()
        expect(rangeWords('90d')).toBe('90 days')
    })
})
