'use client'

import {
    Tooltip,
    TooltipContent,
    TooltipTrigger,
} from '@n0safe-labs/ui/components/shadcn/tooltip'

import { useClusterSnapshot } from '@/domains/cluster/hooks'

import { StatusDot, type StatusTone } from './status'

interface LiveStatusCopy {
    tone: StatusTone
    label: string
    explanation: string
}

/** Pure mapping, exported for tests. */
export function liveStatusCopy(state: {
    isError: boolean
    isPending: boolean
    connected: boolean
}): LiveStatusCopy {
    if (state.isError) {
        return {
            tone: 'danger',
            label: 'Control plane: unreachable',
            explanation:
                'Control plane: unreachable. The platform API is not answering, so cluster data may be stale. It retries automatically.',
        }
    }
    if (state.isPending) {
        return {
            tone: 'pending',
            label: 'Control plane: checking…',
            explanation:
                'Checking whether the cluster control plane is reachable. Cluster data may be stale until the API answers.',
        }
    }
    if (state.connected) {
        return {
            tone: 'live',
            label: 'Control plane: reachable',
            explanation:
                'Control plane: reachable. This measures whether the cluster control plane answers through the platform API; it does not mean this page updates itself.',
        }
    }
    return {
        tone: 'neutral',
        label: 'Control plane: no manager',
        explanation:
            'The platform API answers, but the cluster control plane reports no active manager, so cluster data may be stale.',
    }
}

/**
 * HeaderLiveStatus — reports control-plane reachability on every dashboard page.
 * Reads the cluster snapshot and explains in a tooltip what that indicator does
 * and does not measure. Visible at every width: a dot on phones, dot + label
 * from `sm` up. It is not a live region — the shell owns the only one
 * (`PageAnnouncer`), and a lamp that re-announces every poll is noise; the
 * sentence is still available to a screen reader on focus.
 */
export function HeaderLiveStatus() {
    const { data: snapshot, isPending, isError } = useClusterSnapshot()
    const copy = liveStatusCopy({
        isError,
        isPending,
        connected: snapshot?.controlAvailable === true,
    })

    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <span
                    tabIndex={0}
                    className="border-border/60 bg-background/60 text-foreground focus-visible:ring-ring inline-flex shrink-0 items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium focus-visible:ring-2 focus-visible:outline-none max-md:min-h-11 max-md:px-3"
                >
                    <StatusDot tone={copy.tone} pulse={isPending} />
                    <span className="sr-only sm:not-sr-only">{copy.label}</span>
                    <span className="sr-only">{copy.explanation}</span>
                </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-64 text-sm">
                {copy.explanation}
            </TooltipContent>
        </Tooltip>
    )
}
