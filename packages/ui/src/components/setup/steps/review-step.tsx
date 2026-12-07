'use client'

import { TriangleAlert } from 'lucide-react'

import { StepHeader } from '@deployer/ui/components/setup/step-layout'
import { StepFooter } from '@deployer/ui/components/setup/wizard-footer'
import { sentence } from '@deployer/ui/components/setup/wizard-validation'

export interface ReviewRow {
    label: string
    value: string
}

interface Props {
    /** What this install will do, in the order the operator decided it. */
    rows: readonly ReviewRow[]
    /** Plain-language consequences, so nothing irreversible starts by surprise. */
    willDo: readonly string[]
    /**
     * What still blocks the install (from `startBlockers`). Non-empty means Start
     * is disabled and the screen says what to go back and fill in.
     */
    blockers: readonly string[]
    /** Label of the confirm button: it names the action, not "Continue". */
    startLabel: string
    onBack: () => void
    onStart: () => void
}

/**
 * The last form before anything is provisioned. Every earlier step only
 * collects; this one is the single place where the operator commits, so the
 * button here is the only control in the wizard that starts a run.
 */
export function ReviewStep({
    rows,
    willDo,
    blockers,
    startLabel,
    onBack,
    onStart,
}: Props) {
    const blocked = blockers.length > 0
    return (
        <div className="flex flex-col gap-6">
            <StepHeader
                eyebrow="Last step before install"
                title="Review and start"
                description="Nothing has changed yet. Check your choices, then start the installation."
            />

            {blocked ? (
                <div
                    role="alert"
                    className="border-destructive/30 bg-destructive/[0.05] flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm"
                >
                    <TriangleAlert
                        className="text-destructive mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                    />
                    <span>
                        Something required is missing:{' '}
                        <span className="font-medium">
                            {sentence(blockers)}
                        </span>
                        . Go back to add it.
                    </span>
                </div>
            ) : null}

            <dl className="border-border/70 divide-border/60 divide-y rounded-xl border">
                {rows.map((row) => (
                    <div
                        key={row.label}
                        className="flex items-baseline justify-between gap-4 px-4 py-3 text-sm"
                    >
                        <dt className="text-muted-foreground">{row.label}</dt>
                        <dd
                            className="truncate text-right font-medium"
                            title={row.value}
                        >
                            {row.value}
                        </dd>
                    </div>
                ))}
            </dl>

            <div className="flex flex-col gap-2">
                <h3 className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                    What happens next
                </h3>
                <ol className="text-muted-foreground flex list-decimal flex-col gap-1 pl-5 text-sm">
                    {willDo.map((item) => (
                        <li key={item}>{item}</li>
                    ))}
                </ol>
            </div>

            <StepFooter
                back={{ onClick: onBack }}
                next={{
                    label: startLabel,
                    icon: 'start',
                    onClick: onStart,
                    disabled: blocked,
                    disabledReason: blocked
                        ? `Missing: ${sentence(blockers)}.`
                        : undefined,
                }}
            />
        </div>
    )
}
