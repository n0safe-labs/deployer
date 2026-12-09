'use client'

import type { FeatureFlagEvent } from '@deployer/bff-contracts/modules/flags'
import {
    Badge,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    SkeletonRows,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useFeatureFlagEvents } from '@/domains/flags/hooks'
import { eventActionLabel, valueSummary } from '@/domains/flags/model'

/** The append-only history of the selected flag, readable even after a delete. */
export function FlagAuditPanel({
    flagId,
    flagKey,
}: {
    flagId: string | null
    flagKey: string | null
}) {
    const query = useFeatureFlagEvents(flagId)

    const columns: DataTableColumn<FeatureFlagEvent>[] = [
        {
            id: 'action',
            header: 'Action',
            primary: true,
            cell: (event) => <Badge>{eventActionLabel(event.action)}</Badge>,
        },
        {
            id: 'change',
            header: 'Change',
            hideBelow: 'md',
            cell: (event) => (
                <span className="text-muted-foreground text-sm">
                    {changeSummary(event)}
                </span>
            ),
        },
        {
            id: 'note',
            header: 'Note',
            hideBelow: 'lg',
            cell: (event) => (
                <span className="text-muted-foreground text-sm">
                    {event.note === '' ? '—' : event.note}
                </span>
            ),
        },
        {
            id: 'actor',
            header: 'Actor',
            hideBelow: 'md',
            cell: (event) => (
                <span className="text-muted-foreground text-sm">
                    {event.actorId ?? 'System'}
                </span>
            ),
        },
        {
            id: 'at',
            header: 'When',
            align: 'end',
            cell: (event) => (
                <span className="text-muted-foreground text-sm">
                    <Time value={event.createdAt} />
                </span>
            ),
        },
    ]

    return (
        <Panel
            title="Audit trail"
            description="Every write to the flag, oldest and newest alike. A deleted flag keeps its history."
        >
            {flagId === null ? (
                <p className="text-muted-foreground px-4 py-3 text-sm">
                    Select a flag&apos;s Audit action to read its history.
                </p>
            ) : query.data === undefined ? (
                query.isError ? (
                    <div className="p-4">
                        <ReadError
                            what={`the audit trail of ${flagKey ?? 'this flag'}`}
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    </div>
                ) : (
                    <div className="px-4 py-3">
                        <SkeletonRows rows={3} />
                    </div>
                )
            ) : (
                <DataTable<FeatureFlagEvent>
                    caption={`Audit trail for ${flagKey ?? 'the selected flag'}`}
                    rows={query.data.events}
                    getRowId={(event) => event.id}
                    columns={columns}
                    empty={
                        <EmptyState
                            title="No history yet"
                            hint="The next write to this flag records its first event."
                        />
                    }
                />
            )}
        </Panel>
    )
}

function changeSummary(event: FeatureFlagEvent): string {
    if (event.before === null && event.after === null) return '—'
    if (event.before === null && event.after !== null) {
        return `Created ${valueSummary(event.after.kind, event.after.value)}`
    }
    if (event.before !== null && event.after === null) {
        return `Removed ${valueSummary(event.before.kind, event.before.value)}`
    }
    if (event.before === null || event.after === null) return '—'
    if (event.before.kind !== event.after.kind) {
        return `${event.before.kind} → ${event.after.kind}`
    }
    if (
        JSON.stringify(event.before.value) !== JSON.stringify(event.after.value)
    ) {
        return `${valueSummary(event.before.kind, event.before.value, 40)} → ${valueSummary(event.after.kind, event.after.value, 40)}`
    }
    if (event.before.rolloutPercentage !== event.after.rolloutPercentage) {
        return `${String(event.before.rolloutPercentage)}% → ${String(event.after.rolloutPercentage)}%`
    }
    if (event.before.enabled !== event.after.enabled) {
        return event.after.enabled ? 'Disabled → enabled' : 'Enabled → disabled'
    }
    if (
        event.before.scopeKind !== event.after.scopeKind ||
        event.before.scopeRef !== event.after.scopeRef
    ) {
        return `${event.before.scopeKind} → ${event.after.scopeKind}`
    }
    return 'Metadata changed'
}
