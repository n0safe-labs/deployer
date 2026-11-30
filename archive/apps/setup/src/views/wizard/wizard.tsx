'use client'

import {
    useCallback,
    useEffect,
    useReducer,
    useRef,
    useState,
    type ReactNode,
} from 'react'

import type { SetupInitializeInput } from '@deployer/contracts-entities'
import type { SetupWizardApi } from '@deployer/ui/components/setup/types'

import {
    buildTrigger,
    initialState,
    reduce,
    startBlockers,
    STEP_LABEL,
    stepProblem,
    stepsFor,
    type Draft,
    type StepId,
} from './machine'
import { AccountStep } from './steps/account'
import { DashboardStep } from './steps/dashboard'
import { DatabaseStep } from './steps/database'
import { ReviewStep } from './steps/review'
import { RoleStep } from './steps/role'
import { StartStep } from './steps/start'
import { TokenStep } from './steps/token'
import { ActionBar, Card, ProgressBar } from './ui'
import { sentence } from './validation'

interface Props {
    api: SetupWizardApi
    initialDraft: Draft
    /** Where to open: `review` when the operator comes back to change an answer. */
    initialStep?: StepId
    /** The operator confirmed: the complete, validated payload, and the draft it came from. */
    onStart: (input: SetupInitializeInput, draft: Draft) => void
    /** Why the last attempt did not start (a refusal), shown above the form. */
    notice?: ReactNode
}

const FORM_ID = 'wizard-form'

/**
 * The interactive wizard: a reducer for the answers, one form, one action bar.
 *
 * It knows nothing about the server or about a run in progress; it collects a
 * valid draft and hands a complete payload to `onStart`. What the page shows
 * around it (loading, done, running) is decided one level up from the server's
 * state, so this component can never be on screen over a finished install.
 */
export function Wizard({
    api,
    initialDraft,
    initialStep = 'start',
    onStart,
    notice,
}: Props) {
    const [state, dispatch] = useReducer(reduce, initialDraft, (draft) => ({
        ...initialState(draft),
        step: initialStep,
    }))
    const [attempted, setAttempted] = useState(false)
    const [checking, setChecking] = useState(false)
    const bodyRef = useRef<HTMLDivElement | null>(null)

    const { draft, step } = state
    const steps = stepsFor(draft.mode)
    const index = steps.indexOf(step)
    const problem = stepProblem(step, draft)
    const isReview = step === 'review'
    // Steps with text inputs are real forms, so Enter submits them. The others
    // (choice cards, the review) are not: the first screen embeds the mesh
    // section, which has forms of its own, and forms cannot nest.
    const formStep = step === 'account' || step === 'token' || step === 'database'
    const blockers = isReview ? startBlockers(draft) : []

    const patch = useCallback((change: Partial<Draft>) => {
        dispatch({ type: 'patch', patch: change })
    }, [])

    // One focus move per step: the heading is the first thing a keyboard or
    // screen-reader user lands on. Errors are only demanded after an attempt.
    useEffect(() => {
        setAttempted(false)
        bodyRef.current?.querySelector('h2')?.focus({ preventScroll: true })
    }, [step])

    const advance = () => {
        if (isReview) {
            // Checked again here, not only by the disabled button: an incomplete
            // draft must never reach the server whatever the UI state was.
            const input = buildTrigger(draft, api.apiBaseUrl())
            if (input !== null) onStart(input, draft)
            return
        }
        if (problem !== null || checking) {
            setAttempted(true)
            return
        }
        dispatch({ type: 'next' })
    }

    const body = (() => {
        switch (step) {
            case 'start':
                return (
                    <StartStep
                        mode={draft.mode}
                        api={api}
                        onChoose={(mode) => {
                            dispatch({ type: 'choose-mode', mode })
                        }}
                    />
                )
            case 'cluster':
                return <RoleStep draft={draft} patch={patch} joining={false} />
            case 'role':
                return <RoleStep draft={draft} patch={patch} joining />
            case 'database':
                return (
                    <DatabaseStep
                        draft={draft}
                        patch={patch}
                        api={api}
                        onChecking={setChecking}
                    />
                )
            case 'dashboard':
                return <DashboardStep draft={draft} patch={patch} />
            case 'account':
                return (
                    <AccountStep draft={draft} patch={patch} attempted={attempted} />
                )
            case 'token':
                return (
                    <TokenStep draft={draft} patch={patch} attempted={attempted} />
                )
            case 'review':
                return (
                    <ReviewStep
                        draft={draft}
                        blockers={blockers}
                        onEdit={(target: StepId) => {
                            dispatch({ type: 'go', step: target })
                        }}
                    />
                )
        }
    })()

    const nextLabel = isReview
        ? draft.mode === 'remote'
            ? 'Join the cluster'
            : 'Start installation'
        : 'Continue'
    const disabled = isReview ? blockers.length > 0 : problem !== null || checking
    const reason = isReview
        ? blockers.length > 0
            ? `Missing: ${sentence(blockers)}.`
            : null
        : checking
          ? 'Checking the connection…'
          : problem

    return (
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
            {/* Reserved even before a path is chosen, so the card never shifts
                when the progress bar appears. */}
            <div className="min-h-[2.4rem]">
                {draft.mode === null ? null : (
                    <ProgressBar
                        steps={steps.map((id) => ({ id, label: STEP_LABEL[id] }))}
                        current={index}
                        onSelect={(target) => {
                            const id = steps[target]
                            if (id !== undefined) dispatch({ type: 'go', step: id })
                        }}
                    />
                )}
            </div>
            <Card
                resetKey={step}
                footer={
                    <ActionBar
                        onBack={
                            index > 0
                                ? () => {
                                      dispatch({ type: 'back' })
                                  }
                                : null
                        }
                        next={{
                            label: nextLabel,
                            icon: isReview ? 'start' : 'next',
                            form: formStep ? FORM_ID : undefined,
                            onClick: advance,
                            disabled,
                            reason,
                        }}
                    />
                }
            >
                <div ref={bodyRef} className="flex flex-col gap-6">
                    {notice}
                    {formStep ? (
                        <form
                            id={FORM_ID}
                            noValidate
                            onSubmit={(event) => {
                                event.preventDefault()
                                advance()
                            }}
                        >
                            {body}
                        </form>
                    ) : (
                        <div>{body}</div>
                    )}
                </div>
            </Card>
        </div>
    )
}
