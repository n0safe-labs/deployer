'use client'

import { Badge, ProgressBar, StatusMark, Tooltip } from '@deployer/ui/dashboard'

import { expiryTone, formatCountdown, msUntilExpiry, remainingPercent } from '../model'

import type { PreviewRow, PreviewStatus } from '../mock-data'

const STATUS: Record<PreviewStatus, { tone: 'live' | 'motion' | 'fault' | 'idle'; word: string }> = {
    building: { tone: 'motion', word: 'Building' },
    live: { tone: 'live', word: 'Live' },
    failed: { tone: 'fault', word: 'Failed' },
    expired: { tone: 'idle', word: 'Expired' },
}

export function statusWord(status: PreviewStatus): string {
    return STATUS[status].word
}

/**
 * The state of a preview as a shape and a word. A preview that exists only in this tab says so
 * in a badge and a tooltip, so nobody mistakes it for something running on a node.
 */
export function PreviewStatusMark({ row }: { row: PreviewRow }) {
    const { tone, word } = STATUS[row.status]
    const mark = <StatusMark tone={tone} word={word} />
    return (
        <div className="min-w-0">
            {row.mocked ? (
                <Tooltip content="Preview: created in this tab with sample data. It is not running on a node and disappears on reload.">
                    <span tabIndex={0} className="inline-flex flex-wrap items-center gap-2">
                        {mark}
                        <Badge>Preview</Badge>
                    </span>
                </Tooltip>
            ) : (
                mark
            )}
            {row.status === 'failed' && row.statusNote !== null ? (
                <p className="text-muted-foreground max-w-56 truncate text-xs" title={row.statusNote}>
                    {row.statusNote}
                </p>
            ) : null}
        </div>
    )
}

/**
 * Time left, as words and as a bar. The bar is orange while there is plenty of time (it is
 * counting down, work in flight) and turns red under a tenth of the lifetime.
 */
export function ExpiryBar({
    row,
    now,
    wide = false,
}: {
    row: Pick<PreviewRow, 'createdAt' | 'expiresAt' | 'status' | 'host'>
    now: number
    wide?: boolean
}) {
    if (row.expiresAt === null) {
        return <span className="text-muted-foreground text-sm">No expiry</span>
    }
    const left = msUntilExpiry(row.expiresAt, now)
    const percent = remainingPercent(row.createdAt, row.expiresAt, now) ?? 0
    const expired = row.status === 'expired' || (left !== null && left <= 0)
    return (
        <div className={wide ? 'w-full max-w-64 space-y-1' : 'w-28 space-y-1'}>
            <span className="text-sm tabular-nums">
                {expired ? 'Expired' : formatCountdown(left)}
            </span>
            <ProgressBar
                value={expired ? 0 : percent}
                tone={expired ? 'idle' : expiryTone(percent)}
                label={`Time left on ${row.host}`}
            />
        </div>
    )
}
