'use client'

import { ProgressBar } from '@deployer/ui/dashboard'

import { STEP_LABEL, type StepId } from '@/lib/setup/machine/machine'

/**
 * Where you are in the install, on a screen too narrow for the sign.
 *
 * From `lg` up the route is drawn on the sign in the shell (`setup-shell.tsx`); this is the same
 * fact for a phone or a narrow window: one line and a determinate bar (the fraction is known).
 * Going back to a finished step is the Back button's job here.
 */
export function StepRail({
    steps,
    current,
}: {
    steps: readonly StepId[]
    /** Index of the current step in `steps`. */
    current: number
}) {
    // Before a path is chosen only `start` is known: "1 of 1" with a full bar would read as
    // finished. There is no route to show until the choice makes one.
    if (steps.length < 2) return null
    const label = STEP_LABEL[steps[current] ?? 'start']
    return (
        <div className="space-y-2 lg:hidden">
            <p>
                Step {current + 1} of {steps.length}:{' '}
                <span className="font-medium">{label}</span>
            </p>
            <ProgressBar
                value={((current + 1) / steps.length) * 100}
                label="Setup steps completed"
                tone="live"
            />
        </div>
    )
}
