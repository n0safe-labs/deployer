'use client'

import type {
    DockerCleanupRun,
    DockerCleanupStatus,
} from '@deployer/bff-contracts'
import {
    Bytes,
    InlineAlert,
    KeyValueList,
    Panel,
    ProgressBar,
    StatusMark,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import {
    CLEANUP_RUN_STATUS,
    CLEANUP_TRIGGER_WORD,
    cleanupDiskReading,
    cleanupNextCheck,
    cleanupPolicyIsRunnable,
} from '@/domains/docker-cleanup/model'

/**
 * The runtime's current answer: what the policy is, whether a run is in flight, the last run's
 * disk reading and when the scheduler will next look. The next check is derived from the newest
 * scheduled run (the status read carries no schedule field), and the card says so.
 */
export function CleanupStatusPanel({
    status,
    runs,
}: {
    status: DockerCleanupStatus
    runs: readonly DockerCleanupRun[]
}) {
    const policy = status.policy
    const last = status.lastRun
    const scheduleRuns =
        last !== null && !runs.some((run) => run.id === last.id)
            ? [last, ...runs]
            : runs
    const next = cleanupNextCheck(policy, scheduleRuns)
    const disk = cleanupDiskReading(last)
    const runnable = cleanupPolicyIsRunnable(policy)
    const hasTrigger =
        policy.diskThresholdPercent !== null || policy.minFreeBytes !== null
    const hasScope = Object.values(policy.scopes).some(Boolean)

    const diskValue =
        disk === null ? (
            <span className="text-muted-foreground">Not measured yet</span>
        ) : (
            <span className="flex min-w-48 flex-col gap-1">
                <span className="flex items-baseline justify-between gap-3">
                    <span>{disk.usedPercent.toFixed(2)}% used</span>
                    <span className="text-muted-foreground text-xs">
                        <Bytes value={disk.freeBytes} /> free
                    </span>
                </span>
                <ProgressBar
                    value={disk.usedPercent}
                    label="Disk used at the last run"
                    tone="idle"
                />
            </span>
        )

    const items: KeyValueItem[] = [
        {
            label: 'Running',
            value: (
                <StatusMark
                    tone={status.running ? 'motion' : 'idle'}
                    word={status.running ? 'Running now' : 'Idle'}
                />
            ),
        },
        {
            label: 'Policy',
            value: (
                <StatusMark
                    tone={policy.enabled ? 'live' : 'idle'}
                    word={policy.enabled ? 'Enabled' : 'Disabled'}
                />
            ),
        },
        {
            label: 'Disk at last run',
            value: diskValue,
        },
        {
            label: 'Last run',
            value:
                last === null ? (
                    <span className="text-muted-foreground">
                        No run recorded yet
                    </span>
                ) : (
                    <span className="flex flex-wrap items-center gap-2">
                        <StatusMark {...CLEANUP_RUN_STATUS[last.status]} />
                        <span className="text-muted-foreground">
                            {CLEANUP_TRIGGER_WORD[last.trigger]} run ·{' '}
                            <Time value={last.startedAt} />
                        </span>
                    </span>
                ),
        },
        {
            label: 'Reclaimed at last run',
            value:
                last === null ? (
                    '—'
                ) : last.dryRun ? (
                    <span className="text-muted-foreground">
                        Dry run, nothing removed
                    </span>
                ) : (
                    <Bytes value={last.reclaimedBytes} />
                ),
        },
        {
            label: 'Next check',
            value:
                next === null ? (
                    <span className="text-muted-foreground">
                        Not scheduled while the policy is disabled
                    </span>
                ) : next.due ? (
                    'Due now'
                ) : next.at === null ? (
                    'At the next scheduler pass'
                ) : (
                    <Time value={next.at} />
                ),
        },
        {
            label: 'Saved dry-run mode',
            value: (
                <StatusMark
                    tone="idle"
                    word={policy.dryRun ? 'Dry run' : 'Live'}
                />
            ),
        },
    ]

    return (
        <Panel
            title="Status"
            description="This console node's cleanup policy and its newest recorded run."
            meta={
                <StatusMark
                    tone={status.running ? 'motion' : 'idle'}
                    word={status.running ? 'In progress' : 'Waiting'}
                />
            }
            padded
        >
            <div className="space-y-4">
                {policy.enabled ? null : (
                    <InlineAlert tone="info" title="Cleanup is off">
                        The scheduler does not run, and a manual run is refused
                        while the policy is disabled. Enable it and set a disk
                        trigger to let cleanup run.
                    </InlineAlert>
                )}

                {policy.enabled && !runnable ? (
                    <InlineAlert
                        tone="warn"
                        title="This enabled policy cannot run"
                    >
                        {!hasTrigger && !hasScope
                            ? 'It has no disk trigger and no scope selected, so the scheduler cannot decide when to run and a run would remove nothing.'
                            : !hasTrigger
                              ? 'It has no disk trigger, so the scheduler cannot decide when to run.'
                              : 'No scope is selected, so a run would remove nothing.'}
                    </InlineAlert>
                ) : null}

                {policy.dryRun ? (
                    <InlineAlert tone="info" title="Dry runs are on">
                        Every run records what it would remove and deletes
                        nothing until the saved policy turns dry run off.
                    </InlineAlert>
                ) : null}

                <KeyValueList items={items} />

                <p className="text-muted-foreground text-sm">
                    Next check is derived from the newest scheduled run and the
                    saved interval. The scheduler evaluates the disk threshold
                    then; a pass below it records no run.
                </p>

                {last !== null && last.error !== null ? (
                    <InlineAlert tone="danger" title="The last run failed">
                        {last.error}
                    </InlineAlert>
                ) : null}
            </div>
        </Panel>
    )
}
