import { cn } from '../lib/cn'
import { deploymentStatus, healthStatus } from '../lib/status/status'

import type { Tone } from '../lib/types'

const TEXT: Record<Tone, string> = {
    live: 'text-live',
    motion: 'text-motion',
    fault: 'text-fault',
    idle: 'text-idle',
}

const SOFT: Record<Tone, string> = {
    live: 'bg-live-soft',
    motion: 'bg-motion-soft',
    fault: 'bg-fault-soft',
    idle: 'bg-muted',
}

/** One shape per tone, so state survives greyscale: filled disc, half disc, triangle, ring. */
function Shape({ tone }: { tone: Tone }) {
    return (
        <svg
            aria-hidden
            viewBox="0 0 10 10"
            width={10}
            height={10}
            className={cn('shrink-0', TEXT[tone])}
        >
            {tone === 'live' ? (
                <circle cx="5" cy="5" r="4.5" fill="currentColor" />
            ) : null}
            {tone === 'motion' ? (
                <>
                    <circle
                        cx="5"
                        cy="5"
                        r="4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                    />
                    <path d="M5 1a4 4 0 0 1 0 8z" fill="currentColor" />
                </>
            ) : null}
            {tone === 'fault' ? (
                <path d="M5 .5 9.75 9.5H.25z" fill="currentColor" />
            ) : null}
            {tone === 'idle' ? (
                <circle
                    cx="5"
                    cy="5"
                    r="4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                />
            ) : null}
        </svg>
    )
}

/**
 * A state, said twice: a shape and a word. The shape carries the colour (live = filled disc,
 * motion = half disc, fault = triangle, idle = ring) and the word stays in the text colour, so
 * the state reads the same in greyscale, to a screen reader, and with orange at its lowest
 * contrast. Orange (`motion`) means work in flight and nothing else.
 *
 * ```tsx
 * <StatusMark tone="fault" word="Failed" />
 * ```
 */
export function StatusMark({
    tone,
    word,
    className,
}: {
    tone: Tone
    word: string
    className?: string
}) {
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap',
                tone === 'idle' && 'text-muted-foreground',
                className
            )}
        >
            <Shape tone={tone} />
            {word}
        </span>
    )
}

/** The same mark on a soft tinted pill, for headers and cards where it needs to stand out. */
export function StatusBadge({
    tone,
    word,
    className,
}: {
    tone: Tone
    word: string
    className?: string
}) {
    return (
        <span
            className={cn(
                'inline-flex h-6 items-center gap-1.5 rounded-lg px-2 text-sm font-medium whitespace-nowrap',
                SOFT[tone],
                className
            )}
        >
            <Shape tone={tone} />
            {word}
        </span>
    )
}

/** A deployment status string ("building", "success"…) through the shared word table. */
export function DeploymentStatusMark({
    status,
    className,
}: {
    status: string
    className?: string
}) {
    const model = deploymentStatus(status)
    return (
        <StatusMark tone={model.tone} word={model.word} className={className} />
    )
}

/** A health string ("healthy", "draining"…) through the shared word table. */
export function HealthStatusMark({
    status,
    className,
}: {
    status: string
    className?: string
}) {
    const model = healthStatus(status)
    return (
        <StatusMark tone={model.tone} word={model.word} className={className} />
    )
}
