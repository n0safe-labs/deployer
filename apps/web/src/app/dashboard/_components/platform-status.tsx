'use client'

import {
    CheckCircle2,
    CircleAlert,
    CircleHelp,
    OctagonAlert,
} from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { cn } from '@/lib/utils'

import { Panel } from './panel'

import type { PlatformVerdict } from '../_utils/platform-verdict'
import type { ReactNode } from 'react'

const LEVEL = {
    healthy: {
        icon: CheckCircle2,
        label: 'Healthy',
        text: 'text-status-live',
        tile: 'bg-status-live/10 text-status-live ring-status-live/20',
    },
    attention: {
        icon: CircleAlert,
        label: 'Needs attention',
        text: 'text-status-pending',
        tile: 'bg-status-pending/10 text-status-pending ring-status-pending/25',
    },
    critical: {
        icon: OctagonAlert,
        label: 'Action required',
        text: 'text-status-danger',
        tile: 'bg-status-danger/10 text-status-danger ring-status-danger/25',
    },
    unknown: {
        icon: CircleHelp,
        label: 'Unknown',
        text: 'text-muted-foreground',
        tile: 'bg-muted/60 text-muted-foreground ring-border',
    },
} as const

function StatusSkeleton() {
    return (
        <Panel>
            <div
                aria-busy="true"
                aria-label="Reading platform state"
                className="flex items-start gap-4 px-4 py-4 sm:px-5"
            >
                <Skeleton className="size-10 shrink-0 rounded-lg" />
                <div className="flex-1 space-y-2">
                    <Skeleton className="h-3 w-24" />
                    <Skeleton className="h-5 w-72 max-w-full" />
                    <Skeleton className="h-4 w-96 max-w-full" />
                </div>
                <Skeleton className="hidden h-4 w-32 sm:block" />
            </div>
        </Panel>
    )
}

/**
 * Platform status — the page's thesis, in one band.
 *
 * One sentence about the state of the platform and the single fleet figure it
 * rests on (`evidence`). Anything that needs the operator is a row in the
 * attention queue below; this band never restates a row.
 */
export function PlatformStatus({
    verdict,
    evidence,
    onRetry,
}: {
    verdict: PlatformVerdict
    evidence?: ReactNode
    onRetry: () => void
}) {
    if (verdict.level === 'loading') return <StatusSkeleton />

    const style = LEVEL[verdict.level]
    const Icon = style.icon
    return (
        <Panel>
            <div className="flex flex-wrap items-start gap-4 px-4 py-4 sm:px-5">
                <div
                    className={cn(
                        'flex size-10 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset',
                        style.tile
                    )}
                >
                    <Icon className="size-5" aria-hidden />
                </div>

                <div className="min-w-0 flex-1">
                    <p
                        className={cn(
                            'text-[11px] font-medium tracking-[0.18em] uppercase',
                            style.text
                        )}
                    >
                        {style.label}
                    </p>
                    <div role="status">
                        <h2 className="font-display mt-0.5 text-lg font-semibold tracking-tight text-balance sm:text-xl">
                            {verdict.headline}
                        </h2>
                        {verdict.detail ? (
                            <p className="text-muted-foreground mt-1 max-w-2xl text-sm text-pretty">
                                {verdict.detail}
                            </p>
                        ) : null}
                    </div>
                </div>

                <div className="flex items-center gap-3">
                    {evidence ? (
                        <p className="text-muted-foreground text-right text-xs tabular-nums">
                            {evidence}
                        </p>
                    ) : null}
                    {verdict.level === 'unknown' ? (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={onRetry}
                        >
                            Retry
                        </Button>
                    ) : null}
                </div>
            </div>
        </Panel>
    )
}
