'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    AlertRulesOverview,
    AlertSilence,
} from '@deployer/bff-contracts/modules/alerts'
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

import { useDeleteAlertSilence } from '../alert-control-hooks'
import { silenceTargetWords } from '../alert-words'
import { AlertSilenceSheet } from './silence-sheet'

/**
 * Alerts → Silences.
 *
 * A silence is shown with the same evaluation the dispatcher runs: an active row
 * is one that is suppressing delivery right now, and its end is the instant the
 * quiet lifts.
 */
export function AlertSilencePanel({
    overview,
    pending,
    error,
    onRetry,
}: {
    overview: AlertRulesOverview | undefined
    pending: boolean
    error: boolean
    onRetry: () => void
}) {
    const [sheet, setSheet] = useState<AlertSilence | null | 'new'>(null)
    const [doomed, setDoomed] = useState<AlertSilence | null>(null)
    const remove = useDeleteAlertSilence(() => {
        setDoomed(null)
    })
    const now = overview === undefined ? 0 : Date.parse(overview.generatedAt)

    return (
        <Panel
            title="Silences"
            description="A bounded, explicit stop for one rule, service, project or label. Unlike a maintenance window it is not a schedule: it is the answer to “we are working on it right now”."
            meta={
                overview === undefined
                    ? undefined
                    : `${String(overview.activeSilenceCount)} active · ${String(
                          overview.silences.length
                      )} total`
            }
            actions={
                <>
                    <Button
                        variant="secondary"
                        loading={pending}
                        onClick={onRetry}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                    <Button
                        variant="primary"
                        onClick={() => {
                            setSheet('new')
                        }}
                        disabled={overview === undefined}
                    >
                        <Plus aria-hidden />
                        Add silence
                    </Button>
                </>
            }
        >
            {error && overview === undefined ? (
                <div className="p-4">
                    <ReadError what="silences" onRetry={onRetry} />
                </div>
            ) : pending && overview === undefined ? (
                <div className="p-4">
                    <SkeletonRows rows={3} />
                </div>
            ) : (
                <DataTable
                    caption="Ad-hoc silences"
                    rows={overview?.silences ?? []}
                    getRowId={(row) => row.id}
                    columns={[
                        {
                            id: 'name',
                            header: 'Silence',
                            primary: true,
                            cell: (row) => (
                                <span className="flex flex-col">
                                    <span className="font-medium">
                                        {row.name}
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        {silenceTargetWords(row)}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'window',
                            header: 'Window',
                            hideBelow: 'md',
                            cell: (row) => (
                                <span className="flex flex-col gap-1 text-sm">
                                    <span>
                                        from <Time value={row.startsAt} />
                                    </span>
                                    <span>
                                        to <Time value={row.endsAt} />
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'reason',
                            header: 'Reason',
                            hideBelow: 'lg',
                            cell: (row) => row.reason,
                        },
                        {
                            id: 'state',
                            header: 'State',
                            cell: (row) =>
                                row.active ? (
                                    <span className="flex flex-col gap-1">
                                        <StatusMark
                                            tone="fault"
                                            word="Silencing"
                                        />
                                        <span className="text-muted-foreground text-xs">
                                            until <Time value={row.until} />
                                        </span>
                                    </span>
                                ) : Date.parse(row.endsAt) <= now ? (
                                    <StatusMark tone="idle" word="Expired" />
                                ) : (
                                    <StatusMark tone="live" word="Scheduled" />
                                ),
                        },
                    ]}
                    rowActions={(row) => [
                        {
                            label: 'Edit silence',
                            onSelect: () => {
                                setSheet(row)
                            },
                        },
                        {
                            label: 'Delete silence',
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
                            title="No silence"
                            hint="Use a silence for a short, explicit pause. Use a maintenance window for a schedule the platform plans around."
                            action={
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setSheet('new')
                                    }}
                                    disabled={overview === undefined}
                                >
                                    Add silence
                                </Button>
                            }
                        />
                    }
                />
            )}

            {sheet === null || overview === undefined ? null : (
                <AlertSilenceSheet
                    silence={sheet === 'new' ? null : sheet}
                    overview={overview}
                    now={overview.generatedAt}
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
                        ? 'Delete this silence?'
                        : `Delete ${doomed.name}?`
                }
                consequence="Matching alerts start delivering again on the next evaluation. The reason stays in the audit log."
                confirmLabel="Delete silence"
                pending={remove.isPending}
                onConfirm={async () => {
                    if (doomed !== null) await remove.mutateAsync(doomed.id)
                }}
            />
        </Panel>
    )
}
