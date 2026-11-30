import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'

interface Row {
    id: string
    name: string
    status: string
    owner: string
}

const rows: Row[] = [
    { id: 'a', name: 'api', status: 'live', owner: 'ana' },
    { id: 'b', name: 'web', status: 'idle', owner: 'bo' },
]

const columns: DataTableColumn<Row>[] = [
    {
        id: 'name',
        header: 'Name',
        priority: 1,
        sortKey: 'name',
        cell: (row) => row.name,
    },
    {
        id: 'status',
        header: 'Status',
        priority: 2,
        cell: (row) => row.status,
    },
    {
        id: 'owner',
        header: 'Owner',
        priority: 3,
        cell: (row) => row.owner,
    },
]

describe('DataTableShell', () => {
    it('labels the table and every column', () => {
        render(
            <DataTableShell
                label="Services"
                rows={rows}
                columns={columns}
                rowKey={(row) => row.id}
                empty={null}
            />
        )

        expect(
            screen.getByRole('region', { name: /Services/ })
        ).toHaveAttribute('tabindex', '0')
        expect(screen.getByText('Services')).toHaveClass('sr-only')
        for (const head of screen.getAllByRole('columnheader')) {
            expect(head).toHaveAttribute('scope', 'col')
        }
    })

    it('marks the sorted column with aria-sort and toggles on click', () => {
        const onSortChange = vi.fn()
        render(
            <DataTableShell
                label="Services"
                rows={rows}
                columns={columns}
                rowKey={(row) => row.id}
                sort={{ key: 'name', dir: 'asc' }}
                onSortChange={onSortChange}
                empty={null}
            />
        )

        const nameHead = screen.getByRole('columnheader', { name: /Name/ })
        expect(nameHead).toHaveAttribute('aria-sort', 'ascending')
        expect(
            screen.getByRole('columnheader', { name: /Status/ })
        ).not.toHaveAttribute('aria-sort')

        fireEvent.click(screen.getByRole('button', { name: /Name/ }))
        expect(onSortChange).toHaveBeenCalledWith({ key: 'name', dir: 'desc' })
    })

    it('caps columns to the priority budget', () => {
        const wide = Array.from({ length: 9 }, (_, index) => ({
            id: `c${String(index)}`,
            header: `C${String(index)}`,
            priority: index + 1,
            cell: () => 'x',
        })) satisfies DataTableColumn<Row>[]

        render(
            <DataTableShell
                label="Wide"
                rows={rows}
                columns={wide}
                rowKey={(row) => row.id}
                empty={null}
            />
        )

        expect(screen.getAllByRole('columnheader')).toHaveLength(7)
    })

    it('only marks a row selected once selection is enabled', () => {
        const { rerender } = render(
            <DataTableShell
                label="Services"
                rows={rows}
                columns={columns}
                rowKey={(row) => row.id}
                empty={null}
            />
        )
        expect(rows.length).toBe(2)
        const firstRow = screen.getAllByRole('row')
        const bodyRow = firstRow[1]
        if (!bodyRow) throw new Error('expected a body row')
        expect(bodyRow).not.toHaveAttribute('data-state')

        rerender(
            <DataTableShell
                label="Services"
                rows={rows}
                columns={columns}
                rowKey={(row) => row.id}
                selection={{
                    selected: new Set(['a']),
                    onChange: () => {},
                    rowLabel: (row) => row.name,
                }}
                empty={null}
            />
        )
        expect(
            screen.getByRole('checkbox', { name: 'Select api' })
        ).toBeChecked()
        const selectedRow = screen.getAllByRole('row')[1]
        if (!selectedRow) throw new Error('expected a body row')
        // `aria-selected` is invalid on a row in a plain table; data-state is
        // the marker, and the checkbox carries the announced state.
        expect(selectedRow).toHaveAttribute('data-state', 'selected')
        expect(selectedRow).not.toHaveAttribute('aria-selected')
    })

    it('moves a row cursor with j/k and toggles selection with x', () => {
        const onChange = vi.fn<(next: ReadonlySet<string>) => void>()
        render(
            <DataTableShell
                label="Services"
                rows={rows}
                columns={columns}
                rowKey={(row) => row.id}
                selection={{
                    selected: new Set(),
                    onChange,
                }}
                empty={null}
            />
        )

        const region = screen.getByRole('region', { name: /Services/ })
        const bodyRows = screen.getAllByRole('row').slice(1)

        fireEvent.keyDown(region, { key: 'j' })
        expect(bodyRows[0]).toHaveAttribute('data-cursor')
        fireEvent.keyDown(region, { key: 'j' })
        expect(bodyRows[1]).toHaveAttribute('data-cursor')
        fireEvent.keyDown(region, { key: 'k' })
        expect(bodyRows[0]).toHaveAttribute('data-cursor')
        expect(bodyRows[1]).not.toHaveAttribute('data-cursor')

        fireEvent.keyDown(region, { key: 'x' })
        expect(onChange).toHaveBeenCalledTimes(1)
        expect(onChange.mock.calls[0]?.[0]?.has('a')).toBe(true)
    })

    it('renders the offset pager from total, not from rows', () => {
        render(
            <DataTableShell
                label="Services"
                rows={rows}
                columns={columns}
                rowKey={(row) => row.id}
                pager={{
                    page: 1,
                    pageSize: 20,
                    total: 1284,
                    onPageChange: () => {},
                }}
                empty={null}
            />
        )

        expect(screen.getByText(/1–20 of 1\s284/)).toBeInTheDocument()
        expect(
            screen.getByRole('button', { name: 'Previous page' })
        ).toBeDisabled()
    })

    it('keeps the header when there are no rows', () => {
        render(
            <DataTableShell
                label="Services"
                rows={[]}
                columns={columns}
                rowKey={(row) => row.id}
                empty={<p>No services yet</p>}
            />
        )

        expect(
            screen.getByRole('columnheader', { name: /Name/ })
        ).toBeInTheDocument()
        expect(screen.getByText('No services yet')).toBeInTheDocument()
    })

    it('sets density on the shell', () => {
        const { container } = render(
            <DataTableShell
                label="Services"
                rows={rows}
                columns={columns}
                rowKey={(row) => row.id}
                density="default"
                empty={null}
            />
        )

        expect(container.firstElementChild).toHaveAttribute(
            'data-density',
            'default'
        )
    })

    it('renders a card per row for a mobile family', () => {
        const { container } = render(
            <DataTableShell
                label="Services"
                rows={rows}
                columns={columns}
                rowKey={(row) => row.id}
                mobileFamily="A"
                empty={null}
            />
        )

        expect(container.querySelectorAll('article')).toHaveLength(2)
    })

    it('marks rows stale when a refetch fails instead of hiding the failure', () => {
        render(
            <DataTableShell
                label="Services"
                rows={rows}
                columns={columns}
                rowKey={(row) => row.id}
                error={new Error('failed to fetch')}
                onRetry={() => {}}
                empty={null}
            />
        )

        // The rows are still the newest successful read — kept, and labelled.
        expect(screen.getByText('api')).toBeInTheDocument()
        expect(screen.getByText(/refresh failed/i)).toBeInTheDocument()
        // One alert per surface: a stale table is a condition, not an alert.
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('renders a blocked sentence on a first-load failure without an alert', () => {
        render(
            <DataTableShell
                label="Services"
                rows={[]}
                columns={columns}
                rowKey={(row) => row.id}
                error={new Error('Unexpected token <')}
                onRetry={() => {}}
                empty={null}
            />
        )

        expect(screen.getByText(/failed to load/i)).toBeInTheDocument()
        expect(screen.queryByText(/Unexpected token/)).toBeNull()
        expect(screen.queryByRole('alert')).toBeNull()
        expect(
            screen.getAllByRole('button', { name: /try again/i }).length
        ).toBeGreaterThan(0)
    })

    it('mounts a window over a long list but keeps every row selectable', () => {
        const long: Row[] = Array.from({ length: 400 }, (_, index) => ({
            id: `row-${String(index)}`,
            name: `row ${String(index)}`,
            status: 'live',
            owner: 'ana',
        }))
        const onChange = vi.fn<(next: ReadonlySet<string>) => void>()
        render(
            <DataTableShell
                label="Events"
                rows={long}
                columns={columns}
                rowKey={(row) => row.id}
                selection={{ selected: new Set(), onChange }}
                empty={null}
            />
        )

        // The window mounts a slice, not 400 rows: the spacers keep the height.
        const mounted = screen.getAllByRole('row').length - 1
        expect(mounted).toBeGreaterThan(0)
        expect(mounted).toBeLessThan(long.length)
        expect(screen.getByText('row 0')).toBeInTheDocument()

        // Select-all is a fact about the set, never about what is mounted.
        fireEvent.click(
            screen.getByRole('checkbox', { name: /select all events/i })
        )
        expect(onChange.mock.calls[0]?.[0]?.size).toBe(long.length)
    })
})
