'use client'

import { CheckCircle2, Eye, Loader2, TriangleAlert } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { SetupStreamEvent } from '@deployer/contracts-entities'
import {
    ProgressStep,
    type ProgressStepContext,
} from '@deployer/ui/components/setup/steps/progress-step'
import type { SetupWizardApi } from '@deployer/ui/components/setup/types'

import { Card, Heading } from './ui'

import type { PhaseSnapshot } from './surface'

/* ── Loading ─────────────────────────────────────────────────────────────── */

/**
 * Shown until the server has said whether this node is configured and whether an
 * install is running. After a few seconds it says what to check, because an
 * unanswered question here is almost always a wrong or missing setup link.
 */
export function LoadingScreen() {
    const [slow, setSlow] = useState(false)
    useEffect(() => {
        const handle = setTimeout(() => {
            setSlow(true)
        }, 8_000)
        return () => {
            clearTimeout(handle)
        }
    }, [])
    return (
        <div
            role="status"
            className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm"
        >
            <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            <p>Checking this node…</p>
            {slow ? (
                <p className="max-w-sm text-xs">
                    This is taking longer than expected. Make sure you opened the
                    setup link printed by the installer, and that the setup service
                    is running.
                </p>
            ) : null}
        </div>
    )
}

/* ── Done ────────────────────────────────────────────────────────────────── */

/**
 * The node already has a platform. Setup runs once per node and the server
 * refuses a second run, so the wizard is not offered at all: the operator is told
 * why and sent to where they can work.
 */
export function DoneScreen({ api }: { api: SetupWizardApi }) {
    const destination = api.usePostSetupDestination({ enabled: true })
    const known = destination.data
    const url = known?.url ?? api.postSetupRedirectUrl()
    const label = known
        ? known.managedWebEnabled
            ? 'Open the dashboard'
            : 'Open the API'
        : 'Continue'

    return (
        <div className="mx-auto w-full max-w-2xl">
            <Card>
                <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
                    <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="size-7" aria-hidden="true" />
                    </span>
                    <div className="flex max-w-md flex-col gap-2">
                        <Heading
                            title="Setup is complete"
                            description="This node already runs a platform. Setup runs once per node, so it cannot be started again here."
                        />
                    </div>
                    <a
                        href={url}
                        className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring inline-flex h-11 items-center justify-center rounded-md px-6 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
                    >
                        {label}
                    </a>
                    <p className="text-muted-foreground max-w-sm text-xs">
                        To change settings or add nodes, use the platform console.
                    </p>
                </div>
            </Card>
        </div>
    )
}

/* ── Running ─────────────────────────────────────────────────────────────── */

interface RunningProps {
    api: SetupWizardApi
    events: SetupStreamEvent[]
    reconnecting: boolean
    /** This tab started the run, rather than joining one that was already going. */
    mine: boolean
    context: ProgressStepContext
    phase: PhaseSnapshot | undefined
    /** A failed request or a dropped stream, in words. */
    problem: string | null
    onRetry: (() => void) | null
    onStartOver: (() => void) | null
}

/**
 * A run in progress: the live progress view, and what to do if it stops.
 *
 * When another session started it, this tab is a read-only window onto the same
 * run: it says so, and offers neither Retry nor Start over, since either would
 * fight the install that is already going.
 */
export function RunningScreen({
    api,
    events,
    reconnecting,
    mine,
    context,
    phase,
    problem,
    onRetry,
    onStartOver,
}: RunningProps) {
    return (
        <div className="mx-auto w-full max-w-2xl">
            <Card scroll={false}>
                {mine ? null : (
                    <Banner icon={<Eye className="size-4" aria-hidden="true" />}>
                        <span className="font-medium">Setup is already running</span>{' '}
                        from another browser or tab. You are watching it live. Starting
                        it again is blocked until it finishes or fails.
                        {phase?.detail ? (
                            <span className="text-muted-foreground block pt-0.5">
                                {phase.detail}
                            </span>
                        ) : null}
                    </Banner>
                )}
                <div className="flex min-h-0 flex-1 flex-col">
                    <ProgressStep
                        api={api}
                        events={events}
                        reconnecting={reconnecting}
                        context={context}
                    />
                </div>
                {problem ? (
                    <div
                        role="alert"
                        className="border-destructive/30 bg-destructive/[0.05] mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm"
                    >
                        <span className="flex items-start gap-2">
                            <TriangleAlert
                                className="text-destructive mt-0.5 size-4 shrink-0"
                                aria-hidden="true"
                            />
                            {problem}
                        </span>
                        <span className="flex items-center gap-2">
                            {onRetry ? (
                                <Button variant="outline" size="sm" onClick={onRetry}>
                                    Retry
                                </Button>
                            ) : null}
                            {onStartOver ? (
                                <Button variant="ghost" size="sm" onClick={onStartOver}>
                                    Change answers
                                </Button>
                            ) : null}
                        </span>
                    </div>
                ) : null}
            </Card>
        </div>
    )
}

function Banner({
    icon,
    children,
}: {
    icon: ReactNode
    children: ReactNode
}) {
    return (
        <div
            role="status"
            className="bg-primary/[0.06] border-primary/25 mb-4 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm"
        >
            <span className="text-primary mt-0.5 shrink-0">{icon}</span>
            <span>{children}</span>
        </div>
    )
}
