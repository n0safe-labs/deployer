import { cn } from '@/lib/utils'

import type { ReactNode } from 'react'

/**
 * What a stored field does, in the console's four-section configuration.
 * Shared by Runtime, Variables and Network — the vocabulary is the same on all
 * three, so it is defined once (wave-4/09 §3: every row carries exactly one).
 */
export type ConfigEffect = 'now' | 'next-deploy' | 'inert'

const EFFECT: Record<ConfigEffect, { glyph: string; word: string }> = {
    now: { glyph: '●', word: 'now' },
    'next-deploy': { glyph: '◐', word: 'next deploy' },
    inert: { glyph: '○', word: 'inert' },
}

/**
 * The effect as a word, never colour-only. The sentence that explains it is the
 * field's visible hint — not a `title` nobody sees on a phone.
 */
export function EffectTag({
    effect,
    className,
}: {
    effect: ConfigEffect
    className?: string
}) {
    const { glyph, word } = EFFECT[effect]
    return (
        <span
            data-effect={effect}
            className={cn(
                'text-muted-foreground shrink-0 text-xs tabular-nums',
                className
            )}
        >
            <span aria-hidden="true">{glyph}</span> {word}
        </span>
    )
}

/** `FormField` label with its effect at the end of the line. */
export function EffectLabel({
    children,
    effect,
}: {
    children: ReactNode
    effect: ConfigEffect
}) {
    return (
        <span className="flex w-full items-center justify-between gap-3">
            <span>{children}</span>
            <EffectTag effect={effect} />
        </span>
    )
}
