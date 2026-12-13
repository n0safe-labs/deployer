'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { AlertMaintenanceWindow } from '@deployer/bff-contracts/modules/alerts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    useDeleteMaintenance,
    useMaintenanceWindows,
} from './maintenance-hooks'
import { MaintenanceSheet } from './maintenance-sheet'

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

function scopeWords(window: AlertMaintenanceWindow): string {
    switch (window.scope) {
        case 'platform':
            return 'Platform'
        case 'project':
            return `Project ${window.projectId ?? '—'}`
        case 'service':
            return `Service ${window.serviceId ?? '—'}`
        case 'node':
            return `Node ${window.nodeId ?? '—'}`
    }
}

function scheduleWords(window: AlertMaintenanceWindow): string {
    if (window.scheduleKind === 'one_off') {
        return window.startsAt === null
            ? 'One-off'
            : `One-off from ${new Date(window.startsAt).toLocaleString()}`
    }
    const days =
        window.days.length === 0
            ? 'Every day'
            : window.days.map((day) => WEEKDAY_NAMES[day] ?? '?').join(', ')
    return `${days} ${window.from}–${window.to} (${window.timezone})`
}

function effectWords(window: AlertMaintenanceWindow): string {
    const alerts = window.suppressNotifications ? 'silences alerts' : null
    const releases =
        window.deploymentAction === 'allow'
            ? null
            : window.deploymentAction === 'block'
              ? 'blocks releases'
              : 'queues releases'
    return [alerts, releases].filter(Boolean).join(', ') || 'No effect'
}

/**
 * Alerts → Maintenance windows.
 *
 * The active/until answer comes from the server's evaluation of the same pure rules
 * the dispatcher uses, so the panel never guesses that a row "should" be active.
 */
export function MaintenancePanel() {
    const query = useMaintenanceWindows()
    const data = query.data
    const [sheet, setSheet] = useState<AlertMaintenanceWindow | null | 'new'>(
        null
    )
    const [doomed, setDoomed] = useState<AlertMaintenanceWindow | null>(null)
    const remove = useDeleteMaintenance(() => {
        setDoomed(null)
    })

    return (
        <Panel
            title="Maintenance windows"
            description="Scheduled silence, and release holds that use the same window. The dispatcher and the release policy read one row; neither can disagree with the other."
            meta={
                data === undefined
                    ? undefined
                    : `${String(data.activeCount)} active · ${String(data.suppressingCount)} silencing`
            }
            actions={
                <>
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={() => void query.refetch()}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                    <Button
                        variant="primary"
                        onClick={() => {
                            setSheet('new')
                        }}
                    >
                        <Plus aria-hidden />
                        Add window
                    </Button>
                </>
            }
        >
            {query.isError && data === undefined ? (
                <div className="p-4">
                    <ReadError
                        what="maintenance windows"
                        onRetry={() => void query.refetch()}
                    />
                </div>
            ) : query.isPending && data === undefined ? (
                <div className="p-4">
                    <SkeletonRows rows={3} />
                </div>
            ) : (
                <DataTable
                    caption="Maintenance windows"
                    rows={data?.windows ?? []}
                    getRowId={(row) => row.id}
                    columns={[
                        {
                            id: 'name',
                            header: 'Window',
                            primary: true,
                            cell: (row) => (
                                <span className="flex flex-col">
                                    <span className="font-medium">
                                        {row.name}
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        {scopeWords(row)}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'schedule',
                            header: 'Schedule',
                            hideBelow: 'md',
                            cell: (row) => scheduleWords(row),
                        },
                        {
                            id: 'effect',
                            header: 'Effect',
                            hideBelow: 'lg',
                            cell: (row) => effectWords(row),
                        },
                        {
                            id: 'state',
                            header: 'State',
                            cell: (row) =>
                                !row.enabled ? (
                                    <StatusMark tone="idle" word="Disabled" />
                                ) : row.active ? (
                                    <span className="flex flex-col gap-1">
                                        <StatusMark
                                            tone={
                                                row.deploymentAction === 'block'
                                                    ? 'fault'
                                                    : 'live'
                                            }
                                            word={
                                                row.deploymentAction === 'block'
                                                    ? 'Blocking'
                                                    : 'Active'
                                            }
                                        />
                                        {row.until === null ? null : (
                                            <span className="text-muted-foreground text-xs">
                                                until <Time value={row.until} />
                                            </span>
                                        )}
                                    </span>
                                ) : (
                                    <StatusMark tone="idle" word="Scheduled" />
                                ),
                        },
                    ]}
                    rowActions={(row) => [
                        {
                            label: 'Edit window',
                            onSelect: () => {
                                setSheet(row)
                            },
                        },
                        {
                            label: 'Delete window',
                            tone: 'danger',
                            separatorBefore: true,
                            onSelect: () => {
                                setDoomed(row)
                            },
                        },
                    ]}
                    rowActionsLabel={(row) => `Actions for ${row.name}`}
                    empty={
                        <EmptyState
                            title="No maintenance window"
                            hint="A window is a scheduled silence: a migration, a provider outage, or a release blackout that the dispatcher and the release policy both honour."
                            action={
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setSheet('new')
                                    }}
                                >
                                    Add window
                                </Button>
                            }
                        />
                    }
                />
            )}

            {sheet === null ? null : (
                <MaintenanceSheet
                    window={sheet === 'new' ? null : sheet}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            )}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={
                    doomed === null
                        ? 'Delete this window?'
                        : `Delete ${doomed.name}?`
                }
                consequence="The schedule stops suppressing alerts and holding releases the next time either reader evaluates it. History is kept in the audit log."
                confirmLabel="Delete window"
                pending={remove.isPending}
                onConfirm={async () => {
                    if (doomed !== null) await remove.mutateAsync(doomed.id)
                }}
            />
        </Panel>
    )
}
