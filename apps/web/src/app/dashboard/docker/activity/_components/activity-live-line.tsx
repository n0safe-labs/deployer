'use client'

import { Pause, Play, RefreshCw } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { StatusDot, type StatusTone } from '@/components/dashboard'
import { useAnnounce } from '@/components/dashboard/PageAnnouncer'
import { cn } from '@/lib/utils'

import type { FeedConnection } from '../_hooks/use-activity-feed'

function liveMessage(
    connection: FeedConnection,
    paused: boolean,
    bufferedCount: number
): { text: string; tone: StatusTone; needsReconnect: boolean } {
    if (paused) {
        return {
            text:
                bufferedCount > 0
                    ? `Paused: ${String(bufferedCount)} new event${bufferedCount === 1 ? '' : 's'} held back until you resume`
                    : 'Paused: new events are held back until you resume',
            tone: 'neutral',
            needsReconnect: false,
        }
    }
    switch (connection) {
        case 'live':
            return {
                text: 'Live: new events appear as they happen',
                tone: 'live',
                needsReconnect: false,
            }
        case 'connecting':
            return {
                text: 'Connecting to the live event stream…',
                tone: 'busy',
                needsReconnect: false,
            }
        case 'error':
            return {
                text: 'Live stream failed: events after the last one shown may be missing',
                tone: 'danger',
                needsReconnect: true,
            }
        case 'disconnected':
            return {
                text: 'Live stream is not connected: showing history only',
                tone: 'neutral',
                needsReconnect: true,
            }
    }
}

/**
 * Stream state is chrome: one sentence and one lamp, never a second live
 * region (AUDIT §4.5). Transitions are spoken through the app's announcer.
 */
export function ActivityLiveLine({
    connection,
    paused,
    bufferedCount,
    onTogglePause,
    onReconnect,
}: {
    connection: FeedConnection
    paused: boolean
    bufferedCount: number
    onTogglePause: () => void
    onReconnect: () => void
}) {
    const { text, tone, needsReconnect } = liveMessage(
        connection,
        paused,
        bufferedCount
    )
    const announce = useAnnounce()
    const previous = useRef(connection)
    useEffect(() => {
        if (previous.current === connection) return
        previous.current = connection
        announce(text)
    }, [announce, connection, text])

    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="inline-flex items-center gap-2 text-sm">
                <StatusDot tone={tone} />
                <span
                    className={cn(
                        connection === 'error' &&
                            !paused &&
                            'text-destructive'
                    )}
                >
                    {text}
                </span>
            </p>
            <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1.5"
                onClick={onTogglePause}
                aria-pressed={paused}
            >
                {paused ? (
                    <Play className="size-3.5" aria-hidden />
                ) : (
                    <Pause className="size-3.5" aria-hidden />
                )}
                {paused ? 'Resume' : 'Pause'}
            </Button>
            {needsReconnect ? (
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1.5"
                    onClick={onReconnect}
                >
                    <RefreshCw className="size-3.5" aria-hidden />
                    Reconnect
                </Button>
            ) : null}
        </div>
    )
}
