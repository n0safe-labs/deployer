import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DataTable } from '../data/data-table'
import { Pagination } from '../data/pagination'
import { SearchInput } from '../input/search-input'
import { Switch } from '../input/switch'
import { Disclosure } from '../misc/disclosure'
import { normalizeSheetSide, SHEET_SIDE_CLASS } from '../overlay/sheet'
import { Breadcrumbs } from './breadcrumbs'
import { DirProvider, dirForLocale } from './dir-provider'

/**
 * RTL contract for the dashboard primitives.
 *
 * This suite runs under packages/ui's own jsdom vitest config
 * (`vitest.config.mts`, Testing Library) and does real DOM rendering. jsdom has
 * no layout and does not apply Tailwind, so it cannot prove pixels mirror; what
 * it pins is the class contract that makes the browser mirror: logical
 * utilities (`start-`/`end-`/`ps-`/`pe-`/`ms-`/`text-start`/`text-end`) instead
 * of physical ones, and `rtl:rotate-180` on directional icons. The sheet is a
 * Radix portal, so its half is pinned through the exported `SHEET_SIDE_CLASS`
 * map instead of a portal render.
 */

const PHYSICAL = [
    'text-left',
    'text-right',
    'pl-4',
    'pl-8',
    'pl-9',
    'pr-3',
    'pr-9',
    'ml-auto',
    'left-0',
    'right-0',
] as const

function classTokens(element: Element): string[] {
    return (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
}

function expectNoPhysical(element: Element) {
    const tokens = classTokens(element)
    for (const bad of PHYSICAL) {
        expect(tokens, `${bad} in ${element.tagName}`).not.toContain(bad)
    }
}

afterEach(() => {
    cleanup()
    document.documentElement.dir = ''
})

describe('dirForLocale', () => {
    it('maps the shipped catalogue (en, de) to ltr', () => {
        expect(dirForLocale('en')).toBe('ltr')
        expect(dirForLocale('de')).toBe('ltr')
        expect(dirForLocale('en-US')).toBe('ltr')
        expect(dirForLocale('de-AT')).toBe('ltr')
    })

    it('maps ar/he/fa/ur tags (any region, any case) to rtl', () => {
        for (const locale of [
            'ar',
            'ar-EG',
            'he',
            'he_IL',
            'HE',
            'fa',
            'fa-IR',
            'ur',
            'ur-PK',
        ]) {
            expect(dirForLocale(locale), locale).toBe('rtl')
        }
    })

    it('defaults unknown or missing locales to ltr', () => {
        expect(dirForLocale('xx')).toBe('ltr')
        expect(dirForLocale('')).toBe('ltr')
        expect(dirForLocale(null)).toBe('ltr')
        expect(dirForLocale(undefined)).toBe('ltr')
    })
})

describe('DirProvider', () => {
    it('sets document.documentElement.dir from a locale and restores it on unmount', () => {
        document.documentElement.dir = 'ltr'
        const { unmount } = render(
            <DirProvider locale="ar-EG">
                <p>مرحبا</p>
            </DirProvider>
        )
        expect(document.documentElement.dir).toBe('rtl')
        expect(screen.getByText('مرحبا')).toBeTruthy()
        unmount()
        expect(document.documentElement.dir).toBe('ltr')
    })

    it('prefers an explicit dir over locale', () => {
        render(
            <DirProvider dir="ltr" locale="ar">
                <p>x</p>
            </DirProvider>
        )
        expect(document.documentElement.dir).toBe('ltr')
    })

    it('forces nothing when neither dir nor locale is given', () => {
        document.documentElement.dir = 'rtl'
        render(
            <DirProvider>
                <p>x</p>
            </DirProvider>
        )
        expect(document.documentElement.dir).toBe('rtl')
    })
})

describe('sheet side API', () => {
    it('keeps left/right as deprecated aliases for start/end', () => {
        expect(normalizeSheetSide('start')).toBe('start')
        expect(normalizeSheetSide('left')).toBe('start')
        expect(normalizeSheetSide('end')).toBe('end')
        expect(normalizeSheetSide('right')).toBe('end')
        expect(normalizeSheetSide(undefined)).toBe('end')
        expect(normalizeSheetSide(null)).toBe('end')
    })

    it('uses logical inset/border classes with an rtl-flipped slide, never physical edges', () => {
        const start = SHEET_SIDE_CLASS.start.split(/\s+/)
        const end = SHEET_SIDE_CLASS.end.split(/\s+/)
        expect(start).toContain('start-0')
        expect(start).toContain('border-s-0')
        expect(start).toContain('data-[state=open]:slide-in-from-left')
        expect(start).toContain('rtl:data-[state=open]:slide-in-from-right')
        expect(end).toContain('end-0')
        expect(end).toContain('border-e-0')
        expect(end).toContain('data-[state=open]:slide-in-from-right')
        expect(end).toContain('rtl:data-[state=open]:slide-in-from-left')
        for (const tokens of [start, end]) {
            expect(tokens).not.toContain('left-0')
            expect(tokens).not.toContain('right-0')
            expect(tokens).not.toContain('border-l-0')
            expect(tokens).not.toContain('border-r-0')
        }
    })
})

describe('primitives rendered under dir="rtl"', () => {
    it('breadcrumb separator chevron flips in rtl', () => {
        render(
            <div dir="rtl">
                <Breadcrumbs
                    items={[
                        { label: 'Projects', href: '/projects' },
                        { label: 'api' },
                    ]}
                />
            </div>
        )
        const separator = document.querySelector('nav svg')
        expect(separator).not.toBeNull()
        expect(classTokens(separator as Element)).toContain('rtl:rotate-180')
    })

    it('pagination previous/next chevrons flip in rtl', () => {
        render(
            <div dir="rtl">
                <Pagination
                    offset={0}
                    limit={20}
                    total={40}
                    onOffsetChange={vi.fn()}
                />
            </div>
        )
        const previous = screen.getByRole('button', { name: /Previous/ })
        const next = screen.getByRole('button', { name: /Next/ })
        expect(classTokens(previous.querySelector('svg') as Element)).toContain(
            'rtl:rotate-180'
        )
        expect(classTokens(next.querySelector('svg') as Element)).toContain(
            'rtl:rotate-180'
        )
    })

    it('search input anchors its icon and padding logically', () => {
        const { container } = render(
            <div dir="rtl">
                <SearchInput value="api" onValueChange={vi.fn()} />
            </div>
        )
        const icon = container.querySelector('svg')
        expect(icon).not.toBeNull()
        expect(classTokens(icon as Element)).toContain('start-3')
        const input = container.querySelector('input')
        expect(input).not.toBeNull()
        expect(classTokens(input as Element)).toContain('ps-9')
        expect(classTokens(input as Element)).toContain('pe-9')
        const clear = screen.getByRole('button', { name: 'Clear search' })
        expect(classTokens(clear)).toContain('end-1')
    })

    it('disclosure trigger aligns text to the start', () => {
        render(
            <div dir="rtl">
                <Disclosure title="Advanced">body</Disclosure>
            </div>
        )
        const trigger = screen.getByRole('button', { name: /Advanced/ })
        expect(classTokens(trigger)).toContain('text-start')
        expectNoPhysical(trigger)
    })

    it('switch thumb travels the logical direction', () => {
        render(
            <div dir="rtl">
                <Switch
                    aria-label="Enabled"
                    checked
                    onCheckedChange={vi.fn()}
                />
            </div>
        )
        const thumb = screen
            .getByRole('switch', { name: 'Enabled' })
            .querySelector('span')
        expect(thumb).not.toBeNull()
        expect(classTokens(thumb as Element)).toContain(
            'data-[state=checked]:translate-x-4'
        )
        expect(classTokens(thumb as Element)).toContain(
            'rtl:data-[state=checked]:-translate-x-4'
        )
    })

    it('data table aligns start/end logically and sticks the primary column to start', () => {
        interface Row {
            id: string
            name: string
            size: number
        }
        render(
            <div dir="rtl">
                <DataTable<Row>
                    caption="Releases"
                    rows={[{ id: '1', name: 'api', size: 12 }]}
                    getRowId={(row) => row.id}
                    columns={[
                        {
                            id: 'name',
                            header: 'Name',
                            primary: true,
                            cell: (row) => row.name,
                        },
                        {
                            id: 'size',
                            header: 'Size',
                            align: 'end',
                            cell: (row) => String(row.size),
                        },
                    ]}
                />
            </div>
        )
        const table = screen.getByRole('table', { name: 'Releases' })
        expect(classTokens(table)).toContain('text-start')
        expectNoPhysical(table)

        const primaryHead = table.querySelectorAll('th')[0] as Element
        expect(classTokens(primaryHead)).toContain('start-0')
        // The sticky offset itself is the logical inset-inline-start style.
        expect(
            (primaryHead as HTMLElement).style.getPropertyValue(
                'inset-inline-start'
            )
        ).toBe('0px')

        const cells = Array.from(table.querySelectorAll('tbody td'))
        expect(cells[1]).toBeTruthy()
        expect(classTokens(cells[1] as Element)).toContain('text-end')
        for (const head of Array.from(table.querySelectorAll('th'))) {
            expectNoPhysical(head)
        }
        for (const cell of cells) {
            expectNoPhysical(cell as Element)
        }
    })
})
