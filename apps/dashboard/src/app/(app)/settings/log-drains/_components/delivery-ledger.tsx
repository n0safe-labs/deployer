'use client'

import { useEffect, useRef, useState } from 'react'

import type {
    LogDrain,
    LogDrainDelivery,
    LogDrainDeliveryStatus,
} from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    Num,
    Panel,
    ReadError,
    Select,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import { useLogDrainDeliveries } from '@/domains/log-drains/hooks'
import { DELIVERY_STATUS } from '@/domains/log-drains/model'

import { SourceGate } from '../../_components/source-gate'

const ALL_DRAINS = '__all__'
const ALL_STATUS = '__all__'
const PAGE_SIZE = 50

const DELIVERY_STATUSES: readonly LogDrainDeliveryStatus[] = [
    'retrying',
    'delivered',
    'failed',
    'dead-letter',
]

const STATUS_LABELS: Record<LogDrainDeliveryStatus, string> = {
    retrying: 'Retrying',
    delivered: 'Delivered',
    failed: 'Failed',
    'dead-letter': 'Dead-letter',
}

/**
 * The delivery ledger, newest first, with a keyset cursor.
 *
 * ── WHY A CURSOR, NOT A LONGER LIMIT ───────────────────────────────────────
 * An old drain can have thousands of attempts. The server reads the newest page
 * and answers `nextCursor`; "Load older" walks back through the real history
 * instead of the screen showing "no delivery" because a fixed 500-row window
 * did not reach this drain.
 *
 * The first page is a normal query (so a refresh or a filter change re-reads the
 * newest rows); older pages accumulate in component state and are appended, not
 * re-fetched. There is no polling.
 */
export function DeliveryLedger({ drains }: { drains: readonly LogDrain[] }) {
    const [drainFilter, setDrainFilter] = useState(ALL_DRAINS)
    const [statusFilter, setStatusFilter] = useState<
        LogDrainDeliveryStatus | typeof ALL_STATUS
    >(ALL_STATUS)
    const [older, setOlder] = useState<LogDrainDelivery[]>([])
    const [requested, setRequested] = useState<string | null>(null)
    /**
     * The cursor at the end of the accumulated older pages.
     *
     * `undefined` means no older page was read, so the newest page's cursor is
     * next. It is kept apart from `more.data` because the `more` query is
     * disabled between clicks; once disabled its key reverts to the newest page
     * and its `nextCursor` would point at page two forever.
     */
    const [nextAfterOlder, setNextAfterOlder] = useState<
        string | null | undefined
    >(undefined)
    const consumed = useRef<string | null>(null)

    const drainId = drainFilter === ALL_DRAINS ? undefined : drainFilter
    const status = statusFilter === ALL_STATUS ? undefined : statusFilter

    const newest = useLogDrainDeliveries({
        ...(drainId === undefined ? {} : { drainId }),
        ...(status === undefined ? {} : { status }),
        limit: PAGE_SIZE,
    })
    const more = useLogDrainDeliveries({
        ...(drainId === undefined ? {} : { drainId }),
        ...(status === undefined ? {} : { status }),
        limit: PAGE_SIZE,
        cursor: requested ?? undefined,
        enabled: requested !== null,
    })

    // A filter change starts a new ledger; accumulated older pages belong to the
    // previous answer and would mix two filters if kept.
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the filter is the identity of the ledger; a new filter starts a new list
        setOlder([])
        setRequested(null)
        setNextAfterOlder(undefined)
        consumed.current = null
    }, [drainFilter, statusFilter])

    // Append exactly once per requested cursor. Keeping the cursor as the guard is
    // what stops a success from immediately asking for the next page in a loop.
    useEffect(() => {
        if (
            requested === null ||
            more.data === undefined ||
            // A key change keeps the PREVIOUS page as placeholder data while the
            // new cursor loads. Appending it would consume the new cursor with
            // the old page, so wait for this cursor's own answer.
            more.isFetching ||
            more.isError ||
            consumed.current === requested
        ) {
            return
        }
        consumed.current = requested
        const page = more.data.deliveries
        setOlder((current) => {
            const seen = new Set(current.map((delivery) => delivery.id))
            return [
                ...current,
                ...page.filter((delivery) => !seen.has(delivery.id)),
            ]
        })
        setNextAfterOlder(more.data.nextCursor)
        setRequested(null)
    }, [requested, more.data, more.isFetching, more.isError])

    const newestRows = newest.data?.deliveries ?? []
    const newestIds = new Set(newestRows.map((delivery) => delivery.id))
    const rows: LogDrainDelivery[] = [
        ...newestRows,
        ...older.filter((delivery) => !newestIds.has(delivery.id)),
    ]
    const nextCursor =
        nextAfterOlder === undefined
            ? (newest.data?.nextCursor ?? null)
            : nextAfterOlder

    const denied =
        newest.isError &&
        newest.data === undefined &&
        isForbiddenError(newest.error)

    const columns: DataTableColumn<LogDrainDelivery>[] = [
        {
            id: 'drain',
            header: 'Drain',
            primary: true,
            cell: (delivery) =>
                drains.find((drain) => drain.id === delivery.drainId)?.name ??
                'Deleted drain',
        },
        {
            id: 'status',
            header: 'Result',
            cell: (delivery) => (
                <StatusMark {...DELIVERY_STATUS[delivery.status]} />
            ),
        },
        {
            id: 'batch',
            header: 'Lines',
            align: 'end',
            cell: (delivery) => <Num value={delivery.batchSize} />,
        },
        {
            id: 'attempts',
            header: 'Attempts',
            align: 'end',
            cell: (delivery) => <Num value={delivery.attempts} />,
        },
        {
            id: 'http',
            header: 'HTTP',
            align: 'end',
            hideBelow: 'md',
            cell: (delivery) =>
                delivery.statusCode === null ? (
                    <span className="text-muted-foreground">No answer</span>
                ) : (
                    <Num value={delivery.statusCode} />
                ),
        },
        {
            id: 'error',
            header: 'Detail',
            hideBelow: 'lg',
            cell: (delivery) =>
                delivery.error === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span
                        className="block max-w-80 truncate"
                        title={delivery.error}
                    >
                        {delivery.error}
                    </span>
                ),
        },
        {
            id: 'when',
            header: 'When',
            align: 'end',
            cell: (delivery) => <Time value={delivery.createdAt} />,
        },
    ]

    return (
        <Panel
            title="Delivery ledger"
            description="One row per batch attempt chain, newest first. A failed batch retries with bounded backoff, then becomes dead-lettered; errors are stored redacted (never the target URL, token or header values) and the local log is untouched. Every attempt is kept, so an old drain can be read back with Load older."
            meta={
                rows.length === 0 ? undefined : `${String(rows.length)} loaded`
            }
        >
            <SourceGate
                what="the log-drain delivery ledger"
                pending={newest.isPending}
                failed={newest.isError && newest.data === undefined && !denied}
                denied={denied}
                onRetry={() => {
                    void newest.refetch()
                }}
            >
                <DataTable<LogDrainDelivery>
                    caption="Log drain deliveries"
                    rows={rows}
                    getRowId={(delivery) => delivery.id}
                    columns={columns}
                    loading={newest.isPending || more.isFetching}
                    error={
                        newest.isError && !denied ? (
                            <ReadError
                                what="the delivery ledger"
                                onRetry={() => {
                                    void newest.refetch()
                                }}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No delivery recorded"
                            hint="A row appears when a drain sends a batch or you press Send test. Older attempts stay here; narrow the filters to find one."
                        />
                    }
                    toolbar={
                        <div className="flex flex-wrap items-center gap-2">
                            <Select
                                aria-label="Drain"
                                value={drainFilter}
                                onValueChange={setDrainFilter}
                                options={[
                                    { value: ALL_DRAINS, label: 'All drains' },
                                    ...drains.map((drain) => ({
                                        value: drain.id,
                                        label: drain.name,
                                    })),
                                ]}
                                className="w-56"
                            />
                            <Select
                                aria-label="Result"
                                value={statusFilter}
                                onValueChange={(value) => {
                                    setStatusFilter(
                                        DELIVERY_STATUSES.find(
                                            (status) => status === value
                                        ) ?? ALL_STATUS
                                    )
                                }}
                                options={[
                                    { value: ALL_STATUS, label: 'Any result' },
                                    ...DELIVERY_STATUSES.map((status) => ({
                                        value: status,
                                        label: STATUS_LABELS[status],
                                    })),
                                ]}
                                className="w-44"
                            />
                        </div>
                    }
                />
                {nextCursor === null ? null : (
                    <div className="border-border border-t p-3">
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={more.isFetching}
                            onClick={() => {
                                if (requested === nextCursor) {
                                    // A failed page left the cursor set; retry
                                    // the same key and let the append effect run
                                    // again for the fresh answer.
                                    consumed.current = null
                                    void more.refetch()
                                    return
                                }
                                setRequested(nextCursor)
                            }}
                        >
                            Load older
                        </Button>
                        {more.isError ? (
                            <p className="text-muted-foreground mt-2 text-sm">
                                The older page could not be read. Try Load older
                                again.
                            </p>
                        ) : null}
                    </div>
                )}
            </SourceGate>
        </Panel>
    )
}
