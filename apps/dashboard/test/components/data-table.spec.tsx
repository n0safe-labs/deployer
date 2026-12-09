import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import {
    DataTable,
    DeploymentStatusMark,
    Duration,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

interface ReleaseRow {
    id: string
    service: string
    environment: string
    status: 'success' | 'failed'
    durationMs: number
}

const rows: ReleaseRow[] = [
    {
        id: 'rel-1',
        service: 'api-gateway',
        environment: 'production',
        status: 'success',
        durationMs: 42_000,
    },
    {
        id: 'rel-2',
        service: 'worker',
        environment: 'staging',
        status: 'failed',
        durationMs: 7_000,
    },
]

const columns: DataTableColumn<ReleaseRow>[] = [
    {
        id: 'service',
        header: 'Deployment',
        primary: true,
        cell: (row) => <a href={`/releases/${row.id}`}>{row.service}</a>,
    },
    {
        id: 'environment',
        header: 'Environment',
        cell: (row) => <span>{row.environment}</span>,
    },
    {
        id: 'status',
        header: 'Status',
        cell: (row) => <DeploymentStatusMark status={row.status} />,
    },
    {
        id: 'duration',
        header: 'Took',
        align: 'end',
        cell: (row) => <Duration ms={row.durationMs} />,
    },
]

describe('data table', () => {
    it('renders the semantic table the release ledger uses', () => {
        render(
            <DataTable
                caption="Deployments"
                rows={rows}
                getRowId={(row) => row.id}
                columns={columns}
            />
        )

        const table = screen.getByRole('table', { name: 'Deployments' })
        expect(table).not.toBeNull()
        expect(
            screen.getByRole('columnheader', { name: 'Deployment' })
        ).not.toBeNull()
        expect(
            screen
                .getByRole('link', { name: 'api-gateway' })
                .getAttribute('href')
        ).toBe('/releases/rel-1')
        expect(screen.getByRole('link', { name: 'worker' })).not.toBeNull()
        expect(screen.getByText('production')).not.toBeNull()
        expect(screen.getByText('staging')).not.toBeNull()
        expect(screen.getByText('42 s')).not.toBeNull()
    })

    it('shows the empty state instead of an empty table body', () => {
        render(
            <DataTable
                caption="Deployments"
                rows={[]}
                getRowId={(row: ReleaseRow) => row.id}
                columns={columns}
                empty={<p>No deployments yet</p>}
            />
        )
        expect(screen.getByText('No deployments yet')).not.toBeNull()
    })
})
