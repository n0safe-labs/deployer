'use client'

import {
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useChatopsInvocations } from '@/domains/chatops/hooks'
import { invocationMark, type ChatopsInvocation } from '@/domains/chatops/model'

/**
 * Settings → Integrations → ChatOps → Invocations.
 *
 * The command ledger: who asked for what, in which workspace, and whether it
 * ran. The idempotency event id is truncated — it identifies the delivery,
 * it is not a credential.
 */
export function InvocationsPanel() {
    const query = useChatopsInvocations()
    const rows: readonly ChatopsInvocation[] = query.data ?? []

    return (
        <Panel
            title="Invocations"
            description="Commands received from chat, newest first. A duplicate delivery answers with its stored result instead of running twice."
            meta={
                query.data === undefined
                    ? undefined
                    : `${String(rows.length)} loaded`
            }
        >
            <DataTable<ChatopsInvocation>
                caption="ChatOps invocations"
                rows={rows}
                getRowId={(row) => row.id}
                minWidth={920}
                loading={query.isPending}
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what="the ChatOps invocations"
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : undefined
                }
                columns={[
                    {
                        id: 'when',
                        header: 'When',
                        primary: true,
                        cell: (row) => <Time value={row.invokedAt} />,
                    },
                    {
                        id: 'command',
                        header: 'Command',
                        cell: (row) => (
                            <span className="font-mono text-xs break-all">
                                {row.command}
                            </span>
                        ),
                    },
                    {
                        id: 'channel',
                        header: 'Channel',
                        hideBelow: 'md',
                        cell: (row) => (
                            <span className="font-mono text-xs">
                                {row.channelId ?? '—'}
                            </span>
                        ),
                    },
                    {
                        id: 'user',
                        header: 'External user',
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="font-mono text-xs">
                                {row.externalUserId ?? '—'}
                            </span>
                        ),
                    },
                    {
                        id: 'status',
                        header: 'Status',
                        cell: (row) => (
                            <StatusMark {...invocationMark(row.status)} />
                        ),
                    },
                    {
                        id: 'detail',
                        header: 'Result',
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="block max-w-80 truncate text-sm">
                                {row.error ?? row.resultSummary ?? '—'}
                            </span>
                        ),
                    },
                    {
                        id: 'event',
                        header: 'Event',
                        hideBelow: 'md',
                        align: 'end',
                        cell: (row) => (
                            <span
                                className="font-mono text-xs"
                                title={row.providerEventId}
                            >
                                {row.providerEventId.slice(0, 8)}
                            </span>
                        ),
                    },
                ]}
                empty={
                    <EmptyState
                        title="No invocation recorded"
                        hint="A row appears when a connected workspace sends a command."
                    />
                }
            />
        </Panel>
    )
}
