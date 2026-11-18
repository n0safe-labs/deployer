import { formatPercent } from '@/lib/format'
import { formatAbsolute } from '@/lib/format/time'
import { cn } from '@/lib/utils'

import { formatCpu, formatMemory, type CapacityLedger } from '../_utils/capacity'

import type { NodeMetrics } from '../_utils/node-metrics'

/**
 * One bar, two numbers, one optional measurement. The filled part is committed
 * (a record); the 2 px tick is the engine's own CPU sample and exists only when
 * the node reported one — a missing sample prints nothing, never 0 %.
 */
export function CapacityMeter({
    ledger,
    metrics,
    className,
}: {
    ledger: CapacityLedger
    metrics?: NodeMetrics | null
    className?: string
}) {
    const { ceiling, committed, ratio } = ledger
    const hasCeiling = ceiling.cpuMillicores !== null || ceiling.memoryMb !== null
    if (!hasCeiling) {
        return (
            <span className={cn('text-muted-foreground text-xs', className)}>
                No ceiling recorded
            </span>
        )
    }

    const share = Math.min(Math.max(ratio ?? 0, 0), 1)
    const tone = ledger.overCommitted
        ? 'text-status-danger'
        : (ratio ?? 0) >= 0.8
          ? 'text-status-pending'
          : 'text-foreground'
    const fill = ledger.overCommitted
        ? 'bg-status-danger'
        : (ratio ?? 0) >= 0.8
          ? 'bg-status-pending'
          : 'bg-foreground/40'
    const usage =
        metrics !== null && metrics !== undefined && metrics.reportedAt !== ''
            ? Math.min(Math.max(metrics.cpuUsage, 0), 1)
            : null
    const usageText =
        usage === null
            ? 'no resource samples'
            : `${formatPercent(usage, { scale: 'fraction' })} CPU, reported ${formatAbsolute(metrics?.reportedAt)}`

    return (
        <div className={cn('space-y-1', className)}>
            <p className="sr-only">
                {formatCpu(committed.cpuMillicores)} of{' '}
                {formatCpu(ceiling.cpuMillicores)} committed,{' '}
                {formatCpu(ledger.headroom.cpuMillicores)} headroom, {usageText}.
            </p>
            <p className={cn('tabular-nums', tone)}>
                {formatCpu(committed.cpuMillicores)} /{' '}
                {formatCpu(ceiling.cpuMillicores)}
            </p>
            <div
                aria-hidden
                className="bg-muted relative h-0.5 w-24 overflow-visible rounded-full"
                title={usageText}
            >
                <span
                    className={cn('absolute inset-y-0 left-0 rounded-full', fill)}
                    style={{ width: `${String(share * 100)}%` }}
                />
                {ledger.overCommitted ? (
                    <span className="bg-status-danger absolute inset-y-0 right-0 w-0.5 rounded-full" />
                ) : null}
                {usage === null ? null : (
                    <span
                        className="bg-foreground absolute -inset-y-0.5 w-0.5 rounded-full"
                        style={{ left: `${String(usage * 100)}%` }}
                    />
                )}
            </div>
            <p className="text-muted-foreground tabular-nums">
                {formatMemory(committed.memoryMb)} /{' '}
                {formatMemory(ceiling.memoryMb)} memory
            </p>
        </div>
    )
}
