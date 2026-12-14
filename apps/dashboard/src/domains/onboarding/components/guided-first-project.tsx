'use client'

import { Button, Panel, StatusMark } from '@deployer/ui/dashboard'

import type {
    GuidedFirstProjectView,
    GuidedStepId,
} from '@deployer/bff-contracts/modules/onboarding'

import { AppLink } from '@/lib/nav/app-link'
import { ServicesServiceId } from '@/routes'

import {
    guideStatusWord,
    guidedCreatedIds,
    guidedStepView,
    nextGuidedStepId,
} from '../model'

/**
 * The guided first project: one sample deployment, step by step.
 *
 * Each step says what it will create (title, description and detail from the
 * payload) BEFORE it runs. Only the next incomplete step carries a button.
 * Completion, failure and the created ids all come from the server state —
 * nothing is ticked locally, and a reload resumes from the same payload.
 */
export function GuidedFirstProject({
    guided,
    onRunStep,
    runningStepId,
    onDismiss,
    dismissing,
}: {
    guided: GuidedFirstProjectView
    onRunStep: (stepId: GuidedStepId) => void
    /** The step currently running server-side, or null. */
    runningStepId: GuidedStepId | null
    onDismiss: () => void
    dismissing: boolean
}) {
    const nextId = nextGuidedStepId(guided)
    const createdByStep = new Map(
        guidedCreatedIds(guided).map((entry) => [entry.stepId, entry])
    )

    return (
        <Panel
            title="Create your first project"
            meta={guideStatusWord(guided.status)}
            actions={
                <Button
                    variant="quiet"
                    size="sm"
                    loading={dismissing}
                    onClick={onDismiss}
                >
                    Dismiss guide
                </Button>
            }
        >
            {guided.sampleTemplateRef !== null ? (
                <p className="text-muted-foreground border-border border-b px-4 py-2 text-sm">
                    Sample:{' '}
                    <span className="text-foreground font-mono text-xs">
                        {guided.sampleTemplateRef}
                    </span>
                </p>
            ) : null}
            <ol className="divide-border divide-y">
                {guided.steps.map((step, index) => {
                    const view = guidedStepView(step)
                    const isNext = step.id === nextId
                    const created = createdByStep.get(step.id)
                    return (
                        <li
                            key={step.id}
                            className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-4"
                        >
                            <div className="min-w-0 flex-1 space-y-1">
                                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className="font-medium">
                                        {`${String(index + 1)}. ${step.title}`}
                                    </span>
                                    <StatusMark
                                        tone={view.tone}
                                        word={view.word}
                                    />
                                </p>
                                <p className="text-muted-foreground text-sm">
                                    {step.description}
                                </p>
                                {step.detail !== null ? (
                                    <p className="text-sm">{step.detail}</p>
                                ) : null}
                                {step.status === 'failed' &&
                                guided.lastError !== null ? (
                                    <p className="text-fault text-sm">
                                        {guided.lastError}
                                    </p>
                                ) : null}
                                {created !== undefined ? (
                                    <p className="text-muted-foreground text-sm">
                                        {`${created.label}: `}
                                        {created.stepId ===
                                        'create_service_from_sample' ? (
                                            <AppLink
                                                href={ServicesServiceId({
                                                    serviceId: created.id,
                                                })}
                                                className="text-primary font-medium hover:underline"
                                            >
                                                <span className="font-mono text-xs">
                                                    {created.id}
                                                </span>
                                            </AppLink>
                                        ) : (
                                            <span className="font-mono text-xs">
                                                {created.id}
                                            </span>
                                        )}
                                    </p>
                                ) : null}
                            </div>
                            {isNext ? (
                                <Button
                                    variant="primary"
                                    size="sm"
                                    loading={runningStepId === step.id}
                                    onClick={() => {
                                        onRunStep(step.id)
                                    }}
                                >
                                    {step.status === 'failed'
                                        ? 'Retry step'
                                        : 'Run step'}
                                </Button>
                            ) : null}
                        </li>
                    )
                })}
            </ol>
        </Panel>
    )
}
