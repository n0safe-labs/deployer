'use client'

import {
    AlertCircle,
    Check,
    CheckCircle2,
    Circle,
    Rocket,
    TriangleAlert,
} from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { Time } from '@/components/dashboard/relative-time'
import { cn } from '@/lib/utils'
import { AuthDashboardNodes, Setup } from '@/routes'

import type { SetupStep, Thesis, ThesisLevel } from '../_utils/thesis'
import type { LucideIcon } from 'lucide-react'

/**
 * One tone per level: the accent bar, the icon tile and the word chip share it,
 * so the card says its verdict before a word is read. Colour is never the only
 * signal — the level word and the sentence carry the same verdict in text.
 */
const LEVEL: Record<
    ThesisLevel,
    { icon: LucideIcon; bar: string; tile: string; chip: string }
> = {
    loading: {
        icon: Circle,
        bar: 'bg-border',
        tile: 'bg-muted text-muted-foreground',
        chip: 'bg-muted text-muted-foreground',
    },
    healthy: {
        icon: CheckCircle2,
        bar: 'bg-status-live',
        tile: 'bg-status-live/12 text-status-live',
        chip: 'bg-status-live/12 text-status-live',
    },
    attention: {
        icon: TriangleAlert,
        bar: 'bg-status-pending',
        tile: 'bg-status-pending/12 text-status-pending',
        chip: 'bg-status-pending/12 text-status-pending',
    },
    critical: {
        icon: AlertCircle,
        bar: 'bg-status-danger',
        tile: 'bg-status-danger/12 text-status-danger',
        chip: 'bg-status-danger/12 text-status-danger',
    },
    unknown: {
        icon: AlertCircle,
        bar: 'bg-border',
        tile: 'bg-muted text-muted-foreground',
        chip: 'bg-muted text-muted-foreground',
    },
    'first-run': {
        icon: Rocket,
        bar: 'bg-primary',
        tile: 'bg-primary/12 text-primary',
        chip: 'bg-primary/12 text-primary',
    },
}

const CARD =
    'bg-card border-border/60 relative overflow-hidden rounded-2xl border shadow-sm'

function LedgerGroup({
    label,
    items,
    tone,
}: {
    label: string
    items: readonly string[]
    tone: 'read' | 'missing'
}) {
    if (items.length === 0) return null
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground mr-1 text-xs font-medium">
                {label}
            </span>
            {items.map((item) => (
                <span
                    key={item}
                    className={cn(
                        'rounded-md px-2 py-0.5 text-xs font-medium',
                        tone === 'missing'
                            ? 'bg-status-pending/12 text-status-pending'
                            : 'bg-muted text-muted-foreground'
                    )}
                >
                    {item}
                </span>
            ))}
        </div>
    )
}

/**
 * The state band — the page's thesis, and the first content in `<main>`.
 *
 * A single status card: an icon tile and a level word, one aggregate sentence,
 * and a ledger that says what was read and what was not. `Retry` exists only for
 * `unknown`; every other level has a working source behind it, so a retry there
 * would be decoration.
 *
 * First run replaces the queue and the stream, so it carries the one exit
 * (`Join a node`), the setup guide and the four ticks — derived from resources,
 * never from a stored click.
 */
export function StateBand({
    thesis,
    asOf,
    steps,
    onRetry,
}: {
    thesis: Thesis
    /** The newest read's timestamp (`bff.attention.generatedAt`). */
    asOf?: string
    steps?: readonly SetupStep[]
    onRetry: () => void
}) {
    if (thesis.level === 'loading') {
        return (
            <div aria-busy="true" className={cn(CARD, 'p-6')}>
                <span
                    aria-hidden
                    className="bg-border absolute inset-x-0 top-0 h-1"
                />
                <div className="flex items-center gap-4">
                    <span className="bg-muted size-11 shrink-0 animate-pulse rounded-xl" />
                    <p className="text-muted-foreground text-sm">
                        Reading platform state…
                    </p>
                </div>
            </div>
        )
    }

    const style = LEVEL[thesis.level]
    const Icon = style.icon
    const firstRun = thesis.level === 'first-run'

    return (
        <section aria-labelledby="thesis-word" className={cn(CARD, 'p-5 sm:p-6')}>
            <span
                aria-hidden
                className={cn('absolute inset-x-0 top-0 h-1', style.bar)}
            />

            <div className="flex items-start gap-4">
                <span
                    aria-hidden
                    className={cn(
                        'flex size-11 shrink-0 items-center justify-center rounded-xl',
                        style.tile
                    )}
                >
                    <Icon className="size-6" />
                </span>

                <div className="min-w-0 flex-1 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <p
                            id="thesis-word"
                            className={cn(
                                'rounded-full px-2.5 py-0.5 text-xs font-semibold tracking-wide uppercase',
                                style.chip
                            )}
                        >
                            {thesis.word}
                        </p>
                        {asOf ? (
                            <span className="text-muted-foreground text-xs">
                                Updated{' '}
                                <Time iso={asOf} className="tabular-nums" />
                            </span>
                        ) : null}
                    </div>

                    <p className="font-display text-xl leading-snug font-semibold tracking-tight text-balance sm:text-2xl">
                        {thesis.sentence}
                    </p>

                    {firstRun ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                            <Button asChild>
                                <AuthDashboardNodes.Link>
                                    Join a node
                                </AuthDashboardNodes.Link>
                            </Button>
                            <Button asChild variant="outline">
                                <Setup.Link>Setup guide</Setup.Link>
                            </Button>
                        </div>
                    ) : null}

                    {steps ? (
                        <ol className="grid gap-2 pt-1 sm:grid-cols-2">
                            {steps.map((step) => (
                                <li
                                    key={step.id}
                                    className="bg-muted/40 flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm"
                                >
                                    {step.done ? (
                                        <Check
                                            className="text-status-live size-4 shrink-0"
                                            aria-hidden
                                        />
                                    ) : (
                                        <Circle
                                            className="text-muted-foreground/60 size-4 shrink-0"
                                            aria-hidden
                                        />
                                    )}
                                    <span
                                        className={
                                            step.done
                                                ? 'text-muted-foreground line-through'
                                                : undefined
                                        }
                                    >
                                        {step.label}
                                    </span>
                                </li>
                            ))}
                        </ol>
                    ) : null}

                    <div className="border-border/50 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-3">
                        <div className="flex min-w-0 flex-col gap-2">
                            <LedgerGroup
                                label="Not checked"
                                items={thesis.notChecked}
                                tone="missing"
                            />
                            <LedgerGroup
                                label="Read"
                                items={thesis.read}
                                tone="read"
                            />
                            {firstRun && thesis.notChecked.length > 0 ? (
                                <p className="text-muted-foreground text-xs">
                                    No node exists to read them.
                                </p>
                            ) : null}
                        </div>
                        {thesis.level === 'unknown' ? (
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={onRetry}
                            >
                                Retry
                            </Button>
                        ) : null}
                    </div>

                    {firstRun ? (
                        <p className="text-muted-foreground text-sm">
                            Deployments appear here after the first node joins.
                        </p>
                    ) : null}
                </div>
            </div>
        </section>
    )
}
