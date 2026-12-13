'use client'

import { useState } from 'react'

import type { ReleaseDetail } from '@deployer/bff-contracts'
import {
    Button,
    Duration,
    EmptyState,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useReleaseTimeline } from '@/domains/releases/hooks'
import { STAGE_STATE } from '@/domains/releases/models'

import { CompareReleasesSheet } from './compare-releases-sheet'

/**
 * The runtime's own node-step times for one release, stage by stage.
 *
 * A stage the runtime never recorded says so — with the runtime's reason —
 * instead of borrowing a duration from nowhere: no zero, no estimate. The
 * evidence line names the rows that prove a recorded stage, nothing more.
 * Read once on open (no polling): a settled release's stages do not change,
 * and an in-flight one's page already refreshes through the release read.
 */
export function NodeStepsPanel({
    release,
    className,
}: {
    release: ReleaseDetail
    className?: string
}) {
    const timeline = useReleaseTimeline(release.id)
    const [compareOpen, setCompareOpen] = useState(false)
    const openCompare = () => {
        setCompareOpen(true)
    }
    const data = timeline.data

    return (
        <>
            <Panel
                title="Node steps"
                description="Times the runtime actually recorded. A stage it never recorded says so."
                className={className}
                actions={
                    <Button
                        variant="secondary"
                        onClick={openCompare}
                        disabled={data === undefined}
                    >
                        Compare with…
                    </Button>
                }
            >
                {timeline.isError ? (
                    <ReadError
                        what="the node steps"
                        onRetry={() => void timeline.refetch()}
                    />
                ) : data === undefined ? (
                    <SkeletonRows rows={7} />
                ) : data.stages.length === 0 ? (
                    <EmptyState
                        title="No node steps were recorded"
                        hint="The runtime kept no stage times for this deployment, so there is nothing to time here."
                    />
                ) : (
                    <>
                        <ol className="divide-border divide-y">
                            {data.stages.map((stage) => {
                                const state = STAGE_STATE[stage.state]
                                return (
                                    <li
                                        key={stage.key}
                                        className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3"
                                    >
                                        <div className="min-w-0 space-y-1">
                                            <p className="font-medium">
                                                {stage.label}
                                            </p>
                                            {stage.state === 'recorded' ? (
                                                <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
                                                    {stage.durationMs ===
                                                    null ? null : (
                                                        <span>
                                                            took{' '}
                                                            <Duration
                                                                ms={
                                                                    stage.durationMs
                                                                }
                                                            />
                                                        </span>
                                                    )}
                                                    {stage.startedAt ===
                                                    null ? null : (
                                                        <span>
                                                            started{' '}
                                                            <Time
                                                                value={
                                                                    stage.startedAt
                                                                }
                                                            />
                                                        </span>
                                                    )}
                                                    {stage.endedAt ===
                                                    null ? null : (
                                                        <span>
                                                            ended{' '}
                                                            <Time
                                                                value={
                                                                    stage.endedAt
                                                                }
                                                            />
                                                        </span>
                                                    )}
                                                </div>
                                            ) : stage.detail === null ? null : (
                                                <p className="text-muted-foreground text-sm">
                                                    {stage.detail}
                                                </p>
                                            )}
                                            {stage.evidence.length ===
                                            0 ? null : (
                                                <p className="text-muted-foreground font-mono text-xs break-words">
                                                    {stage.evidence.join(' · ')}
                                                </p>
                                            )}
                                        </div>
                                        <StatusMark
                                            tone={state.tone}
                                            word={state.word}
                                        />
                                    </li>
                                )
                            })}
                        </ol>
                        <div className="border-border flex flex-wrap gap-x-4 gap-y-1 border-t px-4 py-3 text-sm">
                            <span>
                                Wall clock:{' '}
                                {data.wallClockMs === null ? (
                                    'still running'
                                ) : (
                                    <Duration ms={data.wallClockMs} />
                                )}
                            </span>
                            <span className="text-muted-foreground">
                                {String(data.recordedStages)} of{' '}
                                {String(data.stages.length)} recorded
                            </span>
                        </div>
                    </>
                )}
            </Panel>
            <CompareReleasesSheet
                release={release}
                open={compareOpen}
                onOpenChange={setCompareOpen}
            />
        </>
    )
}
