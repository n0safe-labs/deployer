import { cn } from '../lib/cn'

import type { Tone } from '../lib/types'

/** 0..100, NaN-safe. Exposed so callers and tests agree on what an out-of-range value means. */
export function clampPercent(value: number): number {
    if (!Number.isFinite(value)) return 0
    return Math.min(100, Math.max(0, value))
}

const FILL: Record<Tone, string> = {
    live: 'bg-live',
    motion: 'bg-motion',
    fault: 'bg-fault',
    idle: 'bg-idle',
}

/**
 * A determinate bar: it only exists when you KNOW the fraction (a rollout at 4 of 5 replicas, a
 * disk at 72%). When you do not know, show a status word instead of an animated stripe.
 *
 * `tone` defaults to `motion` because a progress bar is work in flight; use `idle`, `live` or
 * `fault` for capacity-style bars so orange keeps meaning "moving".
 */
export function ProgressBar({
    value,
    label,
    tone = 'motion',
    showValue = false,
    className,
}: {
    /** Percent, 0..100. */
    value: number
    /** What is progressing: becomes the accessible name. */
    label: string
    tone?: Tone
    showValue?: boolean
    className?: string
}) {
    const percent = clampPercent(value)
    return (
        <div className={cn('flex items-center gap-3', className)}>
            <div
                role="progressbar"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(percent)}
                className="bg-muted h-2 min-w-16 flex-1 overflow-hidden rounded-lg"
            >
                <div
                    className={cn('h-full rounded-lg', FILL[tone])}
                    style={{ width: `${String(percent)}%` }}
                />
            </div>
            {showValue ? (
                <span className="w-10 shrink-0 text-right text-sm">
                    {Math.round(percent)}%
                </span>
            ) : null}
        </div>
    )
}
