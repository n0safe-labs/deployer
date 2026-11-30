'use client'

import { ExternalLink } from 'lucide-react'
import { useState } from 'react'

import { AppLink } from '@/lib/app-link'

import {
    ConfirmDialog,
    CopyButton,
    DataTable,
    Time,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { usePreviewActions } from '../hooks'

import { ExpiryBar, PreviewStatusMark } from './preview-parts'

import type { PreviewRow } from '../mock-data'
import type { ReactNode } from 'react'

export function previewHref(row: Pick<PreviewRow, 'projectId' | 'id'>): string {
    return `/releases/previews/${row.id}`
}

/** The short name of a preview: the first label of its address (`pr-12`). */
export function previewName(row: Pick<PreviewRow, 'host'>): string {
    return row.host.split('.')[0] ?? row.host
}

export function openPreview(row: Pick<PreviewRow, 'url'>): void {
    window.open(row.url, '_blank', 'noopener,noreferrer')
}

/**
 * The one table of previews, used by the project tab, the service tab and Releases. It owns the
 * row actions and their confirmations, so every place behaves the same: extend and destroy are
 * real, redeploy and promote are sample until the backend has them.
 */
export function PreviewsTable({
    rows,
    now,
    caption,
    showService = true,
    showProject = false,
    loading,
    error,
    notChecked,
    empty,
    toolbar,
}: {
    rows: readonly PreviewRow[]
    now: number
    caption: string
    showService?: boolean
    showProject?: boolean
    loading?: boolean
    error?: ReactNode
    notChecked?: ReactNode
    empty: ReactNode
    toolbar?: ReactNode
}) {
    const actions = usePreviewActions()
    const [destroyTarget, setDestroyTarget] = useState<PreviewRow | null>(null)
    const [promoteTarget, setPromoteTarget] = useState<PreviewRow | null>(null)

    const columns: DataTableColumn<PreviewRow>[] = [
        {
            id: 'name',
            header: 'Preview',
            primary: true,
            cell: (row) => (
                <AppLink href={previewHref(row)} className="hover:underline">
                    {previewName(row)}
                </AppLink>
            ),
        },
        ...(showProject
            ? [
                  {
                      id: 'project',
                      header: 'Project',
                      hideBelow: 'md' as const,
                      cell: (row: PreviewRow) => (
                          <AppLink
                              href={`/releases/previews`}
                              className="hover:underline"
                          >
                              {row.projectName ?? 'Project'}
                          </AppLink>
                      ),
                  },
              ]
            : []),
        {
            id: 'branch',
            header: 'Branch',
            hideBelow: 'md',
            cell: (row) =>
                row.branch === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span className="block max-w-40 truncate" title={row.branch}>
                        {row.branch}
                    </span>
                ),
        },
        {
            id: 'pr',
            header: 'Pull request',
            hideBelow: 'md',
            cell: (row) =>
                row.prNumber === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : row.prUrl === null ? (
                    `#${String(row.prNumber)}`
                ) : (
                    <a
                        href={row.prUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:underline"
                        aria-label={`Pull request ${String(row.prNumber)}, opens in a new tab`}
                    >
                        #{row.prNumber}
                    </a>
                ),
        },
        ...(showService
            ? [
                  {
                      id: 'service',
                      header: 'Service',
                      hideBelow: 'sm' as const,
                      cell: (row: PreviewRow) => row.serviceName,
                  },
              ]
            : []),
        {
            id: 'status',
            header: 'Status',
            cell: (row) => <PreviewStatusMark row={row} />,
        },
        {
            id: 'url',
            header: 'Address',
            hideBelow: 'lg',
            cell: (row) => (
                <div className="flex items-center gap-1">
                    <a
                        href={row.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-56 items-center gap-1 hover:underline"
                        aria-label={`Open ${row.host} in a new tab`}
                    >
                        <span className="truncate">{row.host}</span>
                        <ExternalLink aria-hidden className="size-3.5 shrink-0" />
                    </a>
                    <CopyButton value={row.url} label={`address of ${row.host}`} />
                </div>
            ),
        },
        {
            id: 'expires',
            header: 'Expires in',
            hideBelow: 'sm',
            cell: (row) => <ExpiryBar row={row} now={now} />,
        },
        {
            id: 'created',
            header: 'Created',
            align: 'end',
            hideBelow: 'lg',
            cell: (row) => <Time value={row.createdAt} />,
        },
    ]

    const rowActions = (row: PreviewRow): ActionMenuItem[] => {
        const expired = row.status === 'expired'
        return [
            { label: 'View details', href: previewHref(row) },
            { label: 'Open preview', disabled: expired, onSelect: () => { openPreview(row) } },
            ...(row.releaseId === null
                ? []
                : [{ label: 'Open release', href: `/releases/${row.releaseId}` }]),
            { label: 'Extend by 24 hours', disabled: expired && row.mocked, onSelect: () => { actions.extend(row, 24) } },
            { label: 'Extend by 7 days', disabled: expired && row.mocked, onSelect: () => { actions.extend(row, 24 * 7) } },
            { label: 'Redeploy', disabled: expired || row.status === 'building', onSelect: () => { actions.redeploy(row) } },
            { label: 'Promote to production', disabled: row.status !== 'live', onSelect: () => { setPromoteTarget(row) } },
            { label: 'Destroy preview', tone: 'danger', separatorBefore: true, onSelect: () => { setDestroyTarget(row) } },
        ]
    }

    return (
        <>
            <DataTable
                caption={caption}
                rows={rows}
                getRowId={(row) => row.id}
                columns={columns}
                minWidth={560}
                loading={loading ?? false}
                error={error}
                notChecked={notChecked}
                empty={empty}
                toolbar={toolbar}
                rowActions={rowActions}
                rowActionsLabel={(row) => `Actions for ${row.host}`}
                link={AppLink}
            />

            <ConfirmDialog
                open={destroyTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setDestroyTarget(null)
                }}
                title={`Destroy preview ${destroyTarget?.host ?? ''}?`}
                consequence="Its address, DNS record and running resources are removed now. This cannot be undone; open the pull request again, or create a preview by hand, to get a new one."
                confirmLabel="Destroy preview"
                destructive
                onConfirm={() =>
                    destroyTarget === null
                        ? undefined
                        : actions.destroy(destroyTarget).then(() => {
                              setDestroyTarget(null)
                          })
                }
                pending={actions.destroying}
            />

            <ConfirmDialog
                open={promoteTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setPromoteTarget(null)
                }}
                title={`Promote ${promoteTarget?.serviceName ?? 'service'} to production?`}
                consequence={`Production will run commit ${promoteTarget?.commit ?? ''} from ${promoteTarget?.branch ?? 'this preview'}. The current production release stays available to roll back to.`}
                confirmLabel="Promote to production"
                onConfirm={() =>
                    promoteTarget === null
                        ? undefined
                        : actions.promote(promoteTarget).then(() => {
                              setPromoteTarget(null)
                          })
                }
                pending={actions.promoting}
            />
        </>
    )
}
