'use client'

import {
    Button,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useAcks, useAcknowledgeAck } from '../hooks'
import { ackWords } from '../model'

/**
 * Alerts → Acknowledgements.
 *
 * The rows are the route deadlines that are still open. `overdue` is computed by
 * the server from `due_at`; the words here repeat that fact and never invent a
 * deadline. Acknowledging stops the existing on-call escalation for the same
 * resource — it does not start a second worker.
 */
export function AcknowledgementsPanel() {
    const query = useAcks()
    const acknowledge = useAcknowledgeAck()
    const data = query.data
    const acks = data?.acks ?? []

    return (
        <Panel
            title="Acknowledgements"
            description="Deadlines a routing rule opened. Late rows are computed from the deadline, and acknowledging one stops the on-call escalation for that resource."
            meta={
                data === undefined
                    ? undefined
                    : `${String(data.pendingCount)} waiting${
                          data.overdueCount > 0
                              ? ` · ${String(data.overdueCount)} late`
                              : ''
                      }`
            }
        >
            {query.isPending && data === undefined ? (
                <div className="p-4">
                    <SkeletonRows rows={3} />
                </div>
            ) : (
                <DataTable
                    caption="Acknowledgement deadlines"
                    rows={acks}
                    getRowId={(ack) => ack.id}
                    columns={[
                        {
                            id: 'route',
                            header: 'Rule',
                            primary: true,
                            cell: (ack) => (
                                <div className="space-y-0.5">
                                    <span className="font-medium">
                                        {ack.routeName ?? 'Deleted rule'}
                                    </span>
                                    <span className="text-muted-foreground block text-xs">
                                        {ack.escalationPolicyName ??
                                            'No escalation policy'}
                                    </span>
                                </div>
                            ),
                        },
                        {
                            id: 'resource',
                            header: 'Resource',
                            cell: (ack) => (
                                <span className="block break-all font-mono text-xs">
                                    {ack.resourceKey}
                                </span>
                            ),
                        },
                        {
                            id: 'due',
                            header: 'Due',
                            hideBelow: 'sm',
                            cell: (ack) => <Time value={ack.dueAt} />,
                        },
                        {
                            id: 'state',
                            header: 'State',
                            cell: (ack) => (
                                <StatusMark
                                    tone={ack.overdue ? 'fault' : 'idle'}
                                    word={ackWords(ack)}
                                />
                            ),
                        },
                        {
                            id: 'action',
                            header: 'Action',
                            cell: (ack) => (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={
                                        acknowledge.isPending &&
                                        acknowledge.variables.params.id ===
                                            ack.id
                                    }
                                    onClick={() => {
                                        acknowledge.mutate({
                                            params: { id: ack.id },
                                        })
                                    }}
                                >
                                    Acknowledge
                                </Button>
                            ),
                        },
                    ]}
                    loading={query.isPending}
                    error={
                        query.isError && data === undefined ? (
                            <ReadError
                                what="the acknowledgements"
                                onRetry={() => void query.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="Nothing waiting"
                            hint="A routing rule with an acknowledgement deadline adds a row here when a matching event arrives."
                        />
                    }
                    maxHeight="none"
                />
            )}
        </Panel>
    )
}
