'use client'

import { RefreshCw } from 'lucide-react'

import type { BuildAttempt } from '@deployer/bff-contracts'
import {
    Button,
    InlineAlert,
    LogViewer,
    Skeleton,
    StatusMark,
} from '@deployer/ui/dashboard'

import { logViewerLines, logWindowNotice } from '@/domains/builds/model'
import { useBuildLogFeed } from '@/domains/builds/stream-hooks'

/**
 * One attempt's log: persisted history, then the live SSE tail.
 *
 * The panel says which bound it is showing — the runtime's capture limit and this
 * window's cap are different facts — and offers an explicit Refresh and Reconnect.
 * Nothing here polls.
 */
export function BuildLogPanel({
    attempt,
}: {
    attempt: Pick<BuildAttempt, 'id' | 'state'>
}) {
    const feed = useBuildLogFeed(attempt)
    const notice = logWindowNotice({
        serverTruncated: feed.serverTruncated,
        totalLines: feed.totalLines,
        shown: feed.lines.length,
        dropped: feed.dropped,
    })
    const viewerLines = logViewerLines(feed.lines)
    const emptyLabel =
        attempt.state === 'queued'
            ? 'This build is queued. Its log starts when the builder does.'
            : attempt.state === 'running'
              ? 'No output yet. The builder is running.'
              : 'This build recorded no output.'

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                    {feed.streaming ? (
                        <StatusMark tone="motion" word="Live" />
                    ) : feed.retrying ? (
                        <StatusMark tone="motion" word="Reconnecting" />
                    ) : feed.ended ? (
                        <StatusMark tone="idle" word="Stream ended" />
                    ) : (
                        <StatusMark tone="idle" word="Not streaming" />
                    )}
                    <span className="text-muted-foreground text-sm tabular-nums">
                        {feed.lines.length} line
                        {feed.lines.length === 1 ? '' : 's'} in view
                        {feed.totalLines === null
                            ? ''
                            : ` of ${String(feed.totalLines)} recorded`}
                    </span>
                </div>
                <div className="flex items-center gap-2">
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={feed.loading}
                        onClick={feed.refresh}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                    {feed.retrying || feed.streaming ? null : (
                        <Button
                            size="sm"
                            variant="quiet"
                            onClick={feed.reconnect}
                        >
                            Reconnect
                        </Button>
                    )}
                </div>
            </div>

            {feed.historyError === null ? null : (
                <InlineAlert
                    tone="warn"
                    title="The persisted log could not be read"
                >
                    {feed.historyError} The live tail may still arrive; Refresh
                    re-reads the stored lines.
                </InlineAlert>
            )}

            {notice.truncated && notice.text !== null ? (
                <InlineAlert tone="info" title="Bounded log">
                    {notice.text}
                </InlineAlert>
            ) : null}

            {feed.error === null ? null : (
                <InlineAlert
                    tone="warn"
                    title="Log stream interrupted"
                    action={
                        feed.retrying ? undefined : (
                            <Button size="sm" onClick={feed.reconnect}>
                                Reconnect
                            </Button>
                        )
                    }
                >
                    {feed.error}
                    {feed.retrying
                        ? ' Reconnecting from the last line already shown.'
                        : ' The lines already shown stay; reconnect resumes after the last sequence number.'}
                </InlineAlert>
            )}

            {feed.loading && viewerLines.length === 0 ? (
                <Skeleton className="h-64 w-full" />
            ) : (
                <LogViewer
                    label="Build log"
                    lines={viewerLines}
                    lineNumbers
                    emptyLabel={emptyLabel}
                    height="min(52dvh, 480px)"
                />
            )}

            {feed.redactions > 0 ? (
                <p className="text-muted-foreground text-xs">
                    {feed.redactions} secret value
                    {feed.redactions === 1 ? '' : 's'} redacted by the runtime.
                </p>
            ) : null}

            {feed.ended ? (
                <p className="text-muted-foreground text-sm">
                    The attempt is settled and the stream ended. There is
                    nothing more to follow.
                </p>
            ) : null}
        </div>
    )
}
