'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { SetupPostSetupDestination } from '@deployer/contracts-entities'
import type { ProgressTask } from '@deployer/ui/components/setup/progress-tasks'
import { usePlatformVerification } from '@deployer/ui/components/setup/use-platform-verification'

import { setupApi } from '@/domains/setup/api'
import { formatAbsolute } from '@/lib/format/time'

/**
 * The one completion surface: what this install actually has, and whether the
 * platform REALLY answers — from the server's ingress check and from this
 * browser's own probe.
 *
 * It deliberately does not congratulate anyone: the rows are facts, and the only
 * way OUT is unlocked by verification. A failed check offers a re-check and a
 * way out that is labelled unverified (wave-3/30 §2.2 F5). The title, the
 * sentence and the landmark belong to `PublicShell`.
 */
export interface SetupCompleteProps {
    /** Resolved by the server; `null` when that read failed. */
    destination: SetupPostSetupDestination | null
    /** Node config as the server reports it; `null` when that read failed. */
    node: {
        strategy: 'local' | 'remote' | null
        configuredAt: string | null
    } | null
    /** Reads that failed — stated, never rendered as a missing feature. */
    couldNotCheck: string[]
}

export function SetupComplete({
    destination,
    node,
    couldNotCheck,
}: SetupCompleteProps) {
    const [round, setRound] = useState(0)

    return (
        <div className="space-y-6">
            <dl className="divide-border/60 border-border/60 divide-y rounded-xl border text-sm">
                <Row
                    label="Endpoint"
                    value={destination?.url ?? 'could not check'}
                />
                <Row
                    label="Admin"
                    value="not held by this host — the password was never stored, and setup runs on its own address"
                />
                <Row label="Cluster" value={describeCluster(node)} />
                <Row label="Dashboard" value={describeDashboard(destination)} />
                {node?.configuredAt ? (
                    <Row
                        label="Configured"
                        value={formatAbsolute(node.configuredAt)}
                    />
                ) : null}
            </dl>

            {couldNotCheck.length === 0 ? null : (
                <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-xs">
                    {couldNotCheck.map((reason) => (
                        <li key={reason}>{reason}</li>
                    ))}
                </ul>
            )}

            <Verification
                key={round}
                destination={destination}
                onRecheck={() => {
                    setRound((n) => n + 1)
                }}
            />
        </div>
    )
}

/**
 * The honest counterweight to a success toast: the two rows the wizard gates its
 * Continue button on, re-run here — server routing per target, then this
 * browser's own probe of the returned URL.
 */
function Verification({
    destination,
    onRecheck,
}: {
    destination: SetupPostSetupDestination | null
    onRecheck: () => void
}) {
    const { tasks, passed, failed } = usePlatformVerification(setupApi)
    const destinationUrl = destination?.url ?? '/dashboard'
    const destinationLabel =
        destination?.kind === 'dashboard'
            ? 'Open the command center'
            : 'Open the console'

    return (
        <section aria-labelledby="verification-heading" className="space-y-3">
            <h2 id="verification-heading" className="text-sm font-semibold">
                {passed
                    ? 'Verified from this browser'
                    : failed
                      ? 'Could not verify from this browser'
                      : 'Verifying the platform…'}
            </h2>
            <ul className="divide-border/60 border-border/60 divide-y rounded-xl border text-sm">
                {tasks.map((task) => (
                    <li
                        key={task.id}
                        className="flex items-start gap-3 px-4 py-2.5"
                    >
                        <span
                            aria-hidden="true"
                            className={`mt-0.5 font-mono ${taskTone(task)}`}
                        >
                            {taskMark(task)}
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="font-medium">{task.label}</span>
                            <span className="text-muted-foreground">
                                {' — '}
                                {task.description}
                            </span>
                        </span>
                    </li>
                ))}
            </ul>

            {passed ? (
                <Button asChild size="sm">
                    <a href={destinationUrl}>{destinationLabel}</a>
                </Button>
            ) : failed ? (
                <div className="flex flex-wrap items-center gap-3">
                    <Button size="sm" variant="outline" onClick={onRecheck}>
                        Re-check the platform
                    </Button>
                    <a
                        href={destinationUrl}
                        className="text-muted-foreground hover:text-foreground text-sm"
                    >
                        {destinationLabel} unverified
                    </a>
                </div>
            ) : (
                <p className="text-muted-foreground text-xs">
                    The way out appears once the platform answers.
                </p>
            )}
        </section>
    )
}

function Row({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="max-w-full truncate font-mono text-xs" title={value}>
                {value}
            </dd>
        </div>
    )
}

function describeCluster(node: SetupCompleteProps['node']): string {
    if (node === null) return 'could not check'
    if (node.strategy === 'local') return 'founded on this node'
    if (node.strategy === 'remote') return 'joined an existing cluster'
    return 'not recorded'
}

function describeDashboard(
    destination: SetupPostSetupDestination | null
): string {
    if (destination === null) return 'could not check'
    return destination.managedWebEnabled
        ? `managed — ${destination.url}`
        : 'not enabled — the API console is the destination'
}

function taskMark(task: ProgressTask): string {
    if (task.status === 'done') return '✓'
    if (task.status === 'error') return '✕'
    if (task.status === 'running') return '…'
    return '–'
}

function taskTone(task: ProgressTask): string {
    if (task.status === 'done') return 'text-status-live'
    if (task.status === 'error') return 'text-status-danger'
    return 'text-muted-foreground'
}
