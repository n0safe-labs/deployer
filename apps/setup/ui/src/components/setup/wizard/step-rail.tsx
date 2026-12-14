import { ProgressBar } from '@deployer/ui/dashboard'

import { STEP_LABEL, type StepId } from '@/lib/machine'

/**
 * Where you are in the install, on a screen too narrow for the sign.
 *
 * From `lg` up the route is drawn on the sign in the shell; this is the same
 * fact for a phone or a narrow window: one line and a determinate bar.
 */
export function StepRail({
    steps,
    current,
}: {
    steps: readonly StepId[]
    current: number
}) {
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
