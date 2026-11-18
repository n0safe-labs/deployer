'use client'

import { Check, Circle } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { Time } from '@/components/dashboard/relative-time'
import { cn } from '@/lib/utils'
import { AuthDashboardNodes, Setup } from '@/routes'

import type { SetupStep, Thesis, ThesisLevel } from '../_utils/thesis'

const LEVEL: Record<
    ThesisLevel,
    { glyph: string; text: string; rule: string }
> = {
    loading: { glyph: '·', text: 'text-muted-foreground', rule: 'border-border' },
    healthy: {
        glyph: '●',
        text: 'text-status-live',
        rule: 'border-status-live',
    },
    attention: {
        glyph: '▲',
        text: 'text-status-pending',
        rule: 'border-status-pending',
    },
    critical: {
        glyph: '■',
        text: 'text-status-danger',
        rule: 'border-status-danger',
    },
    unknown: {
        glyph: '○',
        text: 'text-muted-foreground',
        rule: 'border-border',
    },
    'first-run': {
        glyph: '◇',
        text: 'text-foreground',
        rule: 'border-border',
    },
}

/**
 * The state band — the page's thesis, and the first content in `<main>`.
 *
 * No panel, no icon tile, no page title above it: the level word is the top
 * line, the sentence aggregates, and the ledger under it says what was read and
 * what was not. `Retry` exists only for `unknown`; every other level has a
 * working source behind it, so a retry there would be decoration.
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
            <div
                aria-busy="true"
                className="border-border flex h-[88px] items-center border-l-2 pl-4"
            >
                <p className="text-muted-foreground text-sm">
                    Reading platform state…
                </p>
            </div>
        )
    }

    const style = LEVEL[thesis.level]
    const firstRun = thesis.level === 'first-run'
    const ledger = thesis.notChecked.length
        ? `not checked: ${thesis.notChecked.join(' · ')}${
              firstRun ? ' — no node exists to read them' : ''
          }`
        : `read: ${thesis.read.join(' · ')}`

    return (
        <section
            aria-labelledby="thesis-word"
            className={cn('border-l-2 pl-4', style.rule)}
        >
            <p
                id="thesis-word"
                className={cn(
                    'text-[11px] font-medium tracking-[0.18em] uppercase',
                    style.text
                )}
            >
                <span aria-hidden>{style.glyph}</span> {thesis.word}
            </p>
            <p className="font-display mt-1 text-xl leading-tight tracking-tight text-balance">
                {thesis.sentence}
            </p>

            {firstRun ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button asChild size="sm">
                        <AuthDashboardNodes.Link>Join a node</AuthDashboardNodes.Link>
                    </Button>
                    <Button asChild size="sm" variant="outline">
                        <Setup.Link>Setup guide</Setup.Link>
                    </Button>
                </div>
            ) : null}

            {steps ? (
                <ol className="text-muted-foreground mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    {steps.map((step) => (
                        <li key={step.id} className="flex items-center gap-1.5">
                            {step.done ? (
                                <Check
                                    className="text-status-live size-3.5"
                                    aria-hidden
                                />
                            ) : (
                                <Circle
                                    className="text-muted-foreground/60 size-3.5"
                                    aria-hidden
                                />
                            )}
                            <span
                                className={
                                    step.done ? 'line-through' : undefined
                                }
                            >
                                {step.label}
                            </span>
                        </li>
                    ))}
                </ol>
            ) : null}

            <div className="text-muted-foreground mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs">
                <span className="min-w-0">{ledger}</span>
                <span className="flex items-center gap-3">
                    {asOf ? <Time iso={asOf} className="tabular-nums" /> : null}
                    {thesis.level === 'unknown' ? (
                        <Button
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-xs"
                            onClick={onRetry}
                        >
                            Retry
                        </Button>
                    ) : null}
                </span>
            </div>

            {firstRun ? (
                <p className="text-muted-foreground mt-3 text-sm">
                    Deployments appear here after the first node joins.
                </p>
            ) : null}
        </section>
    )
}
