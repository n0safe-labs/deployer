'use client'

import { Panel, ReadError, SkeletonRows } from '@deployer/ui/dashboard'

import {
    useDismissGuide,
    useOnboardingState,
    useRunGuidedStep,
    useRunHealthSweep,
} from '../hooks'
import { isGuideVisible } from '../model'
import { GuidedFirstProject } from './guided-first-project'
import { HealthSweepReport } from './health-sweep-report'
import { OnboardingChecklist } from './onboarding-checklist'

/**
 * Board mounts for the onboarding panels.
 *
 * `GuidedBoardPanel` (main column) renders only when the server state says
 * the operator is eligible and has not completed the guide — an operator
 * with projects never sees it as blocking. `OnboardingSidePanels` (right
 * rail) is always available: the checklist and the health sweep, with honest
 * loading and unread states while the one `onboarding.state` read is in
 * flight or has failed. Both containers share that one deduped read.
 */

/** The guided panel, or nothing when the operator is not eligible. */
export function GuidedBoardPanel() {
    const state = useOnboardingState()
    const runStep = useRunGuidedStep()
    const dismiss = useDismissGuide()
    const data = state.data

    if (!isGuideVisible(data)) return null

    return (
        <GuidedFirstProject
            guided={data.guided}
            onRunStep={(stepId) => {
                runStep.mutate(stepId)
            }}
            runningStepId={
                runStep.isPending ? runStep.variables : null
            }
            onDismiss={() => {
                dismiss.mutate()
            }}
            dismissing={dismiss.isPending}
        />
    )
}

/** The checklist and health sweep panels, always present on the Board. */
export function OnboardingSidePanels() {
    const state = useOnboardingState()
    const sweep = useRunHealthSweep()
    const data = state.data
    const retry = () => void state.refetch()

    if (state.isPending) {
        return (
            <>
                <Panel title="Getting started">
                    <SkeletonRows rows={3} />
                </Panel>
                <Panel title="Health sweep">
                    <SkeletonRows rows={2} />
                </Panel>
            </>
        )
    }

    if (state.isError && data === undefined) {
        return (
            <>
                <Panel title="Getting started">
                    <ReadError
                        what="the onboarding checklist"
                        onRetry={retry}
                    />
                </Panel>
                <Panel title="Health sweep">
                    <ReadError what="the health sweep" onRetry={retry} />
                </Panel>
            </>
        )
    }

    if (data === undefined) return null

    return (
        <>
            <OnboardingChecklist items={data.checklist} />
            <HealthSweepReport
                report={data.healthSweep}
                onRunSweep={() => {
                    sweep.mutate()
                }}
                sweepRunning={sweep.isPending}
            />
        </>
    )
}
