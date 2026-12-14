import { describe, expect, it } from 'vitest'

import {
    briefChangeCount,
    briefHeadline,
    briefWindowText,
    deltaToneWord,
    failedSectionTitles,
    sectionEmptyText,
    sectionIsTruncated,
    type Brief,
    type BriefSection,
} from './operator-brief-model'

const section = (overrides: Partial<BriefSection> = {}): BriefSection => ({
    key: 'deployments',
    title: 'Deployments',
    items: [],
    total: 0,
    ok: true,
    reason: null,
    ...overrides,
})

const delta = (
    overrides: Partial<BriefSection['items'][number]> = {}
): BriefSection['items'][number] => ({
    id: 'd1',
    kind: 'success',
    title: 'api-1',
    detail: 'production · success',
    at: '2026-12-14T10:00:00.000Z',
    to: '/releases?run=d1',
    tone: 'good',
    ...overrides,
})

const brief = (overrides: Partial<Brief> = {}): Brief => ({
    window: {
        from: '2026-12-14T09:00:00.000Z',
        to: '2026-12-14T17:00:00.000Z',
    },
    firstVisit: false,
    sections: [section()],
    empty: true,
    generatedAt: '2026-12-14T17:00:00.000Z',
    ...overrides,
})

describe('briefHeadline', () => {
    it('says first visit when there is no mark', () => {
        expect(
            briefHeadline(
                brief({
                    window: null,
                    firstVisit: true,
                    empty: false,
                    sections: [
                        section({
                            ok: false,
                            reason: 'no earlier visit recorded',
                        }),
                    ],
                })
            )
        ).toBe('First visit — no earlier mark')
    })

    it('says nothing changed only on the server empty verdict', () => {
        expect(briefHeadline(brief())).toBe(
            'Nothing changed since your last visit'
        )
    })

    it('counts changes across sections otherwise', () => {
        const counted = brief({
            empty: false,
            sections: [
                section({ total: 2, items: [delta(), delta({ id: 'd2' })] }),
                section({
                    key: 'faults',
                    title: 'Faults',
                    total: 1,
                    items: [delta({ id: 'd3', tone: 'bad' })],
                }),
            ],
        })
        expect(briefChangeCount(counted)).toBe(3)
        expect(briefHeadline(counted)).toBe('3 changes since your last visit')
    })
})

describe('briefWindowText', () => {
    it('renders the range, and the first-visit line without a window', () => {
        expect(briefWindowText(brief())).toBe(
            '2026-12-14T09:00:00.000Z → 2026-12-14T17:00:00.000Z'
        )
        expect(briefWindowText(brief({ window: null, firstVisit: true }))).toBe(
            'First visit — no earlier mark'
        )
    })
})

describe('section states', () => {
    it('an ok zero section says "Nothing"; a failed one names its reason', () => {
        expect(sectionEmptyText(section({ total: 0 }))).toBe('Nothing')
        expect(
            sectionEmptyText(section({ total: 1, items: [delta()] }))
        ).toBeNull()
        expect(
            sectionEmptyText(
                section({
                    ok: false,
                    total: 0,
                    reason: 'deployments table gone',
                })
            )
        ).toBe('deployments table gone')
    })

    it('failedSectionTitles names only the failed sections', () => {
        const counted = brief({
            empty: false,
            sections: [
                section(),
                section({
                    key: 'faults',
                    title: 'Faults',
                    ok: false,
                    reason: 'attention store down',
                }),
            ],
        })
        expect(failedSectionTitles(counted)).toEqual(['Faults'])
    })

    it('truncation is a capped page over a larger total', () => {
        expect(
            sectionIsTruncated(section({ total: 42, items: [delta()] }))
        ).toBe(true)
        expect(
            sectionIsTruncated(section({ total: 1, items: [delta()] }))
        ).toBe(false)
    })
})

describe('deltaToneWord', () => {
    it('words every tone', () => {
        expect(deltaToneWord('good')).toBe('Good')
        expect(deltaToneWord('bad')).toBe('Bad')
        expect(deltaToneWord('neutral')).toBe('Neutral')
    })
})
