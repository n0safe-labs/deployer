'use client'

import type { PreviewOperatorAction } from '@deployer/bff-contracts/modules/previews'
import {
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { previewCopy } from '../copy'
import { usePreviewActions } from '../pr-previews/hooks'
import {
    actionRefusalLabel,
    previewOperatorActionLabel,
    previewOperatorOutcomeLabel,
    previewOperatorOutcomeTone,
} from '../pr-previews/model'

/** The recorded operator-action ledger for one preview. */
export function PreviewActionHistoryPanel({
    previewId,
}: {
    previewId: string
}) {
    const query = usePreviewActions(previewId, { limit: 50, offset: 0 })
    const rows = query.data?.actions ?? []
    const columns: DataTableColumn<PreviewOperatorAction>[] = [
        {
            id: 'createdAt',
            header: previewCopy.actions.historyColumns.time,
            cell: (row) => <Time value={row.createdAt} />,
        },
        {
            id: 'action',
            header: previewCopy.actions.historyColumns.action,
            cell: (row) => previewOperatorActionLabel(row.action),
        },
        {
            id: 'actor',
            header: previewCopy.actions.historyColumns.actor,
            cell: (row) => (
                <span className="font-mono text-xs">{row.actorId}</span>
            ),
        },
        {
            id: 'outcome',
            header: previewCopy.actions.historyColumns.outcome,
            cell: (row) => (
                <StatusMark
                    tone={previewOperatorOutcomeTone(row.outcome)}
                    word={previewOperatorOutcomeLabel(row.outcome)}
                />
            ),
        },
        {
            id: 'reason',
            header: previewCopy.actions.historyColumns.reason,
            cell: (row) => actionRefusalLabel(row.reason) ?? row.reason ?? '',
        },
    ]

    return (
        <Panel
            title={previewCopy.actions.historyTitle}
            description={previewCopy.actions.historyDescription}
        >
            <DataTable
                caption={previewCopy.actions.historyCaption}
                rows={rows}
                getRowId={(row) => row.id}
                columns={columns}
                loading={query.isPending}
                maxHeight="none"
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what={previewCopy.actions.historyWhat}
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={previewCopy.actions.historyEmptyTitle}
                        hint={previewCopy.actions.historyEmptyHint}
                    />
                }
            />
        </Panel>
    )
}
