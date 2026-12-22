'use client'

import { Gauge, RefreshCw } from 'lucide-react'

import type { ServicesStorageUsageView } from '@deployer/bff-contracts'
import {
    Button,
    Bytes,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Num,
    Panel,
    ReadError,
    SkeletonCard,
    Time,
    errorMessage,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { storageCopy } from '../copy'
import { useMeasureStorageBucket, useStorageBucketUsage } from '../hooks'

type UsageSample = NonNullable<ServicesStorageUsageView['samples']>[number]

/**
 * What the bucket holds, from the runtime's latest measurement.
 *
 * A total is a measurement, not a live probe: the screen says when it was
 * taken. Measuring lists the backend's objects and stores a new sample; the
 * service refuses a bucket that is still provisioning or being deleted.
 */
export function BucketUsagePanel({ bucketId }: { bucketId: string }) {
    const query = useStorageBucketUsage(bucketId)
    const measure = useMeasureStorageBucket()

    const columns: DataTableColumn<UsageSample>[] = [
        {
            id: 'measuredAt',
            header: 'Measured',
            primary: true,
            cell: (sample) => <Time value={sample.measuredAt} />,
        },
        {
            id: 'sizeBytes',
            header: 'Size',
            align: 'end',
            cell: (sample) => <Bytes value={sample.sizeBytes} />,
        },
        {
            id: 'objectCount',
            header: 'Objects',
            align: 'end',
            cell: (sample) => (
                <span className="flex items-center justify-end gap-2">
                    <Num value={sample.objectCount} />
                    {sample.truncated ? (
                        <span className="text-muted-foreground text-xs">
                            {storageCopy.usage.truncatedSample}
                        </span>
                    ) : null}
                </span>
            ),
        },
    ]

    const usage = query.data

    return (
        <Panel
            title="Usage"
            description="The runtime lists the bucket and stores each measurement. A total is the latest observation, not a live probe."
            padded
            actions={
                <Button
                    variant="secondary"
                    size="sm"
                    loading={measure.pending}
                    onClick={() => {
                        measure.mutate(bucketId)
                    }}
                >
                    <RefreshCw aria-hidden />
                    Measure now
                </Button>
            }
        >
            {query.isPending ? <SkeletonCard lines={4} /> : null}

            {usage === undefined && !query.isPending ? (
                <ReadError
                    what="this bucket's usage"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : null}

            {usage !== undefined ? (
                <div className="space-y-5">
                    <KeyValueList
                        items={[
                            {
                                label: 'Size',
                                value: <Bytes value={usage.sizeBytes} />,
                            },
                            {
                                label: 'Objects',
                                value: <Num value={usage.objectCount} />,
                            },
                            {
                                label: 'Measured',
                                value:
                                    usage.measuredAt === null ? (
                                        <span className="text-muted-foreground">
                                            {storageCopy.usage.neverMeasured}
                                        </span>
                                    ) : (
                                        <Time value={usage.measuredAt} />
                                    ),
                            },
                        ]}
                    />

                    {usage.truncated ? (
                        <InlineAlert
                            tone="warn"
                            title="The totals are a lower bound"
                        >
                            {storageCopy.usage.lowerBound}
                        </InlineAlert>
                    ) : null}

                    <DataTable
                        caption="Bucket usage history"
                        rows={usage.samples}
                        getRowId={(sample) =>
                            `${sample.measuredAt}:${String(sample.sizeBytes)}`
                        }
                        columns={columns}
                        pending={query.isFetching}
                        empty={
                            <EmptyState
                                icon={Gauge}
                                title="No measurement yet"
                                hint="Measure the bucket to record its first size and object count."
                            />
                        }
                        maxHeight="none"
                    />
                </div>
            ) : null}

            {measure.error !== null ? (
                <div className="mt-4">
                    <InlineAlert
                        tone="danger"
                        title="Could not measure the bucket"
                    >
                        {errorMessage(measure.error)}
                    </InlineAlert>
                </div>
            ) : null}
        </Panel>
    )
}
