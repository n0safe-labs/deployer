import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    activeFiltersOf,
    defineViews,
    listQuerySchema,
    type ListQuery,
} from '@/lib/query'

import { FilterBar, SEARCH_DEBOUNCE_MS } from '../FilterBar'
import { SavedViewPicker } from '../SavedViewPicker'

const VIEWS = defineViews(
    [
        {
            slug: 'failed-7d',
            label: 'Failed, 7 days',
            params: { status: 'failed', from: '-7d' },
        },
        { slug: 'mine', label: 'Mine', params: { service: '@mine' } },
    ],
    ['failed-7d']
)

function makeQuery(overrides: Partial<ListQuery> = {}) {
    const params = listQuerySchema.parse(overrides)
    const set = vi.fn<(patch: Partial<ListQuery>) => void>()
    return {
        params,
        set,
        clearFilters: vi.fn(),
        activeFilters: activeFiltersOf(params),
    }
}

afterEach(() => {
    vi.useRealTimers()
})

describe('SavedViewPicker', () => {
    it('reads a pasted ?view= and writes nothing on mount', () => {
        const onChange = vi.fn()
        render(
            <SavedViewPicker
                registry={VIEWS}
                value="failed-7d"
                onChange={onChange}
            />
        )

        expect(screen.getByLabelText('Saved view')).toHaveValue('failed-7d')
        expect(onChange).not.toHaveBeenCalled()
    })

    it('names an unknown slug instead of silently dropping it', () => {
        render(
            <SavedViewPicker
                registry={VIEWS}
                value="ghost"
                onChange={vi.fn()}
            />
        )
        expect(
            screen.getByRole('option', { name: 'View “ghost” not found' })
        ).toBeInTheDocument()
    })

    it('writes the chosen slug', () => {
        const onChange = vi.fn()
        render(
            <SavedViewPicker registry={VIEWS} value="" onChange={onChange} />
        )
        fireEvent.change(screen.getByLabelText('Saved view'), {
            target: { value: 'mine' },
        })
        expect(onChange).toHaveBeenCalledWith('mine')
    })
})

describe('FilterBar', () => {
    it('clears filters through clearFilters, never by rewriting sort', () => {
        const query = makeQuery({
            q: 'api',
            status: 'failed',
            sort: 'name.desc',
        })
        render(<FilterBar query={query} searchPlaceholder="Search runs" />)

        fireEvent.click(screen.getByText('Clear all'))

        expect(query.clearFilters).toHaveBeenCalledTimes(1)
        expect(query.set).not.toHaveBeenCalled()
    })

    it('removes one filter and leaves the others alone', () => {
        const query = makeQuery({ q: 'api', status: 'failed' })
        render(<FilterBar query={query} searchPlaceholder="Search runs" />)

        fireEvent.click(screen.getByLabelText('Remove filter Status: failed'))

        expect(query.set).toHaveBeenCalledWith({ status: '' })
        expect(query.set).toHaveBeenCalledTimes(1)
        expect(screen.getByText('api')).toBeInTheDocument()
    })

    it('waits 300 ms before writing the search term', () => {
        vi.useFakeTimers()
        const query = makeQuery()
        render(<FilterBar query={query} searchPlaceholder="Search runs" />)

        fireEvent.change(screen.getByLabelText('Search runs'), {
            target: { value: 'api' },
        })
        act(() => {
            vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1)
        })
        expect(query.set).not.toHaveBeenCalled()

        act(() => {
            vi.advanceTimersByTime(1)
        })
        expect(query.set).toHaveBeenCalledWith({ q: 'api' })
    })

    it('writes sort as one key and the view as a slug', () => {
        const query = makeQuery()
        render(
            <FilterBar
                query={query}
                searchPlaceholder="Search runs"
                sortOptions={[
                    { value: '', label: 'Newest' },
                    { value: 'name.desc', label: 'Name (Z–A)' },
                ]}
                views={VIEWS}
            />
        )

        fireEvent.change(screen.getByLabelText('Sort'), {
            target: { value: 'name.desc' },
        })
        expect(query.set).toHaveBeenCalledWith({ sort: 'name.desc' })

        fireEvent.change(screen.getByLabelText('Saved view'), {
            target: { value: 'mine' },
        })
        expect(query.set).toHaveBeenCalledWith({ view: 'mine' })
    })
})
