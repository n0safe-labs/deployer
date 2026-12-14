'use client'

import { useEffect, useState } from 'react'

import type { SetupHintId } from '@deployer/contracts-entities'
import {
    Button,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Spinner,
    StatusMark,
} from '@deployer/ui/dashboard'

import {
    useDismissHint,
    usePostSetupDestination,
    usePostSetupHints,
} from '@/lib/setup/core/hooks'
import {
    postSetupBoardUrl,
    resolvePostSetupRedirect,
    withOnboardingGuide,
} from '@/lib/setup/core/redirect-target'

/**
 * Shown until the server has said whether this node is configured and whether an install is
 * running. After a few seconds it says what to check, because an unanswered question here is almost
 * always a wrong or missing setup link.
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
        <PageFrame>
            <PageHeader title="Checking this server" />
            <div className="flex items-center gap-3">
                <Spinner label="Checking this server" />
                <p className="text-muted-foreground">
                    Asking the setup service what state this node is in.
                </p>
            </div>
            {slow ? (
                <InlineAlert
                    tone="warn"
                    title="This is taking longer than expected"
                >
                    Make sure you opened the claim link the installer printed,
                    and that the setup service is running.
                </InlineAlert>
            ) : null}
        </PageFrame>
    )
}

/** The orchestrator did not answer: the one state the rest of the page cannot work around. */
export function ConnectionProblem({
    message,
    retrying,
    onRetry,
}: {
    message: string
    retrying: boolean
    onRetry: () => void
}) {
    return (
        <PageFrame>
            <PageHeader
                title="Setup cannot reach the orchestrator"
                description="Nothing on this server has been changed. The page keeps asking, and it carries on by itself once the orchestrator answers."
            />
            <ReadError what="the setup state" onRetry={onRetry} />
            <InlineAlert tone="danger" title="What the setup service said">
                {message}
            </InlineAlert>
            <Panel title="What to check" padded>
                <ul className="list-disc space-y-1 pl-5">
                    <li>The orchestrator container is running and healthy.</li>
                    <li>
                        <code className="font-mono">ORCHESTRATOR_URL</code> in
                        the setup service points at it.
                    </li>
                    <li>
                        You opened the setup URL, not the dashboard or the API
                        directly.
                    </li>
                </ul>
                <div className="mt-4">
                    <Button
                        variant="primary"
                        loading={retrying}
                        onClick={onRetry}
                    >
                        Try again
                    </Button>
                </div>
            </Panel>
        </PageFrame>
    )
}

/** What each hint asks of the operator, in plain words. */
const HINTS: Record<SetupHintId, { title: string; body: string }> = {
    scanning: {
        title: 'Turn on vulnerability scanning',
        body: 'Scan images for known vulnerabilities before they ship. Settings, Security.',
    },
    notifications: {
        title: 'Set up notifications',
        body: 'Get told when a release fails or a node goes quiet. Settings, Notifications.',
    },
    domain: {
        title: 'Add your domain',
        body: 'Point a domain at the platform so services get real addresses. Network, DNS.',
    },
    fleet: {
        title: 'Add another node',
        body: 'Add capacity or redundancy with a second server. Fleet, Membership.',
    },
}

/**
 * The node already has a platform. Setup runs once per node and the server refuses a second run, so
 * the wizard is not offered: the operator is told why and sent where they can work.
 *
 * If the platform has pending next steps ("hints") they are shown first; with none, the operator
 * is sent to the dashboard by itself.
 */
export function DoneScreen() {
    const destination = usePostSetupDestination({ enabled: true })
    const hints = usePostSetupHints({ enabled: true })
    const dismiss = useDismissHint()

    const pending = hints.data?.hintIds ?? []
    const url = destination.data?.url ?? resolvePostSetupRedirect()
    const isDashboard = destination.data?.kind === 'dashboard'
    // Extend the one existing CTA into the guided hand-off when (and only
    // when) the server says a dashboard exists; the API-console fallback
    // keeps its old href and label. `?onboarding=guide` is advisory intent
    // for the Board (see `withOnboardingGuide`).
    const guideUrl = isDashboard ? withOnboardingGuide(url) : url
    const boardUrl = isDashboard ? postSetupBoardUrl(url) : url
    const label = destination.data
        ? isDashboard
            ? 'Open the console — guided first project'
            : 'Open the API console'
        : 'Continue'

    // The redirect waits for BOTH answers: the destination (so it never guesses) and the hints (so a
    // pending next step is not skipped over). A hint query that failed counts as "none". Only a
    // dashboard is worth redirecting to: the API console is a fallback the operator should choose.
    const settled = destination.isSuccess && !hints.isPending
    const redirecting = settled && pending.length === 0 && isDashboard
    useEffect(() => {
        if (redirecting) window.location.assign(url)
    }, [redirecting, url])

    return (
        <PageFrame>
            <PageHeader
                title="Setup is complete"
                meta={<StatusMark tone="live" word="Configured" />}
                description="This node already runs a platform. Setup runs once per node, so it cannot be started again here."
                actions={
                    <Button variant="primary" size="lg" asChild>
                        <a href={guideUrl}>{label}</a>
                    </Button>
                }
            />
            {redirecting ? (
                <div className="flex items-center gap-3">
                    <Spinner label="Opening" />
                    <p className="text-muted-foreground">
                        Opening the dashboard. Use the button above if nothing
                        happens.
                    </p>
                </div>
            ) : null}
            {pending.length > 0 ? (
                <Panel title="Next steps" meta={String(pending.length)}>
                    <ul className="divide-border divide-y">
                        {pending.map((id) => (
                            <li
                                key={id}
                                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                            >
                                <div className="min-w-0">
                                    <p className="font-medium">
                                        {HINTS[id].title}
                                    </p>
                                    <p className="text-muted-foreground">
                                        {HINTS[id].body}
                                    </p>
                                </div>
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    loading={
                                        dismiss.isPending &&
                                        dismiss.variables === id
                                    }
                                    onClick={() => {
                                        dismiss.mutate(id)
                                    }}
                                >
                                    Dismiss
                                </Button>
                            </li>
                        ))}
                    </ul>
                    {dismiss.isError ? (
                        <div className="border-border border-t p-4">
                            <InlineAlert
                                tone="danger"
                                title="Could not dismiss that step"
                            >
                                Open the claim link the installer printed in
                                this browser, then try again.
                            </InlineAlert>
                        </div>
                    ) : null}
                </Panel>
            ) : null}
            {isDashboard ? (
                <p className="text-muted-foreground">
                    Then run the post-setup health sweep from the Board —{' '}
                    <a
                        href={boardUrl}
                        className="text-primary font-medium hover:underline"
                    >
                        open the Board
                    </a>
                    .
                </p>
            ) : null}
            <p className="text-muted-foreground">
                To change settings or add nodes, use the platform console.
            </p>
        </PageFrame>
    )
}
