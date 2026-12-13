'use client'

import { useMemo } from 'react'

import type { IntegrationDelivery } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    Num,
    Panel,
    ReadError,
    SegmentedControl,
    Select,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useChannels, useDeliveries } from '@/domains/integrations/hooks'
import { attemptMark } from '@/domains/integrations/model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { SettingsIntegrationsNotifications } from '@/routes'

const STATUSES = ['all', 'delivered', 'failed', 'suppressed'] as const
const SCHEMA = {
    channel: param.string(),
    status: param.oneOf(STATUSES, 'all'),
}

const ALL_CHANNELS = 'all'

export default function DeliveryLogPage() {
    const { state, set, reset } = useUrlState(SCHEMA)
    const query = useDeliveries({ channelId: state.channel })
    const channels = useChannels()

    const loaded = useMemo(
        () => query.data?.pages.flatMap((page) => page.deliveries) ?? [],
        [query.data]
    )
    const rows = useMemo(
        () =>
            state.status === 'all'
                ? loaded
                : loaded.filter((row) => row.status === state.status),
        [loaded, state.status]
    )
    const retry = () => void query.refetch()
    const wholeFailure = query.isError && loaded.length === 0

    const channelOptions = [
        { value: ALL_CHANNELS, label: 'All channels' },
        ...(channels.data?.channels ?? []).map((channel) => ({
            value: channel.id,
            label: channel.name,
        })),
    ]

    return (
        <Panel
            title="Delivery log"
            description="Every alert, test and suppression the platform recorded, newest first. It has no retention limit: an attempt stays until its channel is deleted."
            meta={
                wholeFailure
                    ? undefined
                    : state.status === 'all'
                      ? `${String(loaded.length)} loaded`
                      : `${String(rows.length)} of ${String(loaded.length)} loaded`
            }
        >
            <DataTable<IntegrationDelivery>
                caption="Delivery attempts"
                rows={rows}
                getRowId={(row) => row.id}
                columns={[
                    {
                        id: 'event',
                        header: 'Event',
                        primary: true,
                        cell: (row) => (
                            <span className="font-medium">
                                {row.eventLabel ??
                                    (row.kind === 'test'
                                        ? 'Test message'
                                        : 'No event')}
                            </span>
                        ),
                    },
                    {
                        id: 'channel',
                        header: 'Channel',
                        cell: (row) =>
                            row.channelName ?? (
                                <span className="text-muted-foreground">
                                    Deleted channel
                                </span>
                            ),
                    },
                    {
                        id: 'result',
                        header: 'Result',
                        cell: (row) => {
                            const mark = attemptMark(row)
                            return (
                                <StatusMark tone={mark.tone} word={mark.word} />
                            )
                        },
                    },
                    {
                        id: 'http',
                        header: 'HTTP status',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (row) =>
                            row.statusCode === null ? (
                                <span className="text-muted-foreground">
                                    No answer
                                </span>
                            ) : (
                                <Num value={row.statusCode} />
                            ),
                    },
                    {
                        id: 'attempts',
                        header: 'Attempts',
                        align: 'end',
                        hideBelow: 'lg',
                        cell: (row) => <Num value={row.attempts} />,
                    },
                    {
                        id: 'detail',
                        header: 'Detail',
                        hideBelow: 'lg',
                        cell: (row) =>
                            row.error === null ? (
                                <span className="text-muted-foreground">—</span>
                            ) : (
                                <span
                                    className="block max-w-72 truncate"
                                    title={row.error}
                                >
                                    {row.error}
                                </span>
                            ),
                    },
                    {
                        id: 'when',
                        header: 'When',
                        align: 'end',
                        cell: (row) => <Time value={row.createdAt} />,
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <Select
                            aria-label="Channel"
                            value={
                                state.channel === ''
                                    ? ALL_CHANNELS
                                    : state.channel
                            }
                            onValueChange={(value) => {
                                set({
                                    channel:
                                        value === ALL_CHANNELS ? '' : value,
                                })
                            }}
                            options={channelOptions}
                            className="w-56"
                        />
                        <SegmentedControl
                            aria-label="Result"
                            value={state.status}
                            onValueChange={(value) => {
                                const next = STATUSES.find(
                                    (status) => status === value
                                )
                                if (next !== undefined) set({ status: next })
                            }}
                            options={STATUSES.map((status) => ({
                                value: status,
                                label:
                                    status === 'all'
                                        ? 'All'
                                        : attemptWord(status),
                            }))}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    wholeFailure ? (
                        <ReadError what="the delivery log" onRetry={retry} />
                    ) : undefined
                }
                empty={
                    loaded.length > 0 ? (
                        <EmptyState
                            title="No loaded attempt matches"
                            hint="Older attempts may match. Load more, or clear the filter."
                            action={
                                <Button
                                    onClick={() => {
                                        set({ status: 'all' })
                                    }}
                                >
                                    Clear filter
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No attempt recorded"
                            hint="An attempt is recorded each time the platform sends an alert or a test to a channel."
                            action={
                                state.channel === '' ? (
                                    <Button asChild variant="primary">
                                        <AppLink
                                            href={SettingsIntegrationsNotifications()}
                                        >
                                            Open channels
                                        </AppLink>
                                    </Button>
                                ) : (
                                    <Button onClick={reset}>
                                        Show every channel
                                    </Button>
                                )
                            }
                        />
                    )
                }
                footer={
                    query.hasNextPage ? (
                        <div className="flex justify-center p-3">
                            <Button
                                variant="secondary"
                                loading={query.isFetchingNextPage}
                                onClick={() => void query.fetchNextPage()}
                            >
                                Load older attempts
                            </Button>
                        </div>
                    ) : undefined
                }
            />
        </Panel>
    )
}

function attemptWord(
    status: Exclude<(typeof STATUSES)[number], 'all'>
): string {
    return status === 'delivered'
        ? 'Delivered'
        : status === 'failed'
          ? 'Failed'
          : 'Suppressed'
}
