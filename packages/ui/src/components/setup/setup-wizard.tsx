'use client'

import { QueryClientProvider } from '@tanstack/react-query'
import { Boxes } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
    Alert,
    AlertDescription,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import ModeToggle from '@n0safe-labs/ui/components/shadcn/mode-toggle'
import { cn } from '@n0safe-labs/ui/lib/utils'

import type {
    SetupInitializeInput,
    SetupStreamEvent,
} from '@deployer/contracts-entities'
import { InfoTip } from '@deployer/ui/components/setup/info-tip'
import { setupQueryClient } from '@deployer/ui/components/setup/query-client'
import { markSetupComplete } from '@deployer/ui/components/setup/setup-storage'
import { StepIndicator } from '@deployer/ui/components/setup/step-indicator'
import { ClusterStep } from '@deployer/ui/components/setup/steps/cluster-step'
import { JoinClusterStep } from '@deployer/ui/components/setup/steps/join-cluster-step'
import { LocalAccountStep } from '@deployer/ui/components/setup/steps/local-account-step'
import { LocalDatabaseStep } from '@deployer/ui/components/setup/steps/local-database-step'
import { MeshStep } from '@deployer/ui/components/setup/steps/mesh-step'
import { ModeStep } from '@deployer/ui/components/setup/steps/mode-step'
import {
    ProgressStep,
    type ProgressStepContext,
} from '@deployer/ui/components/setup/steps/progress-step'
import { RemoteTokenStep } from '@deployer/ui/components/setup/steps/remote-token-step'
import {
    ReviewStep,
    type ReviewRow,
} from '@deployer/ui/components/setup/steps/review-step'
import {
    foundingDraftToSelection,
    joinDraftToSelection,
    type SwarmParticipationDraft,
} from '@deployer/ui/components/setup/swarm-participation-form'
import type { SetupWizardApi } from '@deployer/ui/components/setup/types'
import {
    ActionBar,
    EmptyActionBar,
    useWizardFooter,
    WizardFooterProvider,
} from '@deployer/ui/components/setup/wizard-footer'
import { startBlockers } from '@deployer/ui/components/setup/wizard-validation'

type WizardStep =
    | 'mode'
    | 'remote-token'
    | 'join-cluster'
    | 'remote-review'
    | 'remote-progress'
    | 'cluster'
    | 'local-account'
    | 'local-database'
    | 'local-review'
    | 'local-progress'
    | 'complete'

interface WizardState {
    step: WizardStep
    mode: 'local' | 'remote' | null
    remote: {
        /** The join token issued on a node of the fleet. */
        token: string
    }
    local: {
        username: string
        email: string
        password: string
        dbMode: 'managed' | 'existing'
        dbUrl: string
    }
    swarm: SwarmParticipationDraft
    /**
     * Whether the platform runs its OWN dashboard (the managed web app) or serves
     * the API alone. `null` until the operator answers, so an unanswered choice is
     * never sent as an invented default.
     */
    managedWeb: 'managed' | 'api-only' | null
    recovery: boolean // true when we auto-navigated from existing stream events
}

const initialState: WizardState = {
    step: 'mode',
    mode: null,
    remote: { token: '' },
    local: {
        username: '',
        email: '',
        password: '',
        dbMode: 'managed',
        dbUrl: '',
    },
    // Swarm is always on: a founding node starts a cluster, so `create` is the
    // default entry mode (the mode itself is implied per wizard branch).
    swarm: {
        mode: 'create',
        policy: 'auto',
        advertiseAddr: '',
        joinToken: '',
        joinAddrs: '',
    },
    // Pre-selected to `managed` because the platform ships its own dashboard and
    // most operators want it; the choice is explicit and changeable rather than a
    // hidden env default, which is what it was before.
    managedWeb: 'managed',
    recovery: false,
}

const remoteLabels = ['Mode', 'Join token', 'Role', 'Review', 'Setup', 'Done']
const localLabels = [
    'Mode',
    'Cluster',
    'Database',
    'Account',
    'Review',
    'Setup',
    'Done',
]
// Before the operator picks a path the real steps are unknown: show the shape
// of the journey, without a total.
const defaultLabels = ['Mode', 'Configure', 'Review', 'Install', 'Done']

function managedWebLabel(value: 'managed' | 'api-only' | null): string | null {
    if (value === null) return null
    return value === 'managed' ? 'Included' : 'API only'
}

/** The steps in the order the rail shows them, per branch. */
function stepOrder(state: Pick<WizardState, 'mode'>): WizardStep[] {
    if (state.mode === 'remote') {
        return [
            'mode',
            'remote-token',
            'join-cluster',
            'remote-review',
            'remote-progress',
            'complete',
        ]
    }
    if (state.mode === 'local') {
        return [
            'mode',
            'cluster',
            'local-database',
            'local-account',
            'local-review',
            'local-progress',
            'complete',
        ]
    }
    return []
}

export interface SetupWizardProps {
    /**
     * Host-supplied data access. The API and the web app reach the platform
     * through different ORPC clients, so the shared wizard receives behaviour
     * instead of importing a client — that is what makes one implementation
     * serve both apps.
     */
    api: SetupWizardApi
    /**
     * Show the wizard's own title bar. A host that already frames the page with
     * a brand bar (the setup app) turns it off so the title is not repeated.
     */
    showHeader?: boolean
}

export function SetupWizard({ api, showHeader = true }: SetupWizardProps) {
    // Own the React Query context HERE rather than relying on an ancestor: the
    // wizard is mounted from several SSR entry paths, and a missing (or
    // duplicated) provider is fatal at render time — "No QueryClient set, use
    // QueryClientProvider" is exactly how this page failed. Owning it makes the
    // wizard self-contained regardless of how the host composes providers.
    return (
        <QueryClientProvider client={setupQueryClient}>
            <SetupWizardContent api={api} showHeader={showHeader} />
        </QueryClientProvider>
    )
}

function SetupWizardContent({ api, showHeader = true }: SetupWizardProps) {
    const {
        useSetupState,
        useTriggerInitialize,
        useInitializeStream,
        getErrorMessage,
        apiBaseUrl,
    } = api
    const [state, setState] = useState<WizardState>(initialState)
    const { data: setupState } = useSetupState()

    // ── Stream enable ────────────────────────────────────────────────
    // A reload while the server is mid-provision must subscribe too, or the
    // progress view would sit empty on an init this client never started.
    const [streamRequested, setStreamRequested] = useState(false)
    const streamEnabled =
        streamRequested || setupState?.state === 'provisioning'

    // ── Trigger initialization (POST) ──────────────────────────────────────────
    const triggerInit = useTriggerInitialize()
    // The payload of the last trigger, kept so "Retry" re-fires the SAME request
    // instead of resetting the wizard and losing every field.
    const [retainedTrigger, setRetainedTrigger] =
        useState<SetupInitializeInput | null>(null)
    const runTrigger = useCallback(
        (input: SetupInitializeInput) => {
            setRetainedTrigger(input)
            triggerInit.mutate(input)
        },
        [triggerInit]
    )

    // ── Stream initialization events via TanStack Query (observable) ───────────
    // Only enabled when we know init is actually happening (server state or trigger).
    // This avoids stale cached events from a previous session.
    const initializeStream = useInitializeStream({ enabled: streamEnabled })
    // Memoised so `events` keeps its identity between renders: it is a dependency
    // of the completion effect below, and a fresh `[]` on every render would make
    // that effect re-run forever.
    const events: SetupStreamEvent[] = useMemo(
        () => initializeStream.data ?? [],
        [initializeStream.data]
    )

    // ── Recovery: adopt an init the server is already running ──
    // Adjusted during render rather than from an effect — React's documented
    // pattern for state derived from incoming data. An effect would first commit
    // the un-recovered step, flashing the configuration form for a frame before
    // the progress view replaced it.
    const [recoveryAdopted, setRecoveryAdopted] = useState(false)
    if (!recoveryAdopted && setupState?.state === 'provisioning') {
        setRecoveryAdopted(true)
        // Narrow to the two strategies the wizard models; anything else is treated
        // as the local flow (the only alternative the bootstrap supports).
        const strategy: 'local' | 'remote' =
            setupState.bootstrapStrategy === 'remote' ? 'remote' : 'local'
        setState((prev) => ({
            ...prev,
            // A remote run must land on the remote progress view, not the local one.
            step: strategy === 'remote' ? 'remote-progress' : 'local-progress',
            mode: strategy,
            recovery: true,
        }))
    }

    // Record completion once. `announced` guards the write because the stream
    // can push more events after `completed`, which re-runs this effect. No
    // success toast here: the stream's `completed` precedes the ingress swap and
    // browser verification, so it is not evidence the platform is reachable.
    const announced = useRef(false)
    useEffect(() => {
        if (announced.current) return
        if (state.step !== 'local-progress' && state.step !== 'remote-progress')
            return
        if (!events.some((e) => e.type === 'completed')) return
        announced.current = true
        markSetupComplete()
    }, [events, state.step])

    const labels =
        state.mode === 'remote'
            ? remoteLabels
            : state.mode === 'local'
              ? localLabels
              : defaultLabels
    const { current, total } = useMemo(() => getStepIndex(state), [state])

    // The mesh card is SETUP-ONLY: a host without the node door (the dashboard's
    // wizard) has no agent to ask, so the section simply does not render there.
    const meshApi =
        api.useMeshStatus && api.joinMesh && api.issueMeshToken
            ? {
                  useMeshStatus: api.useMeshStatus,
                  joinMesh: api.joinMesh,
                  issueMeshToken: api.issueMeshToken,
              }
            : null

    const handleModeContinue = useCallback((mode: 'local' | 'remote') => {
        setState((s) => ({
            ...s,
            mode,
            step: mode === 'remote' ? 'remote-token' : 'cluster',
        }))
    }, [])

    const handleClusterContinue = useCallback(
        (draft: SwarmParticipationDraft) => {
            setState((s) => ({
                ...s,
                step: 'local-database',
                swarm: draft,
            }))
        },
        []
    )

    // The token is in hand → ask which ROLE this node takes in the cluster before
    // starting (the join itself is triggered from that step).
    const handleRemoteToken = useCallback((data: { token: string }) => {
        setState((s) => ({
            ...s,
            step: 'join-cluster',
            remote: { token: data.token },
        }))
    }, [])

    // Collecting the role only moves on to the review: nothing starts until the
    // operator confirms there.
    const handleJoinClusterContinue = useCallback(
        (draft: SwarmParticipationDraft) => {
            setState((s) => ({ ...s, step: 'remote-review', swarm: draft }))
        },
        []
    )

    // What still blocks an install, from the ONE definition the step buttons and
    // the review screen also use. Checked again right before anything starts, so
    // no combination of clicks can run an install with a required value missing.
    const blockers = startBlockers({
        mode: state.mode,
        remoteToken: state.remote.token,
        local: state.local,
    })

    const startRemote = useCallback(() => {
        if (blockers.length > 0) return
        setState((s) => ({ ...s, step: 'remote-progress' }))
        setStreamRequested(true)
        const { token } = state.remote
        if (token) {
            runTrigger({
                strategy: 'remote',
                token,
                serverUrl: apiBaseUrl(),
                swarm: joinDraftToSelection(state.swarm),
                ...(state.managedWeb === null
                    ? {}
                    : { managedWeb: state.managedWeb }),
            })
        }
    }, [
        blockers,
        state.remote,
        state.swarm,
        state.managedWeb,
        runTrigger,
        apiBaseUrl,
    ])

    const handleLocalAccountContinue = useCallback(
        (data: { username: string; email: string; password: string }) => {
            setState((s) => ({
                ...s,
                step: 'local-review',
                local: { ...s.local, ...data },
            }))
        },
        []
    )

    const startLocal = useCallback(() => {
        if (blockers.length > 0) return
        const local = state.local
        setState((s) => ({ ...s, step: 'local-progress' }))
        setStreamRequested(true)
        runTrigger({
            strategy: 'local',
            name: local.username,
            email: local.email,
            password: local.password,
            serverUrl: apiBaseUrl(),
            existingDatabaseUrl:
                local.dbMode === 'existing' ? local.dbUrl : undefined,
            // This branch FOUNDS the cluster, so the swarm selection is a
            // founding one (mode is implied: this node starts the swarm).
            swarm: foundingDraftToSelection(state.swarm),
            // The dashboard decision, forwarded to the API as its
            // `MANAGED_WEB_APP_ENABLED` seed so it applies to THIS fresh instance.
            ...(state.managedWeb === null
                ? {}
                : { managedWeb: state.managedWeb }),
        })
    }, [
        blockers,
        state.local,
        state.swarm,
        state.managedWeb,
        runTrigger,
        apiBaseUrl,
    ])

    const handleLocalDatabaseContinue = useCallback(
        (data: {
            dbMode: 'managed' | 'existing'
            dbUrl: string
            managedWeb: 'managed' | 'api-only'
        }) => {
            setState((s) => ({
                ...s,
                step: 'local-account',
                local: { ...s.local, dbMode: data.dbMode, dbUrl: data.dbUrl },
                managedWeb: data.managedWeb,
            }))
        },
        []
    )

    // Re-fire the last trigger with the same payload — the operator asked to
    // retry a failed step, not to retype the install.
    const retryStep = useCallback(() => {
        if (!retainedTrigger) return
        triggerInit.mutate(retainedTrigger)
    }, [retainedTrigger, triggerInit])

    const handleStartOver = useCallback(() => {
        // Starting over drops every field. Ask first, but only when there is
        // something to lose (past the first screen).
        if (
            state.step !== 'mode' &&
            typeof window !== 'undefined' &&
            !window.confirm(
                'Start over? Everything you entered will be cleared.'
            )
        ) {
            return
        }
        setState({ ...initialState })
        setStreamRequested(false)
        setRetainedTrigger(null)
        // Allow recovery adoption to run again — the operator explicitly asked to
        // start over, so an in-flight server init should be re-adopted.
        setRecoveryAdopted(false)
        triggerInit.reset()
    }, [triggerInit, state.step])

    const error = triggerInit.error ?? initializeStream.error
    // "Start over" is disabled while the SERVER owns the run: resetting the client
    // would be undone by the recovery effect on the next render anyway.
    const provisioning = setupState?.state === 'provisioning'

    // While the run streams, the page is a fixed-height column: header and step
    // indicator keep their size, the card takes the rest, and ONLY the step list
    // inside it scrolls. Every ancestor is a flex column with `min-h-0` — one
    // missing link and the page itself grows a scrollbar instead.
    const inProgress =
        state.step === 'local-progress' || state.step === 'remote-progress'

    // Back navigation on the rail: only steps already visited, and never while the
    // server owns the run (the progress screen is not a form).
    const order = stepOrder(state)
    const goToStep = useCallback(
        (index: number) => {
            const target = order[index]
            if (!target || inProgress) return
            setState((previous) => ({ ...previous, step: target }))
        },
        [order, inProgress]
    )

    // One focus move per step: the card is remounted by `key`, so its heading is
    // the first thing a keyboard or screen-reader user lands on.
    // The pinned action bar: steps declare what it shows (`StepFooter`), this
    // component draws it once, below the scrolling body of the card.
    const footer = useWizardFooter()
    const cardRef = useRef<HTMLDivElement | null>(null)
    useEffect(() => {
        const heading = cardRef.current?.querySelector('h2')
        if (!(heading instanceof HTMLElement)) return
        heading.setAttribute('tabindex', '-1')
        heading.focus({ preventScroll: true })
    }, [state.step])

    // One error surface for both progress views: the same failure reads the
    // same way whichever branch the operator is on.
    const errorAlert = error ? (
        <Alert variant="destructive" className="mt-4" role="alert">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{getErrorMessage(error)}</span>
                <span className="flex items-center gap-2">
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={retryStep}
                        disabled={!retainedTrigger}
                    >
                        Retry
                    </Button>
                    <Button variant="ghost" size="sm" onClick={handleStartOver}>
                        Start over
                    </Button>
                </span>
            </AlertDescription>
        </Alert>
    ) : null

    // What the review step reads back. The password is never shown.
    const reviewRows: readonly ReviewRow[] =
        state.mode === 'remote'
            ? [
                  { label: 'Mode', value: 'Join an existing cluster' },
                  {
                      label: 'Role',
                      value:
                          state.swarm.policy === 'worker'
                              ? 'Worker'
                              : state.swarm.policy === 'manager'
                                ? 'Manager'
                                : 'Mixed',
                  },
                  { label: 'Join token', value: 'received' },
                  {
                      label: 'Dashboard',
                      value: managedWebLabel(state.managedWeb) ?? 'default',
                  },
              ]
            : [
                  { label: 'Mode', value: 'New instance' },
                  {
                      label: 'Cluster',
                      value:
                          state.swarm.policy === 'manager'
                              ? 'Swarm · dedicated master'
                              : 'Swarm · mixed',
                  },
                  {
                      label: 'Database',
                      value:
                          state.local.dbMode === 'managed'
                              ? 'Managed PostgreSQL'
                              : 'Existing PostgreSQL',
                  },
                  { label: 'Admin username', value: state.local.username },
                  { label: 'Admin email', value: state.local.email },
                  { label: 'Admin password', value: '••••••••' },
                  {
                      label: 'Dashboard',
                      value: managedWebLabel(state.managedWeb) ?? 'default',
                  },
              ]

    return (
        <div
            className={cn(
                // One centred column at a readable width: an installer is a
                // sequence of single decisions, not a dashboard.
                'mx-auto flex w-full max-w-2xl flex-col gap-6',
                'relative isolate'
            )}
        >
            {/* Ambient accent: one soft glow behind the header gives the page a
          focal point without adding a decorative image to load. */}
            <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 -top-10 -z-10 h-72 bg-[radial-gradient(60%_100%_at_50%_0%,color-mix(in_oklab,var(--primary)_16%,transparent),transparent)]"
            />
            {showHeader ? (
                <header className="flex shrink-0 items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="bg-foreground text-background relative flex size-9 items-center justify-center rounded-lg">
                            <Boxes className="h-4 w-4" aria-hidden="true" />
                            <span className="bg-primary ring-background absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2" />
                        </div>
                        <div className="flex flex-col gap-0.5">
                            <span className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                                Mesh node · commissioning
                            </span>
                            <h1 className="text-sm leading-tight font-semibold">
                                First-time setup
                            </h1>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {/* Light/dark picker. Reuses the platform's shared ModeToggle so the
              wizard and the app expose exactly the same control. */}
                        <ModeToggle />
                    </div>
                </header>
            ) : null}

            <StepIndicator
                current={current}
                total={total}
                labels={labels}
                onSelect={goToStep}
                showTotal={state.mode !== null}
            />

            <div className="flex min-h-0 flex-col">
                <WizardFooterProvider value={footer.context}>
                    <div
                        // ONE height for every step: from the viewport (dvh follows the
                        // mobile browser bar), with a floor so it never collapses and a cap
                        // so it does not stretch on a large monitor. A longer step scrolls
                        // INSIDE the card; a shorter one leaves space; the pinned bar below
                        // never moves. The rem term is the page chrome around the card:
                        // brand bar, padding, step bar, the line under the card.
                        className="border-border bg-card relative flex h-[clamp(26rem,calc(100dvh_-_16rem),42rem)] flex-col overflow-hidden rounded-2xl border shadow-[0_1px_2px_rgba(0,0,0,0.12),0_16px_40px_-20px_rgba(0,0,0,0.4)]"
                    >
                        <div
                            ref={cardRef}
                            key={state.step}
                            className={cn(
                                'flex min-h-0 flex-1 flex-col p-5 sm:p-7 md:p-9',
                                'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-300',
                                inProgress
                                    ? 'overflow-hidden'
                                    : 'overflow-y-auto'
                            )}
                        >
                            {state.step === 'mode' ? (
                                <>
                                    <ModeStep
                                        initialMode={state.mode}
                                        onContinue={handleModeContinue}
                                    />
                                    {/* An EXPANDABLE section rather than a step: joining a swarm is
                optional — a standalone node is a legitimate install — and a
                step would force every operator through it and shift the
                indicator on both branches. */}
                                    {meshApi ? (
                                        <details className="border-border/60 mt-7 border-t pt-5">
                                            <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm transition-colors">
                                                Mesh network — view this
                                                node&apos;s mesh state or join a
                                                swarm
                                            </summary>
                                            <div className="mt-4">
                                                <MeshStep api={meshApi} />
                                            </div>
                                        </details>
                                    ) : null}
                                </>
                            ) : null}

                            {state.step === 'remote-token' ? (
                                <RemoteTokenStep
                                    initialToken={state.remote.token}
                                    onBack={() => {
                                        setState((s) => ({
                                            ...s,
                                            step: 'mode',
                                        }))
                                    }}
                                    onContinue={handleRemoteToken}
                                />
                            ) : null}

                            {state.step === 'join-cluster' ? (
                                <JoinClusterStep
                                    initial={state.swarm}
                                    onBack={() => {
                                        setState((s) => ({
                                            ...s,
                                            step: 'remote-token',
                                        }))
                                    }}
                                    onContinue={handleJoinClusterContinue}
                                />
                            ) : null}

                            {state.step === 'remote-review' ? (
                                <ReviewStep
                                    rows={reviewRows}
                                    blockers={blockers}
                                    willDo={[
                                        'This node authenticates with the join token and enters the cluster.',
                                        'It takes the role you chose and syncs the shared identity.',
                                        'Progress is shown live; you can safely reload the page.',
                                    ]}
                                    startLabel="Join the cluster"
                                    onBack={() => {
                                        setState((s) => ({
                                            ...s,
                                            step: 'join-cluster',
                                        }))
                                    }}
                                    onStart={startRemote}
                                />
                            ) : null}

                            {state.step === 'local-review' ? (
                                <ReviewStep
                                    rows={reviewRows}
                                    blockers={blockers}
                                    willDo={[
                                        state.local.dbMode === 'managed'
                                            ? 'A managed PostgreSQL database is provisioned on this machine.'
                                            : 'The existing PostgreSQL database is checked and initialised.',
                                        'The admin account is created and this node founds the cluster.',
                                        'Progress is shown live; you can safely reload the page.',
                                    ]}
                                    startLabel="Start installation"
                                    onBack={() => {
                                        setState((s) => ({
                                            ...s,
                                            step: 'local-account',
                                        }))
                                    }}
                                    onStart={startLocal}
                                />
                            ) : null}

                            {state.step === 'remote-progress' ? (
                                <>
                                    <ProgressStep
                                        api={api}
                                        events={events}
                                        reconnecting={
                                            initializeStream.reconnecting
                                        }
                                        context={
                                            {
                                                mode: 'remote',
                                            } satisfies ProgressStepContext
                                        }
                                    />
                                    {errorAlert}
                                </>
                            ) : null}

                            {state.step === 'local-account' ? (
                                <LocalAccountStep
                                    initial={{
                                        username: state.local.username,
                                        email: state.local.email,
                                        password: state.local.password,
                                    }}
                                    onBack={() => {
                                        setState((s) => ({
                                            ...s,
                                            step: 'local-database',
                                        }))
                                    }}
                                    onContinue={handleLocalAccountContinue}
                                />
                            ) : null}
                            {state.step === 'cluster' ? (
                                <ClusterStep
                                    initial={state.swarm}
                                    onBack={() => {
                                        setState((s) => ({
                                            ...s,
                                            step: 'mode',
                                        }))
                                    }}
                                    onContinue={handleClusterContinue}
                                />
                            ) : null}
                            {state.step === 'local-database' ? (
                                <LocalDatabaseStep
                                    api={api}
                                    initial={{
                                        dbMode: state.local.dbMode,
                                        dbUrl: state.local.dbUrl,
                                    }}
                                    initialManagedWeb={state.managedWeb}
                                    onBack={() => {
                                        setState((s) => ({
                                            ...s,
                                            step: 'cluster',
                                        }))
                                    }}
                                    onContinue={handleLocalDatabaseContinue}
                                />
                            ) : null}

                            {state.step === 'local-progress' ? (
                                <>
                                    <ProgressStep
                                        api={api}
                                        events={events}
                                        reconnecting={
                                            initializeStream.reconnecting
                                        }
                                        context={
                                            {
                                                mode: 'local',
                                                username: state.local.username,
                                                email: state.local.email,
                                                password: state.local.password,
                                                dbMode: state.local.dbMode,
                                                dbUrl: state.local.dbUrl,
                                                recovery: state.recovery,
                                            } satisfies ProgressStepContext
                                        }
                                    />
                                    {errorAlert}
                                </>
                            ) : null}
                        </div>
                        {/* The pinned bar: outside the scrolling, keyed body, so it never
                        moves or re-animates between steps. Hidden while a run streams
                        (that screen has its own Retry / Start over). */}
                        {inProgress ? null : (
                            <div className="border-border bg-card shrink-0 border-t px-5 py-3 sm:px-7 sm:py-4 md:px-9">
                                {footer.view ? (
                                    <ActionBar view={footer.view} />
                                ) : (
                                    <EmptyActionBar />
                                )}
                            </div>
                        )}
                    </div>
                </WizardFooterProvider>
            </div>

            <footer className="text-muted-foreground flex shrink-0 items-center justify-between gap-3 text-xs">
                <span className="flex items-center gap-1">
                    Saved on this machine
                    <InfoTip label="Where the node identity is saved">
                        Node identity persists to the local SQLite registry on
                        this machine.
                    </InfoTip>
                </span>
                <button
                    type="button"
                    onClick={handleStartOver}
                    disabled={provisioning}
                    title={
                        provisioning
                            ? 'A run is in progress on this node'
                            : undefined
                    }
                    className="hover:text-foreground shrink-0 whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-inherit"
                >
                    Start over
                </button>
            </footer>
        </div>
    )
}

function getStepIndex(state: WizardState): { current: number; total: number } {
    const order = stepOrder(state)
    if (order.length === 0) return { current: 0, total: 5 }
    const index = order.indexOf(state.step)
    return { current: index === -1 ? 0 : index, total: order.length }
}
