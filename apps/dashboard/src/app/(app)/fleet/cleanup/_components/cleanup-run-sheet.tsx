'use client'

import type { DockerCleanupRun } from '@deployer/bff-contracts'
import {
    Bytes,
    Button,
    errorMessage,
    InlineAlert,
    KeyValueList,
    Section,
    Sheet,
    SheetContent,
    StatusMark,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import { useDockerCleanupRun } from '@/domains/docker-cleanup/hooks'
import {
    CLEANUP_RUN_STATUS,
    CLEANUP_SCOPES,
    CLEANUP_TRIGGER_WORD,
    cleanupReason,
} from '@/domains/docker-cleanup/model'

function diskValue(run: DockerCleanupRun, which: 'before' | 'after') {
    const disk = which === 'before' ? run.diskBefore : run.diskAfter
    if (disk === null) return null
    return (
        <span className="flex flex-wrap items-baseline gap-2">
            <span>{disk.usedPercent.toFixed(2)}% used</span>
            <span className="text-muted-foreground text-sm">
                <Bytes value={disk.freeBytes} /> free of{' '}
                <Bytes value={disk.totalBytes} />
            </span>
        </span>
    )
}

/** One recorded run, re-read from the runtime when the sheet opens. */
export function CleanupRunSheet({
    run,
    onClose,
}: {
    run: DockerCleanupRun
    onClose: () => void
}) {
    const detail = useDockerCleanupRun(run.id)
    const current = detail.data ?? run
    const reason = cleanupReason(current.reason)

    const facts: KeyValueItem[] = [
        {
            label: 'Run',
            value: current.id,
            mono: true,
        },
        {
            label: 'Trigger',
            value: CLEANUP_TRIGGER_WORD[current.trigger],
        },
        {
            label: 'Mode',
            value: current.dryRun ? 'Dry run' : 'Live',
        },
        {
            label: 'Status',
            value: <StatusMark {...CLEANUP_RUN_STATUS[current.status]} />,
        },
        {
            label: 'Started',
            value: <Time value={current.startedAt} />,
        },
        {
            label: 'Finished',
            value:
                current.finishedAt === null ? (
                    <span className="text-muted-foreground">
                        {current.status === 'running'
                            ? 'In progress'
                            : 'Not finished'}
                    </span>
                ) : (
                    <Time value={current.finishedAt} />
                ),
        },
        {
            label: 'Disk before',
            value: diskValue(current, 'before'),
        },
        {
            label: 'Disk after',
            value: diskValue(current, 'after'),
        },
        {
            label: 'Reclaimed',
            value: current.dryRun ? (
                <span className="text-muted-foreground">
                    Dry run, nothing removed
                </span>
            ) : (
                <Bytes value={current.reclaimedBytes} />
            ),
        },
        {
            label: 'Reason',
            value: reason,
            hidden: reason === null,
        },
    ]

    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <SheetContent
                title="Cleanup run"
                description={`${CLEANUP_TRIGGER_WORD[current.trigger]} · ${current.id}`}
                size="lg"
                footer={
                    <Button variant="secondary" onClick={onClose}>
                        Close
                    </Button>
                }
            >
                <div className="space-y-5">
                    {current.dryRun ? (
                        <InlineAlert tone="info" title="This was a dry run">
                            The counts are the targets it planned. Nothing was
                            removed.
                        </InlineAlert>
                    ) : null}

                    {detail.isError ? (
                        <InlineAlert
                            tone="warn"
                            title="Could not refresh this run"
                        >
                            {errorMessage(detail.error)} Showing the last read
                            instead.
                        </InlineAlert>
                    ) : null}

                    {detail.data === null ? (
                        <InlineAlert
                            tone="warn"
                            title="This run is no longer in the history"
                        >
                            The runtime returned no record for this id. The
                            facts below are from the history list.
                        </InlineAlert>
                    ) : null}

                    <KeyValueList items={facts} />

                    <Section
                        title="By scope"
                        description="Removed of planned. A dry run plans without removing."
                    >
                        <KeyValueList
                            items={CLEANUP_SCOPES.map((scope) => ({
                                label: scope.label,
                                value: `${String(current.counts[scope.countsKey].removed)} removed of ${String(current.counts[scope.countsKey].planned)} planned`,
                            }))}
                        />
                    </Section>

                    {current.error === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title="The run reported an error"
                        >
                            {current.error}
                        </InlineAlert>
                    )}
                </div>
            </SheetContent>
        </Sheet>
    )
}
