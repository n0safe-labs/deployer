'use client'

import { ExternalLink } from 'lucide-react'

import type { Deployment, DeploymentStatus } from '@deployer/contracts-entities'


import { Status } from '@/components/dashboard/status/Status'
import { formatNumber, formatPercent } from '@/lib/format'
import { formatDuration } from '@/lib/format/time'

import { selectStuckAfterSuccess } from '../../../projects/_utils/stuck-after-success'

import type { ReactNode } from 'react'

function Row({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="border-border/60 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b py-1.5 last:border-b-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="min-w-0 text-right text-sm break-all">{children}</dd>
        </div>
    )
}

function RecordedLink({ url, note }: { url: string; note: string }) {
    return (
        <span className="inline-flex flex-wrap items-baseline justify-end gap-1.5">
            <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground inline-flex items-center gap-1 font-mono text-xs underline underline-offset-4"
            >
                {url}
                <ExternalLink className="size-3" aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
            </a>
            <span className="text-muted-foreground text-xs">{note}</span>
        </span>
    )
}

/**
 * What this run recorded about serving, and what this console cannot see.
 *
 * The route does not probe the recorded health URL (no probe endpoint is wired
 * in the web client) and reads no container list for the run, so a successful
 * run is *unverified*, never green: the only honest verdict is the one
 * `selectStuckAfterSuccess` can derive from recorded facts.
 */
export function RunVerification({
    run,
    status,
}: {
    run: Deployment
    status: DeploymentStatus
}) {
    const verdict = selectStuckAfterSuccess({
        status,
        domainUrl: run.domainUrl,
        healthCheckUrl: run.healthCheckUrl,
        replicas: [],
        replicasUnknown: true,
    })

    const headline =
        status === 'success'
            ? 'Unverified — this console cannot observe whether the route answers.'
            : status === 'failed'
              ? 'Failed — the run stopped before it finished.'
              : status === 'cancelled'
                ? 'Cancelled — the run was stopped before it finished.'
                : 'Still running — there is no verdict yet.'

    const progress = run.progress

    return (
        <div className="space-y-3">
            <p
                className={
                    status === 'success'
                        ? 'text-status-pending text-sm font-medium'
                        : status === 'failed'
                          ? 'text-status-danger text-sm font-medium'
                          : 'text-muted-foreground text-sm font-medium'
                }
            >
                {headline}
            </p>
            <dl className="border-border/60 border-t">
                <Row label="Domain">
                    {run.domainUrl === null ? (
                        <span className="text-muted-foreground">
                            no domain recorded on this run
                        </span>
                    ) : (
                        <RecordedLink
                            url={run.domainUrl}
                            note="recorded, not verified"
                        />
                    )}
                </Row>
                <Row label="Health check">
                    {run.healthCheckUrl === null ? (
                        <span className="text-muted-foreground">
                            no health URL recorded on this run
                        </span>
                    ) : (
                        <RecordedLink
                            url={run.healthCheckUrl}
                            note="recorded, not re-probed"
                        />
                    )}
                </Row>
                <Row label="Connectivity">
                    {run.connectivityStatus === null ? (
                        <span className="text-muted-foreground">
                            not reported
                        </span>
                    ) : (
                        <Status
                            model="connectivity"
                            value={run.connectivityStatus}
                            form="inline"
                            size="sm"
                        />
                    )}
                </Row>
                <Row label="Progress">
                    {progress === null ? (
                        <span className="text-muted-foreground">
                            no progress reported
                        </span>
                    ) : (
                        <span className="text-sm tabular-nums">
                            {formatPercent(progress.overallPercent, {
                                scale: 'percent',
                            })}
                            {progress.completedNodes !== undefined &&
                            progress.totalNodes !== undefined
                                ? ` · ${formatNumber(progress.completedNodes)} of ${formatNumber(progress.totalNodes)} nodes`
                                : ''}
                            {progress.etaSeconds === undefined
                                ? ''
                                : ` · ${formatDuration(progress.etaSeconds * 1000)} remaining`}
                        </span>
                    )}
                </Row>
            </dl>
            <div>
                <p className="text-muted-foreground text-xs font-medium">
                    Not observed
                </p>
                <ul className="text-muted-foreground mt-1 space-y-1 text-sm">
                    {verdict.notReported.map((line) => (
                        <li key={line}>{line}</li>
                    ))}
                </ul>
            </div>
        </div>
    )
}

