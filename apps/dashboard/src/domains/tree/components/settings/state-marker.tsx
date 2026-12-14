import { Circle, Lock, Minus, Square } from 'lucide-react'

import { cn } from '@deployer/ui/dashboard'

import type {
    DescribedState,
    StateGlyph,
    StateRule,
} from './describe-state/describe-state'

/** The 2px rule down the left edge of a row. It is a border colour: none, container green, ink. */
export const RULE_CLASS: Record<StateRule, string> = {
    none: 'border-l-transparent',
    live: 'border-l-live',
    ink: 'border-l-foreground',
}

function Glyph({ glyph }: { glyph: StateGlyph }) {
    switch (glyph) {
        case 'ring':
            return (
                <Circle
                    aria-hidden
                    className="text-muted-foreground size-3.5 shrink-0"
                />
            )
        case 'dot':
            return (
                <Circle
                    aria-hidden
                    className="text-live size-3.5 shrink-0 fill-current"
                />
            )
        case 'square':
            return (
                <Square
                    aria-hidden
                    className="text-foreground size-3.5 shrink-0 fill-current"
                />
            )
        case 'lock':
            return (
                <Lock
                    aria-hidden
                    className="text-foreground size-3.5 shrink-0"
                />
            )
        case 'dash':
            return (
                <Minus
                    aria-hidden
                    className="text-muted-foreground size-3.5 shrink-0"
                />
            )
    }
}

/** The state of a setting as a glyph and a word. The glyph is decoration; the word is the state. */
export function StateMarker({
    state,
    className,
}: {
    state: DescribedState
    className?: string
}) {
    return (
        <span
            className={cn(
                'inline-flex shrink-0 items-center gap-1.5 text-xs',
                state.kind === 'own' ||
                    state.kind === 'locked-here' ||
                    state.kind === 'locked-above'
                    ? 'text-foreground font-medium'
                    : 'text-muted-foreground',
                className
            )}
        >
            <Glyph glyph={state.glyph} />
            {state.word}
        </span>
    )
}
