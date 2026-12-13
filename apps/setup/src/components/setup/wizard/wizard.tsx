'use client'

import { ArrowLeft } from 'lucide-react'
import {
    useCallback,
    useEffect,
    useReducer,
    useRef,
    useState,
    type ReactNode,
} from 'react'

import type { SetupInitializeInput } from '@deployer/contracts-entities'
import { Button, cn } from '@deployer/ui/dashboard'

import {
    buildTrigger,
    initialState,
    reduce,
    startBlockers,
    stepProblem,
    stepsFor,
    type Draft,
    type StepId,
} from '@/lib/setup/machine/machine'
import { sentence } from '@/lib/setup/core/validation'

import { usePublishRoute } from '../../shell/route-context'

import { StepRail } from './step-rail'
import {
    AccountStep,
    DatabaseStep,
    JoinStep,
    ReviewStep,
    ServerStep,
    StartStep,
} from '../screens/steps'

interface Props {
    initialDraft: Draft
    /** Where to open: `review` when the operator comes back to change an answer. */
    initialStep?: StepId
    /** The operator confirmed: the complete, validated payload, and the draft it came from. */
    onStart: (input: SetupInitializeInput, draft: Draft) => void
    /** Why the last attempt did not start (a refusal), shown above the form. */
    notice?: ReactNode
    /** The server's own origin, sent as `serverUrl` so the node knows where to return to. */
    serverUrl: string
    /** What setup found on this machine, shown above the first choice. */
    facts?: ReactNode
}

const FORM_ID = 'wizard-form'

const COPY: Record<StepId, { title: string; description: string }> = {
    start: {
        title: 'How do you want to start?',
        description:
            'Start a new platform on this server, or add it to one you already run.',
    },
    server: {
        title: 'Set up this server',
        description:
            'How this server takes part in the cluster, and whether it runs the web dashboard.',
    },
    database: {
        title: 'Where should the data live?',
        description: 'The platform keeps its state in PostgreSQL.',
    },
    account: {
        title: 'Create the admin account',
        description:
            'You sign in with it and manage every node of the platform from it.',
    },
    join: {
        title: 'Join the cluster',
        description:
            'Paste the join token from a node already in the cluster, and choose the role this server takes.',
    },
    review: {
        title: 'Review and start',
        description:
            'Nothing has changed yet. This is what the installation will do to this server.',
    },
}

/**
 * The interactive wizard: a reducer for the answers, one form, one action bar.
 *
 * It knows nothing about the server or about a run in progress: it collects a valid draft and hands
 * a complete payload to `onStart`. What the page shows around it (loading, done, running) is decided
 * one level up from the server's state, so this component can never be on screen over a finished
 * install.
 *
 * The reducer refuses to advance past a step whose required data is missing, and the buttons are
 * disabled from the same `stepProblem`, so what you see and what is enforced cannot drift apart.
 */
export function Wizard({
    initialDraft,
    initialStep = 'start',
    onStart,
    notice,
    serverUrl,
    facts,
}: Props) {
    const [state, dispatch] = useReducer(reduce, initialDraft, (draft) => ({
        ...initialState(draft),
        step: initialStep,
    }))
    // Keyed by step: advancing (or going back) is a new attempt, so no effect
    // has to reset this after the render that changed `step`.
    const [attemptedStep, setAttemptedStep] = useState<StepId | null>(null)
    const [checking, setChecking] = useState(false)
    const bodyRef = useRef<HTMLDivElement | null>(null)

    const { draft, step } = state
    const attempted = attemptedStep === step
    const steps = stepsFor(draft.mode)
    const index = steps.indexOf(step)
    const problem = stepProblem(step, draft)
    const isReview = step === 'review'
    // Steps with text inputs are real forms, so Enter submits them. The others (choice lists, the
    // review) are not: the first screen embeds the mesh section, which has forms of its own, and
    // forms cannot nest.
    const formStep =
        step === 'account' || step === 'join' || step === 'database'
    const blockers = isReview ? startBlockers(draft) : []

    const patch = useCallback((change: Partial<Draft>) => {
        dispatch({ type: 'patch', patch: change })
    }, [])

    // One focus move per step: the heading is the first thing a keyboard or screen-reader user
    // lands on. Errors are only demanded after an attempt.
    useEffect(() => {
        const heading = bodyRef.current?.querySelector('h2')
        if (heading) {
            heading.tabIndex = -1
            heading.focus({ preventScroll: true })
        }
    }, [step])

    const advance = () => {
        if (isReview) {
            // Checked again here, not only by the disabled button: an incomplete draft must never
            // reach the server whatever the UI state was.
            const input = buildTrigger(draft, serverUrl)
            if (input !== null) onStart(input, draft)
            return
        }
        if (problem !== null || checking) {
            // Show every error, and put the keyboard on the first one.
            setAttemptedStep(step)
            requestAnimationFrame(() => {
                bodyRef.current
                    ?.querySelector<HTMLElement>('[aria-invalid="true"]')
                    ?.focus()
            })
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
                        facts={facts}
                        onChoose={(mode) => {
                            dispatch({ type: 'choose-mode', mode })
                        }}
                    />
                )
            case 'server':
                return <ServerStep draft={draft} patch={patch} />
            case 'database':
                return (
                    <DatabaseStep
                        draft={draft}
                        patch={patch}
                        onChecking={setChecking}
                    />
                )
            case 'account':
                return (
                    <AccountStep
                        draft={draft}
                        patch={patch}
                        attempted={attempted}
                    />
                )
            case 'join':
                return (
                    <JoinStep
                        draft={draft}
                        patch={patch}
                        attempted={attempted}
                    />
                )
            case 'review':
                return (
                    <ReviewStep
                        draft={draft}
                        blockers={blockers}
                        onEdit={(target) => {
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
    // Continue stays pressable on a step with a problem: pressing it (or Enter in a field) is what
    // shows the errors. A disabled submit button would swallow Enter and explain nothing. The
    // reducer refuses to advance either way.
    const disabled = isReview ? blockers.length > 0 : checking
    const reason = isReview
        ? blockers.length > 0
            ? `Missing: ${sentence(blockers)}.`
            : null
        : checking
          ? 'Checking the connection…'
          : problem
    const reasonId = 'wizard-reason'
    const copy = COPY[step]

    usePublishRoute(steps, index, (target) => {
        dispatch({ type: 'go', step: target })
    })

    return (
        <div className="space-y-6">
            <StepRail steps={steps} current={index} />
            {notice}
            <div ref={bodyRef}>
                <section key={step} aria-labelledby="wizard-title">
                    <header className="space-y-2">
                        <h2
                            id="wizard-title"
                            className="font-display text-[2.25rem] leading-[1.05] font-bold"
                        >
                            {copy.title}
                        </h2>
                        <p className="text-muted-foreground max-w-[52ch] text-base leading-6">
                            {copy.description}
                        </p>
                    </header>
                    <div className="mt-8">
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
                    <footer className="border-border mt-10 flex flex-col gap-3 border-t pt-6 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                            {index > 0 ? (
                                <Button
                                    variant="quiet"
                                    iconStart={<ArrowLeft aria-hidden />}
                                    onClick={() => {
                                        dispatch({ type: 'back' })
                                    }}
                                >
                                    Back
                                </Button>
                            ) : null}
                        </div>
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                            <p
                                id={reasonId}
                                role="status"
                                aria-live="polite"
                                className={cn(
                                    'text-muted-foreground sm:max-w-64 sm:text-right',
                                    reason === null && 'sr-only'
                                )}
                            >
                                {reason}
                            </p>
                            <Button
                                variant="primary"
                                size="lg"
                                type={formStep ? 'submit' : 'button'}
                                form={formStep ? FORM_ID : undefined}
                                disabled={disabled}
                                aria-describedby={
                                    reason === null ? undefined : reasonId
                                }
                                onClick={formStep ? undefined : advance}
                            >
                                {nextLabel}
                            </Button>
                        </div>
                    </footer>
                </section>
            </div>
        </div>
    )
}
