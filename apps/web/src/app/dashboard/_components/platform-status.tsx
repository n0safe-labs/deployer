'use client'

import {
    CheckCircle2,
    CircleAlert,
    CircleHelp,
    OctagonAlert,
} from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { statusToneClasses, type StatusTone } from '@/components/dashboard'
import { cn } from '@/lib/utils'

import { Panel } from './panel'

import type { PlatformVerdict } from '../_utils/platform-verdict'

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

const EVIDENCE_LABEL = {
    live: 'Live',
    stale: 'No heartbeat',
    down: 'Down',
} as const

const EVIDENCE_CLASS = {
    live: 'bg-status-live',
    stale: 'bg-status-pending',
    down: 'bg-status-danger',
} as const

export interface RailNode {
    id: string
    hostname: string
    evidence: keyof typeof EVIDENCE_LABEL
    leader: boolean
}

export interface StatusFact {
    key: string
    label: string
    value: React.ReactNode
    tone?: StatusTone
}

/**
 * The signal rail: one tick per registered node, taller for the manager.
 *
 * This is the page's signature, and it is real data — a glance at the rail
 * answers "how many machines, and are any of them gone" without reading a
 * number. Colour is never the only signal: the count and the label sit next to
 * it, and each tick carries a title.
 */
function SignalRail({
    nodes,
    live,
    total,
}: {
    nodes: RailNode[]
    live: number
    total: number
}) {
    return (
        <div className="flex items-center gap-4">
            <div
                className="flex h-8 items-end gap-1"
                role="img"
                aria-label={`${String(live)} of ${String(total)} nodes live`}
            >
                {nodes.length === 0 ? (
                    <span className="bg-border mb-1 block h-px w-16" />
                ) : (
                    nodes.map((node) => (
                        <span
                            key={node.id}
                            title={`${node.hostname} — ${EVIDENCE_LABEL[node.evidence]}`}
                            className={cn(
                                'w-1.5 rounded-full',
                                EVIDENCE_CLASS[node.evidence],
                                node.leader ? 'h-7' : 'h-4',
                                node.evidence === 'live' && 'opacity-80'
                            )}
                        />
                    ))
                )}
            </div>
            <div className="text-right">
                <p className="font-display text-2xl leading-none font-semibold tabular-nums">
                    {live}
                    <span className="text-muted-foreground text-sm font-normal">
                        /{total}
                    </span>
                </p>
                <p className="text-muted-foreground mt-1 text-[11px] tracking-[0.14em] uppercase">
                    nodes live
                </p>
            </div>
        </div>
    )
}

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
                <Skeleton className="hidden h-8 w-32 sm:block" />
            </div>
            <div className="border-border/50 flex flex-wrap gap-2 border-t px-4 py-2.5 sm:px-5">
                {[0, 1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-6 w-32 rounded-md" />
                ))}
            </div>
        </Panel>
    )
}

/**
 * Platform status — the page's thesis, in one band.
 *
 * Not a KPI strip: one sentence about the state of the platform, the evidence
 * behind it, and the numbers that sentence rests on. When something needs the
 * operator, the concrete rows live directly below in `NeedsYou`.
 */
export function PlatformStatus({
    verdict,
    nodes,
    facts,
    onRetry,
}: {
    verdict: PlatformVerdict
    nodes: RailNode[]
    facts: StatusFact[]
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
                    <div className="hidden sm:block">
                        <SignalRail
                            nodes={nodes}
                            live={verdict.nodeSummary.live}
                            total={verdict.nodeSummary.total}
                        />
                    </div>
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

            {facts.length > 0 ? (
                <div className="border-border/50 flex flex-wrap items-center gap-2 border-t px-4 py-2.5 sm:px-5">
                    {facts.map((fact) => (
                        <span
                            key={fact.key}
                            className="border-border/60 bg-background/40 inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs"
                        >
                            <span
                                aria-hidden
                                className={cn(
                                    'size-1.5 rounded-full',
                                    fact.tone
                                        ? statusToneClasses[fact.tone]
                                        : 'bg-status-idle'
                                )}
                            />
                            <span className="text-muted-foreground">
                                {fact.label}
                            </span>
                            <span className="text-foreground font-medium tabular-nums">
                                {fact.value}
                            </span>
                        </span>
                    ))}
                </div>
            ) : null}
        </Panel>
    )
}
