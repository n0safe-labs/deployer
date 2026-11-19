'use client'

import { Check } from 'lucide-react'

import { cn } from '@n0safe-labs/ui/lib/utils'

interface RailProps {
    current: number
    total: number
    labels: string[]
    /** Steps before `current` the operator may return to. */
    onSelect?: (index: number) => void
}

/**
 * The commissioning rail: every step is a node lamp on one hairline.
 *
 * Completed steps are filled and clickable (going back never loses a field —
 * each step receives its initial values from the wizard state). The current
 * lamp carries the single lit accent of the surface; later steps stay hollow.
 * On narrow screens the labels collapse to a numbered strip so the form keeps
 * the viewport.
 */
export function StepIndicator({ current, total, labels, onSelect }: RailProps) {
    return (
        <nav aria-label="Setup steps" className="flex flex-col gap-3">
            <div className="text-muted-foreground flex items-center justify-between font-mono text-[10px] tracking-[0.18em] uppercase">
                <span>
                    Step {Math.min(current + 1, total)} / {total}
                </span>
                <span className="text-foreground/80">
                    {labels[current] ?? ''}
                </span>
            </div>

            {/* Narrow: one hairline of lamps, like the progress bar it replaces. */}
            <ol className="flex gap-1.5 lg:hidden">
                {Array.from({ length: total }).map((_, index) => (
                    <li
                        key={index}
                        className={cn(
                            'h-1 flex-1 rounded-full transition-all duration-500',
                            index < current && 'bg-primary',
                            index === current &&
                                'bg-primary shadow-[0_0_12px_var(--primary)]',
                            index > current && 'bg-border/80'
                        )}
                    />
                ))}
            </ol>

            {/* Desktop: the vertical rail, one lamp per step with its label. */}
            <ol className="relative hidden flex-col gap-0 lg:flex">
                <span
                    aria-hidden
                    className="bg-border/70 absolute top-3 bottom-3 left-[5px] w-px"
                />
                {labels.map((label, index) => {
                    const state =
                        index < current
                            ? 'done'
                            : index === current
                              ? 'current'
                              : 'todo'
                    const clickable =
                        state === 'done' && onSelect !== undefined
                    return (
                        <li key={`${label}-${String(index)}`}>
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
                                    'group relative flex w-full items-center gap-3 rounded-md py-2.5 pr-2 text-left transition-colors',
                                    clickable
                                        ? 'hover:bg-muted/50 cursor-pointer'
                                        : 'cursor-default'
                                )}
                            >
                                <span
                                    className={cn(
                                        'relative z-10 flex size-[11px] shrink-0 items-center justify-center rounded-full border transition-all duration-300',
                                        state === 'done' &&
                                            'border-primary bg-primary text-primary-foreground',
                                        state === 'current' &&
                                            'border-primary bg-background shadow-[0_0_0_4px_rgba(167,139,250,0.18)]',
                                        state === 'todo' &&
                                            'border-border bg-background'
                                    )}
                                >
                                    {state === 'done' ? (
                                        <Check
                                            className="size-2.5"
                                            strokeWidth={3}
                                            aria-hidden
                                        />
                                    ) : null}
                                    {state === 'current' ? (
                                        <span className="bg-primary size-1.5 rounded-full" />
                                    ) : null}
                                </span>
                                <span
                                    className={cn(
                                        'truncate text-sm transition-colors',
                                        state === 'current'
                                            ? 'text-foreground font-medium'
                                            : state === 'done'
                                              ? 'text-foreground/70 group-hover:text-foreground'
                                              : 'text-muted-foreground/70'
                                    )}
                                >
                                    {label}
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
