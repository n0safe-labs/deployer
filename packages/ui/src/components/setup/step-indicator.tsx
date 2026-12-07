'use client'

import { Check } from 'lucide-react'

import { cn } from '@n0safe-labs/ui/lib/utils'

interface RailProps {
    current: number
    total: number
    labels: string[]
    /** Steps before `current` the operator may return to. */
    onSelect?: (index: number) => void
    /**
     * Show "of total". False before the operator picks a path: the number of
     * steps depends on that choice, and a total that later changes reads as a bug.
     */
    showTotal?: boolean
}

/**
 * The progress bar across the top of the wizard.
 *
 * One segment per step, so the whole journey is visible at a glance: finished
 * segments are filled, the current one is lit, the rest are quiet. Finished steps
 * are buttons that go back (every step keeps its values, so going back never
 * loses a field). From `md` up each segment carries its label; on a phone, where
 * seven labels cannot fit, it shows "Step 3 of 7 · Database" above the bar.
 */
export function StepIndicator({
    current,
    total,
    labels,
    onSelect,
    showTotal = true,
}: RailProps) {
    const position = Math.min(current + 1, total)
    return (
        <nav aria-label="Setup progress" className="flex flex-col gap-2.5">
            <p className="flex items-baseline justify-between text-xs md:hidden">
                <span className="text-muted-foreground">
                    Step {position}
                    {showTotal ? ` of ${String(total)}` : ''}
                </span>
                <span className="text-foreground font-medium">
                    {labels[current] ?? ''}
                </span>
            </p>
            <ol className="grid auto-cols-fr grid-flow-col gap-1.5 md:gap-3">
                {labels.map((label, index) => {
                    const state =
                        index < current
                            ? 'done'
                            : index === current
                              ? 'current'
                              : 'todo'
                    const clickable = state === 'done' && onSelect !== undefined
                    return (
                        <li
                            key={`${label}-${String(index)}`}
                            className="min-w-0"
                        >
                            <button
                                type="button"
                                disabled={!clickable}
                                onClick={() => {
                                    if (clickable) onSelect(index)
                                }}
                                aria-current={
                                    state === 'current' ? 'step' : undefined
                                }
                                className={cn(
                                    'group flex w-full flex-col gap-2 py-1 text-left',
                                    'focus-visible:ring-ring rounded-sm focus-visible:ring-2 focus-visible:outline-none',
                                    clickable
                                        ? 'cursor-pointer'
                                        : 'cursor-default'
                                )}
                            >
                                <span
                                    aria-hidden="true"
                                    className={cn(
                                        'h-1 w-full rounded-full transition-colors duration-300',
                                        state === 'todo'
                                            ? 'bg-border'
                                            : 'bg-primary',
                                        state === 'current' &&
                                            'shadow-[0_0_12px_color-mix(in_oklab,var(--primary)_55%,transparent)]'
                                    )}
                                />
                                <span
                                    className={cn(
                                        'hidden items-center gap-1 truncate text-xs transition-colors md:flex',
                                        state === 'current'
                                            ? 'text-foreground font-medium'
                                            : state === 'done'
                                              ? 'text-foreground/70 group-hover:text-foreground'
                                              : 'text-muted-foreground/70'
                                    )}
                                >
                                    {state === 'done' ? (
                                        <Check
                                            className="text-primary size-3 shrink-0"
                                            strokeWidth={3}
                                            aria-hidden="true"
                                        />
                                    ) : null}
                                    <span className="truncate">{label}</span>
                                </span>
                            </button>
                        </li>
                    )
                })}
            </ol>
        </nav>
    )
}

export interface SetupSummaryRow {
    label: string
    value: string | null
}

/**
 * "This install": the decisions already made, read back while the operator is
 * still in the wizard. It is not a second form — empty rows stay muted and say
 * what the next step will decide.
 */
export function SetupSummary({ rows }: { rows: readonly SetupSummaryRow[] }) {
    return (
        <aside className="border-border/70 bg-muted/20 flex flex-col gap-2.5 rounded-lg border p-4">
            <span className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                This install
            </span>
            <dl className="flex flex-col gap-2">
                {rows.map((row) => (
                    <div
                        key={row.label}
                        className="flex items-baseline justify-between gap-3 text-xs"
                    >
                        <dt className="text-muted-foreground/80">
                            {row.label}
                        </dt>
                        <dd
                            className={cn(
                                'truncate text-right font-medium',
                                row.value === null
                                    ? 'text-muted-foreground/50 font-normal'
                                    : 'text-foreground'
                            )}
                            title={row.value ?? undefined}
                        >
                            {row.value ?? 'not decided'}
                        </dd>
                    </div>
                ))}
            </dl>
        </aside>
    )
}
