import { cn } from '../lib/cn'

import { sparklineGeometry } from './sparkline-model'

import type { Tone } from '../lib/types'

const STROKE: Record<Tone, string> = {
    live: 'text-live',
    motion: 'text-motion',
    fault: 'text-fault',
    idle: 'text-muted-foreground',
}

/**
 * A trend line from plain numbers. Pure SVG, no chart library, no axes: it shows the shape, and
 * time runs left-to-right in both writing directions (a data axis, not layout direction), and
 * the `label` says what it means ("CPU, last hour: 12% to 64%") because the shape alone cannot.
 */
export function Sparkline({
    values,
    label,
    width = 96,
    height = 24,
    tone = 'idle',
    area = false,
    className,
}: {
    values: readonly number[]
    /** Accessible description; required because the graphic carries no text. */
    label: string
    width?: number
    height?: number
    tone?: Tone
    /** Fill under the line. */
    area?: boolean
    className?: string
}) {
    const geometry = sparklineGeometry(values, width, height)
    if (geometry.line === null) {
        return (
            <span
                role="img"
                aria-label={`${label}: no data`}
                className="text-muted-foreground"
            >
                —
            </span>
        )
    }
    return (
        <svg
            role="img"
            aria-label={label}
            viewBox={`0 0 ${String(width)} ${String(height)}`}
            width={width}
            height={height}
            className={cn('shrink-0', STROKE[tone], className)}
        >
            {area && geometry.area ? (
                <path
                    d={geometry.area}
                    fill="currentColor"
                    opacity={0.12}
                    stroke="none"
                />
            ) : null}
            <path
                d={geometry.line}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            {geometry.last ? (
                <circle
                    cx={geometry.last.x}
                    cy={geometry.last.y}
                    r={2}
                    fill="currentColor"
                />
            ) : null}
        </svg>
    )
}
