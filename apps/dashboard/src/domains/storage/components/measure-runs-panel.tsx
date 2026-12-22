'use client'

import { Gauge, Play, RefreshCw } from 'lucide-react'

import type { ServicesStorageMeasureRun } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Num,
    Panel,
    SkeletonCard,
    StatusMark,
    Time,
    errorMessage,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'

import { storageCopy } from '../copy'
import { useMeasureAllBuckets, useMeasureRuns } from '../hooks'
import {
    activeMeasureLease,
    isObjectStorageUnavailable,
    latestMeasureRun,
    measureRunStatus,
    measureRunSummary,
} from '../model'

/**
 * Persisted measure-all sweep history and the operator trigger.
 *
 * A run is recorded before buckets are visited and finished with the honest
 * outcome. A live lease refuses a second sweep with a conflict; this panel
 * shows that refusal as the runtime wrote it.
 */
export function MeasureRunsPanel() {
    const copy = storageCopy.measureRuns
    const query = useMeasureRuns(20)
    const run = useMeasureAllBuckets()
    const state = query.data
    const lease = activeMeasureLease(state)
    const latest = latestMeasureRun(state?.data ?? [])

    const columns: DataTableColumn<ServicesStorageMeasureRun>[] = [
        {
            id: 'status',
            header: copy.columns.status,
            primary: true,
            cell: (row) => <StatusMark {...measureRunStatus(row.status)} />,
        },
        {
            id: 'trigger',
            header: copy.columns.trigger,
            hideBelow: 'md',
            cell: (row) => copy.trigger[row.trigger],
        },
        {
            id: 'started',
            header: copy.columns.started,
            cell: (row) => <Time value={row.startedAt} />,
        },
        {
            id: 'finished',
            header: copy.columns.finished,
            hideBelow: 'lg',
            cell: (row) =>
                row.finishedAt === null ? (
                    <span className="text-muted-foreground">
                        {copy.inProgress}
                    </span>
                ) : (
                    <Time value={row.finishedAt} />
                ),
        },
        {
            id: 'measured',
            header: copy.columns.measured,
            align: 'end',
            cell: (row) => <Num value={row.measured} />,
        },
        {
            id: 'failed',
            header: copy.columns.failed,
            align: 'end',
            cell: (row) => <Num value={row.failed.length} />,
        },
        {
            id: 'error',
            header: copy.columns.error,
            hideBelow: 'md',
            cell: (row) => row.error ?? copy.errorColumnEmpty,
        },
    ]

    return (
        <Panel
            title={copy.title}
            description={copy.description}
            padded
            actions={
                <>
                    <Button
                        variant="quiet"
                        size="sm"
                        loading={query.isFetching}
                        onClick={() => {
                            void query.refetch()
                        }}
                    >
                        <RefreshCw aria-hidden />
                        {copy.refresh}
                    </Button>
                    <Button
                        variant="primary"
                        size="sm"
                        loading={run.pending}
                        onClick={() => {
                            run.mutate()
                        }}
                    >
                        <Play aria-hidden />
                        {copy.runNow}
                    </Button>
                </>
            }
        >
            <div className="space-y-5">
                {isForbiddenError(query.error) ? (
                    <InlineAlert tone="warn" title={copy.forbiddenTitle}>
                        {copy.forbiddenBody}
                    </InlineAlert>
                ) : null}

                {isObjectStorageUnavailable(query.error) ? (
                    <InlineAlert
                        tone="warn"
                        title={storageCopy.objectBrowser.unavailableTitle}
                    >
                        {storageCopy.objectBrowser.unavailableBody}
                    </InlineAlert>
                ) : null}

                {lease !== null ? (
                    <InlineAlert tone="info" title={copy.activeLeaseTitle}>
                        {copy.activeLeaseBody(lease.owner, lease.expiresAt)}
                    </InlineAlert>
                ) : null}

                {run.error !== null ? (
                    <InlineAlert tone="danger" title={copy.title}>
                        {errorMessage(run.error)}
                    </InlineAlert>
                ) : null}

                {query.isPending ? <SkeletonCard lines={4} /> : null}

                {query.isError && state === undefined ? (
                    <InlineAlert tone="danger" title={copy.readError}>
                        {errorMessage(query.error)}
                    </InlineAlert>
                ) : null}

                {state !== undefined ? (
                    <div className="space-y-5">
                        <section className="space-y-2">
                            <h3 className="text-sm font-medium">
                                {copy.latestTitle}
                            </h3>
                            {latest === null ? (
                                <p className="text-muted-foreground text-sm">
                                    {copy.latestEmpty}
                                </p>
                            ) : (
                                <div className="space-y-2">
                                    <StatusMark
                                        {...measureRunStatus(latest.status)}
                                    />
                                    <p className="text-sm">
                                        {measureRunSummary(latest)}
                                    </p>
                                    {latest.error !== null ? (
                                        <p className="text-muted-foreground font-mono text-xs">
                                            {latest.error}
                                        </p>
                                    ) : null}
                                </div>
                            )}
                        </section>

                        <DataTable
                            caption={copy.title}
                            rows={state.data}
                            getRowId={(row) => row.id}
                            columns={columns}
                            pending={query.isFetching}
                            empty={
                                <EmptyState
                                    icon={Gauge}
                                    title={copy.latestEmpty}
                                    hint={copy.description}
                                />
                            }
                            maxHeight="none"
                        />

                        <section className="space-y-2">
                            <h3 className="text-sm font-medium">
                                {copy.failuresTitle}
                            </h3>
                            {latest === null || latest.failed.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    {copy.failuresEmpty}
                                </p>
                            ) : (
                                <KeyValueList
                                    items={latest.failed.map((failure) => ({
                                        label: failure.bucketId,
                                        value: failure.reason,
                                        mono: false,
                                    }))}
                                />
                            )}
                        </section>
                    </div>
                ) : null}
            </div>
        </Panel>
    )
}
