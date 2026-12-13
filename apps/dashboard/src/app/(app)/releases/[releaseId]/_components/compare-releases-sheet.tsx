'use client'

import { useEffect, useState } from 'react'

import type { ReleaseDetail, ReleaseTimeline } from '@deployer/bff-contracts'
import {
    Duration,
    EmptyState,
    Field,
    ReadError,
    Select,
    Sheet,
    SheetContent,
    SkeletonRows,
    Time,
} from '@deployer/ui/dashboard'

import { useReleases, useTimelineComparison } from '@/domains/releases/hooks'
import { shortCommit, signedDurationMs } from '@/domains/releases/models'

/** One side of the comparison, named by what it ran and when — never by a bare id. */
function SideName({ timeline }: { timeline: ReleaseTimeline }) {
    const short = shortCommit(timeline.commit)
    return (
        <span>
            {timeline.environment} · {short ?? 'no commit'} ·{' '}
            <Time value={timeline.createdAt} />
        </span>
    )
}

/**
 * Stage-by-stage times for this deployment against another deployment of the
 * same service. A stage recorded on only one side is "Not comparable": the
 * missing duration is never invented, and a delta is a signed number, not a
 * verdict — this screen does not call anyone faster or slower.
 */
export function CompareReleasesSheet({
    release,
    open,
    onOpenChange,
}: {
    release: ReleaseDetail
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const releases = useReleases({
        serviceId: release.serviceId,
        limit: 50,
    })
    const others = (releases.data?.items ?? []).filter(
        (row) => row.id !== release.id
    )
    const [otherId, setOtherId] = useState('')
    // The newest other deployment is the only sensible default; once a choice
    // exists it is the operator's, and an empty selection means "not chosen yet".
    useEffect(() => {
        if (otherId === '' && others.length > 0) {
            setOtherId(others[0]?.id ?? '')
        }
    }, [otherId, others])
    const comparison = useTimelineComparison(release.id, otherId, {
        enabled: open && otherId !== '',
    })

    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent
                title="Compare node steps"
                description="The same stages, timed on both deployments. A stage recorded on only one side is not comparable."
                size="lg"
            >
                <div className="space-y-6">
                    <Field label="Compare with">
                        <Select
                            value={otherId}
                            onValueChange={setOtherId}
                            disabled={releases.isPending || others.length === 0}
                            placeholder="Choose a deployment"
                            options={others.map((row) => ({
                                value: row.id,
                                label: (
                                    <>
                                        {row.name} ·{' '}
                                        {shortCommit(row.commit) ?? 'no commit'}{' '}
                                        · <Time value={row.createdAt} />
                                    </>
                                ),
                            }))}
                        />
                    </Field>

                    {releases.isError ? (
                        <ReadError
                            what="the other deployments"
                            onRetry={() => void releases.refetch()}
                        />
                    ) : releases.isPending ? (
                        <SkeletonRows rows={5} />
                    ) : others.length === 0 ? (
                        <EmptyState
                            title="No other deployment to compare with"
                            hint="This service has no other deployment, so there is nothing to set these stage times against."
                        />
                    ) : otherId === '' ? (
                        <p className="text-muted-foreground text-sm">
                            Choose a deployment to compare with.
                        </p>
                    ) : comparison.isError ? (
                        <ReadError
                            what="the comparison"
                            onRetry={() => void comparison.refetch()}
                        />
                    ) : comparison.data === undefined ? (
                        <SkeletonRows rows={7} />
                    ) : (
                        <div className="space-y-4">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-border border-b text-left">
                                        <th className="px-2 py-2 font-medium">
                                            Stage
                                        </th>
                                        <th className="px-2 py-2 font-medium">
                                            This deployment
                                            <span className="text-muted-foreground block font-normal">
                                                <SideName
                                                    timeline={
                                                        comparison.data.left
                                                    }
                                                />
                                            </span>
                                        </th>
                                        <th className="px-2 py-2 font-medium">
                                            Other
                                            <span className="text-muted-foreground block font-normal">
                                                <SideName
                                                    timeline={
                                                        comparison.data.right
                                                    }
                                                />
                                            </span>
                                        </th>
                                        <th className="px-2 py-2 font-medium">
                                            Delta
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {comparison.data.stages.map((stage) => (
                                        <tr
                                            key={stage.key}
                                            className="border-border border-b last:border-0"
                                        >
                                            <td className="px-2 py-2 font-medium">
                                                {stage.label}
                                            </td>
                                            <td className="px-2 py-2">
                                                {stage.leftDurationMs ===
                                                null ? (
                                                    <span className="text-muted-foreground">
                                                        Not recorded
                                                    </span>
                                                ) : (
                                                    <Duration
                                                        ms={
                                                            stage.leftDurationMs
                                                        }
                                                    />
                                                )}
                                            </td>
                                            <td className="px-2 py-2">
                                                {stage.rightDurationMs ===
                                                null ? (
                                                    <span className="text-muted-foreground">
                                                        Not recorded
                                                    </span>
                                                ) : (
                                                    <Duration
                                                        ms={
                                                            stage.rightDurationMs
                                                        }
                                                    />
                                                )}
                                            </td>
                                            <td className="px-2 py-2">
                                                {stage.deltaMs === null ? (
                                                    <span className="text-muted-foreground">
                                                        Not comparable
                                                    </span>
                                                ) : (
                                                    signedDurationMs(
                                                        stage.deltaMs
                                                    )
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <div className="border-border space-y-1 border-t pt-3 text-sm">
                                <p>
                                    Wall clock — this deployment:{' '}
                                    {comparison.data.left.wallClockMs ===
                                    null ? (
                                        'still running'
                                    ) : (
                                        <Duration
                                            ms={
                                                comparison.data.left.wallClockMs
                                            }
                                        />
                                    )}
                                </p>
                                <p>
                                    Wall clock — other:{' '}
                                    {comparison.data.right.wallClockMs ===
                                    null ? (
                                        'still running'
                                    ) : (
                                        <Duration
                                            ms={
                                                comparison.data.right
                                                    .wallClockMs
                                            }
                                        />
                                    )}
                                </p>
                                <p className="text-muted-foreground">
                                    {comparison.data.wallClockDeltaMs === null
                                        ? 'One side is still running — no total to compare.'
                                        : `Total difference: ${signedDurationMs(comparison.data.wallClockDeltaMs)}`}
                                </p>
                            </div>
                        </div>
                    )}
                </div>
            </SheetContent>
        </Sheet>
    )
}
