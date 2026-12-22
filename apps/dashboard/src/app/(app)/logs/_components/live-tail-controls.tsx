'use client'

import { Button, StatusMark } from '@deployer/ui/dashboard'

import { LOG_TAIL_COPY } from '@/domains/logs/copy'
import type { LogTailStatus } from '@/domains/logs/models/live-tail'

/**
 * Live tail controls and the honest connection banner: follow/pause, a status
 * word, and a Reconnect action whenever the stream dropped or stopped.
 */
export function LiveTailControls({
    follow,
    onFollowChange,
    status,
    retrying,
    ended,
    error,
    onReconnect,
}: {
    follow: boolean
    onFollowChange: (follow: boolean) => void
    status: LogTailStatus
    retrying: boolean
    ended: boolean
    error: string | null
    onReconnect: () => void
}) {
    const banner =
        error !== null && !retrying
            ? `${LOG_TAIL_COPY.stoppedPrefix} ${error}`
            : retrying
              ? LOG_TAIL_COPY.bannerPrefix
              : !follow
                ? ended
                    ? LOG_TAIL_COPY.caughtUpNote
                    : LOG_TAIL_COPY.pausedNote
                : ended
                  ? LOG_TAIL_COPY.endedNote
                  : null
    const showReconnect = error !== null || ended
    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
                <StatusMark tone={status.tone} word={status.word} />
                <Button
                    size="sm"
                    variant="secondary"
                    aria-label={
                        follow ? LOG_TAIL_COPY.pause : LOG_TAIL_COPY.follow
                    }
                    onClick={() => {
                        onFollowChange(!follow)
                    }}
                >
                    {follow ? LOG_TAIL_COPY.pause : LOG_TAIL_COPY.follow}
                </Button>
                {showReconnect ? (
                    <Button size="sm" variant="quiet" onClick={onReconnect}>
                        {LOG_TAIL_COPY.reconnect}
                    </Button>
                ) : null}
            </div>
            {banner === null ? null : (
                <p
                    role={error !== null && !retrying ? 'alert' : 'status'}
                    className={
                        error !== null && !retrying
                            ? 'text-fault text-xs'
                            : 'text-muted-foreground text-xs'
                    }
                >
                    {banner}
                </p>
            )}
        </div>
    )
}
