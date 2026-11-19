import { cn } from '@/lib/utils'

import { statusTextClasses, type StatusTone } from './status'

import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/**
 * StatStrip — the dense, single-row replacement for a 4-up KPI card grid.
 *
 * WHY THIS EXISTS
 * ---------------
 * A top-of-page strip of tall metric cards spends an enormous amount of ink to
 * communicate very little: each card surrounds one integer with a border,
 * padding, a title row, an icon and often a hover state. On a page whose real
 * content (a table, a timeline, a form) sits underneath, that strip is the
 * reason the thing people came for starts below the fold.
 *
 * This renders the same facts as one wrapping row: `icon label value · hint`.
 * It is denser, it survives narrow viewports by wrapping rather than stacking
 * four full-width cards, and it keeps the numbers visually subordinate to the
 * page's actual subject.
 *
 * USE IT FOR numbers that give the section below its scale. Not for navigation
 * (use a link), and not when the "value" is not a number.
 *
 * A11y: each pair is a plain label + value in reading order, and the value uses
 * `tabular-nums` so columns of figures line up. Deliberately NOT a `<dl>`: `<dt>`
 * and `<dd>` may not be separated by other elements, which would forbid the icon
 * and hint spans this component needs. A label sitting immediately before its
 * value reads correctly without it.
 */
export function StatStrip({
    children,
    className,
    /** Right-aligned trailing content, e.g. a single action link. */
    trailing,
    /**
     * Drop the border/fill. Use when the strip already sits inside a bordered
     * surface (a card footer, a table baseline) and its own chrome would nest
     * a second box inside the first.
     */
    bare = false,
    label,
}: {
    children: ReactNode
    className?: string
    trailing?: ReactNode
    bare?: boolean
    /** Accessible name for the group, e.g. "Services vitals". */
    label?: string
}) {
    return (
        <div
            role={label ? 'group' : undefined}
            aria-label={label}
            className={cn(
                'flex flex-wrap items-center gap-x-6 gap-y-3',
                !bare &&
                    'border-border/60 bg-card/30 rounded-xl border px-4 py-3',
                className
            )}
        >
            {children}
            {trailing ? <div className="ml-auto">{trailing}</div> : null}
        </div>
    )
}

/**
 * One label/value pair inside a `StatStrip`.
 *
 * Read-only by design: a strip summarises the section below it, and every page
 * that needs a link to that section already places one where the section is.
 * Making individual figures navigable turned them into unexplained jump targets.
 */
export function StatStripItem({
    icon: Icon,
    label,
    value,
    hint,
    tone,
    className,
    loading = false,
    title,
}: {
    icon?: LucideIcon
    label: string
    /** `undefined` renders an em dash — "unknown" is not "zero". */
    value: ReactNode
    hint?: ReactNode
    tone?: StatusTone
    className?: string
    /** Show a placeholder instead of the value while the number is being fetched. */
    loading?: boolean
    /** Native tooltip, e.g. the absolute time behind a relative one. */
    title?: string
}) {
    return (
        <div className={cn('flex items-center gap-2', className)} title={title}>
            {Icon ? (
                <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
            ) : null}
            <span className="text-muted-foreground text-xs">{label}</span>
            {loading ? (
                <span
                    role="status"
                    aria-label={`Loading ${label}`}
                    className="bg-muted/60 inline-block h-4 w-8 animate-pulse rounded motion-reduce:animate-none"
                />
            ) : (
                <span
                    className={cn(
                        'text-sm font-medium tabular-nums',
                        tone ? statusTextClasses[tone] : 'text-foreground'
                    )}
                >
                    {value ?? '—'}
                </span>
            )}
            {hint ? (
                <span className="text-muted-foreground hidden truncate text-xs sm:inline">
                    · {hint}
                </span>
            ) : null}
        </div>
    )
}
