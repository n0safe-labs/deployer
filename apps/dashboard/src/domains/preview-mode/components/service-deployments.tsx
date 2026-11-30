'use client'

import { AppLink } from '@/lib/app-link'

import { Button, DataTable, EmptyState, StatusMark, Time, type DataTableColumn } from '@deployer/ui/dashboard'

import { previewsOf } from '../plan'

import { envName, STATUS_WORDS } from './labels'

import type { PreviewDeployment, PreviewState } from '../types'

/** The previews that exist now for this service, and the way to the project-wide list. */
export function ServiceDeployments({ state, serviceId, serviceName, projectId }: { state: PreviewState; serviceId: string; serviceName: string; projectId: string }) {
    const rows = previewsOf(state, serviceId)
    const columns: DataTableColumn<PreviewDeployment>[] = [
        {
            id: 'change',
            header: 'Change',
            primary: true,
            cell: (row) => (row.ref.prNumber === null ? row.ref.branch : `#${String(row.ref.prNumber)} ${row.ref.title}`),
        },
        {
            id: 'status',
            header: 'Status',
            cell: (row) => {
                const words = STATUS_WORDS[row.status]
                return <StatusMark tone={words.tone} word={words.word} />
            },
        },
        { id: 'baseline', header: 'Cut from', hideBelow: 'md', cell: (row) => envName(state.environments, row.baselineEnvironmentId) },
        { id: 'url', header: 'Address', hideBelow: 'lg', cell: (row) => (row.url === null ? '—' : <span className="font-mono text-sm break-all">{row.url}</span>) },
        { id: 'updated', header: 'Updated', align: 'end', hideBelow: 'sm', cell: (row) => <Time value={row.updatedAt} /> },
        { id: 'expires', header: 'Ends', align: 'end', hideBelow: 'md', cell: (row) => (row.expiresAt === null ? 'When the pull request ends' : <Time value={row.expiresAt} />) },
    ]
    return (
        <div className="space-y-3">
            <DataTable
                caption={`Previews of ${serviceName}`}
                columns={columns}
                rows={rows}
                getRowId={(row) => row.id}
                empty={<EmptyState title={`No preview of ${serviceName} yet`} hint="Turn preview mode on and open a pull request, or try one in “Try a pull request”." />}
            />
            <Button asChild variant="secondary">
                <AppLink href={`/releases/previews`}>See every preview of this project</AppLink>
            </Button>
        </div>
    )
}
