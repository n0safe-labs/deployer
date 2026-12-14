import { describe, expect, it } from 'vitest'

import { neighbourPage, pagesFor, parsePage, OVERVIEW_PAGE } from './pages'

import type {
    Availability,
    SettingSpec,
    SettingsSchema,
} from '../../../schema/types'

const spec = (key: string, section: SettingSpec['section']): SettingSpec => ({
    key,
    section,
    label: key,
    hint: '',
    mode: 'override',
    control: { type: 'toggle' },
})

const specs = [
    spec('a.one', 'runner'),
    spec('a.two', 'runner'),
    spec('b.one', 'ownership'),
    spec('c.one', 'network'),
]

const schema: SettingsSchema = {
    version: 1,
    specs,
    pages: [
        {
            id: 'first',
            label: 'First',
            description: '',
            keys: ['a.one', 'a.two'],
        },
        { id: 'second', label: 'Second', description: '', keys: ['b.one'] },
        {
            id: 'groups-only',
            label: 'Groups only',
            description: '',
            keys: ['c.one'],
            appliesTo: ['group'],
        },
    ],
}

const all = new Map<string, Availability>(
    specs.map((entry) => [entry.key, { state: 'editable' }])
)

describe('pagesFor', () => {
    it('keeps the order of the page and of its keys', () => {
        expect(
            pagesFor(schema, true, specs, all).map((page) => page.id)
        ).toEqual(['first', 'second', 'groups-only'])
    })

    it('drops a page that does not apply to this kind of node', () => {
        expect(
            pagesFor(schema, false, specs, all).map((page) => page.id)
        ).toEqual(['first', 'second'])
    })

    it('drops a setting the schema hides here, and the page when none is left', () => {
        const hidden = new Map(all)
        hidden.delete('b.one')
        hidden.delete('a.two')
        const pages = pagesFor(schema, true, specs, hidden)
        expect(pages.map((page) => page.id)).toEqual(['first', 'groups-only'])
        expect(pages[0]?.specs.map((entry) => entry.key)).toEqual(['a.one'])
    })

    it('puts a setting on exactly one page when the pages partition the keys', () => {
        const keys = pagesFor(schema, true, specs, all).flatMap((page) =>
            page.specs.map((entry) => entry.key)
        )
        expect(new Set(keys).size).toBe(keys.length)
        expect(keys.sort()).toEqual(specs.map((entry) => entry.key).sort())
    })
})

describe('parsePage', () => {
    const pages = pagesFor(schema, true, specs, all)

    it('opens the overview by default', () => {
        expect(parsePage(null, pages)).toBe(OVERVIEW_PAGE)
        expect(parsePage('nonsense', pages)).toBe(OVERVIEW_PAGE)
    })

    it('opens a page by id', () => {
        expect(parsePage('second', pages)).toBe('second')
    })

    it('maps an old section link to the page that holds the section', () => {
        expect(parsePage('ownership', pages)).toBe('second')
    })
})

describe('neighbourPage', () => {
    const pages = pagesFor(schema, true, specs, all)

    it('walks from the overview through the pages and stops at the ends', () => {
        expect(neighbourPage(pages, OVERVIEW_PAGE, 1)).toBe('first')
        expect(neighbourPage(pages, 'first', 1)).toBe('second')
        expect(neighbourPage(pages, 'first', -1)).toBe(OVERVIEW_PAGE)
        expect(neighbourPage(pages, OVERVIEW_PAGE, -1)).toBeNull()
        expect(neighbourPage(pages, 'groups-only', 1)).toBeNull()
    })
})
