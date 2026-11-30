'use client'

import { useQueryClient } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type {
    SetupInitializeInput,
    SetupStreamEvent,
} from '@deployer/contracts-entities'
import type { SetupPreflightReport } from '@deployer/bff-contracts'
import type { ProgressStepContext } from '@deployer/ui/components/setup/steps/progress-step'
import type { SetupWizardApi } from '@deployer/ui/components/setup/types'

import { PreflightList } from '@/views/components/preflight-list'
import type { SetupDraft } from '@/views/lib/draft'

import { draftFromSaved, type Draft } from './machine'
import { DoneScreen, LoadingScreen, RunningScreen } from './screens'
import {
    classifyTriggerFailure,
    deriveSurface,
    isInFlight,
    previousFailure,
} from './surface'
import { useSetupPhase } from './use-setup-phase'
import { Wizard } from './wizard'

/** Survives a reload, so a refresh mid-install still knows this tab started it. */
const STARTED_KEY = 'deployer.setup.startedHere'

function readStarted(): boolean {
    try {
        return sessionStorage.getItem(STARTED_KEY) === '1'
    } catch {
        return false
    }
}

function writeStarted(value: boolean): void {
    try {
        if (value) sessionStorage.setItem(STARTED_KEY, '1')
        else sessionStorage.removeItem(STARTED_KEY)
    } catch {
        // Private mode: the page still works, it just forgets on reload.
    }
}

interface PreflightQuery {
    data: SetupPreflightReport | undefined
    error: unknown
    refetch: () => unknown
    isFetching: boolean
}

interface Props {
    api: SetupWizardApi
    preflight: PreflightQuery
    /** No claim token was adopted: say where to get one if a call is refused. */
    claimMissing: boolean
    /** Non-secret answers from an earlier refused attempt in this tab. */
    saved: SetupDraft | null
    onDiscardSaved: () => void
}

/**
 * The setup page: it decides what to show from the server, then shows it.
 *
 *   loading  until the server answers
 *   done     the node already has a platform (setup runs once, so no wizard)
 *   running  an install is going: this tab's own, or another session's (watch only)
 *   wizard   a fresh node: the host checks, then the form
 *
 * The rules live in `deriveSurface`. Everything here is wiring: poll the server,
 * start a run, and turn a refused trigger into the right surface.
 */
export function SetupFlow({
    api,
    preflight,
    claimMissing,
    saved,
    onDiscardSaved,
}: Props) {
    const queryClient = useQueryClient()
    const state = api.useSetupState()
    const phaseQuery = useSetupPhase()
    const trigger = api.useTriggerInitialize()

    const [triggeredHere, setTriggeredHere] = useState(false)
    const [retained, setRetained] = useState<SetupInitializeInput | null>(null)
    const [lastDraft, setLastDraft] = useState<Draft | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    // A new key rebuilds the wizard, for "discard draft" and "change answers".
    const [wizardKey, setWizardKey] = useState(0)

    // Read after mount: `sessionStorage` is invisible to the server, and using it
    // during hydration would mismatch the server's markup.
    useEffect(() => {
        if (readStarted()) setTriggeredHere(true)
    }, [])

    const phase = phaseQuery.data ?? undefined
    const configured =
        state.data === undefined
            ? undefined
            : state.data.state === 'completed' || state.data.needsSetup === false
    const surface = deriveSurface({
        configured,
        phase: phase?.phase,
        phaseSettled: !phaseQuery.isPending,
        triggeredHere,
    })

    const stream = api.useInitializeStream({ enabled: surface === 'running' })
    const events: SetupStreamEvent[] = useMemo(
        () => stream.data ?? [],
        [stream.data]
    )

    const refresh = useCallback(() => {
        void queryClient.invalidateQueries({ queryKey: ['setup'] })
    }, [queryClient])

    const start = useCallback(
        (input: SetupInitializeInput, draft: Draft) => {
            setNotice(null)
            setRetained(input)
            setLastDraft(draft)
            writeStarted(true)
            setTriggeredHere(true)
            trigger.mutate(input)
        },
        [trigger]
    )

    // A refused trigger decides what the page becomes, from the SERVER's answer,
    // not from this tab's guess.
    const triggerError = trigger.error
    useEffect(() => {
        if (!triggerError) return
        const kind = classifyTriggerFailure(triggerError)
        writeStarted(false)
        setTriggeredHere(false)
        if (kind === 'claim') {
            setNotice(
                'The installer\'s setup link is missing or no longer valid. Open the setup URL it printed, then try again.'
            )
        } else if (kind === 'other') {
            setNotice(api.getErrorMessage(triggerError, 'Setup could not start.'))
        }
        // `complete` and `running` need no message: the refreshed state shows the
        // done screen or the run that is already going.
        refresh()
        trigger.reset()
        // eslint-disable-next-line react-hooks/exhaustive-deps -- react to a new error only
    }, [triggerError])

    const changeAnswers = useCallback(() => {
        writeStarted(false)
        setTriggeredHere(false)
        setWizardKey((key) => key + 1)
        trigger.reset()
        refresh()
    }, [trigger, refresh])

    /* ── done ────────────────────────────────────────────────────────────── */
    if (surface === 'done') return <DoneScreen api={api} />

    /* ── loading ─────────────────────────────────────────────────────────── */
    if (surface === 'loading') return <LoadingScreen />

    /* ── running ─────────────────────────────────────────────────────────── */
    if (surface === 'running') {
        const strategy =
            state.data?.bootstrapStrategy === 'remote' ? 'remote' : 'local'
        const context: ProgressStepContext =
            retained?.strategy === 'local'
                ? {
                      mode: 'local',
                      username: retained.name,
                      email: retained.email,
                      password: retained.password,
                      dbMode: retained.existingDatabaseUrl ? 'existing' : 'managed',
                      dbUrl: retained.existingDatabaseUrl ?? '',
                  }
                : retained?.strategy === 'remote'
                  ? { mode: 'remote' }
                  : // Not this tab's run (or a reload): the progress view shows
                    // the run without the credentials this tab never had.
                    { mode: strategy, recovery: true }

        const problem = stream.error
            ? api.getErrorMessage(stream.error, 'The connection to setup was lost.')
            : phase?.phase === 'failed'
              ? phase.detail || 'Setup failed.'
              : null

        return (
            <RunningScreen
                api={api}
                events={events}
                reconnecting={stream.reconnecting ?? false}
                mine={triggeredHere}
                context={context}
                phase={phase}
                problem={problem}
                // Retry and change-answers only for a run this tab owns: from a
                // watching tab either would fight the install already going.
                onRetry={
                    triggeredHere && retained
                        ? () => {
                              trigger.mutate(retained)
                          }
                        : null
                }
                onStartOver={
                    triggeredHere && !isInFlight(phase?.phase) ? changeAnswers : null
                }
            />
        )
    }

    /* ── wizard ──────────────────────────────────────────────────────────── */
    const report = preflight.data
    if (preflight.error !== undefined && preflight.error !== null && !report) {
        return (
            <div
                role="alert"
                className="border-destructive/30 bg-destructive/[0.04] mx-auto flex w-full max-w-2xl flex-col gap-3 rounded-2xl border p-6"
            >
                <h2 className="text-lg font-semibold">Could not check this host</h2>
                <p className="text-muted-foreground text-sm leading-relaxed">
                    {api.getErrorMessage(preflight.error, 'unknown error')}. Setup
                    stays closed until the checks answer.
                    {claimMissing
                        ? ' Open the setup URL printed by the installer: it carries the claim token this page needs.'
                        : null}
                </p>
                <div>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            void preflight.refetch()
                        }}
                    >
                        Try again
                    </Button>
                </div>
            </div>
        )
    }
    if (!report) return <LoadingScreen />

    const recheck = () => {
        void preflight.refetch()
    }
    if (!report.ready) {
        return (
            <PreflightList
                report={report}
                onRecheck={recheck}
                rechecking={preflight.isFetching}
            />
        )
    }

    const failure = previousFailure(phase, triggeredHere)
    const initialDraft = lastDraft ?? draftFromSaved(saved)

    return (
        <div className="flex flex-col gap-5">
            <Wizard
                key={`${String(wizardKey)}-${saved?.savedAt ?? 'fresh'}`}
                api={api}
                initialDraft={initialDraft}
                initialStep={lastDraft ? 'review' : 'start'}
                onStart={start}
                notice={
                    notice || failure ? (
                        <Notice>
                            {notice ?? `The previous setup attempt failed: ${failure ?? ''}`}
                        </Notice>
                    ) : null
                }
            />
            {saved && !lastDraft ? (
                <p className="text-muted-foreground mx-auto flex w-full max-w-2xl flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                        Restored your earlier answers from this tab. Passwords and
                        tokens are never saved, so they are asked again.
                    </span>
                    <button
                        type="button"
                        className="hover:text-foreground whitespace-nowrap transition-colors"
                        onClick={onDiscardSaved}
                    >
                        Discard
                    </button>
                </p>
            ) : null}
            <PreflightList
                report={report}
                onRecheck={recheck}
                rechecking={preflight.isFetching}
            />
        </div>
    )
}

function Notice({ children }: { children: ReactNode }) {
    return (
        <div
            role="alert"
            className="border-destructive/30 bg-destructive/[0.05] flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm"
        >
            <TriangleAlert
                className="text-destructive mt-0.5 size-4 shrink-0"
                aria-hidden="true"
            />
            <span>{children}</span>
        </div>
    )
}
