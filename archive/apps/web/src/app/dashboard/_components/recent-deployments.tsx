'use client'

import { ArrowUpRight, Rocket } from 'lucide-react'

import type { Deployment } from '@deployer/contracts-entities'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { Status } from '@/components/dashboard/status/Status'
import { AuthDashboardDeployments, AuthDashboardProjects } from '@/routes'

/** The stream is five rows; "all" is the deployments ledger. */
const STREAM_LIMIT = 5

function deployLabel(deployment: Deployment): string {
    return deployment.containerName ?? `run ${deployment.id.slice(0, 8)}`
}

function DeploymentRow({ deployment }: { deployment: Deployment }) {
    return (
        <AuthDashboardDeployments.Link
            search={{ deploymentId: deployment.id }}
            className="group focus-visible:outline-ring hover:bg-muted/40 focus-visible:bg-muted/40 flex items-center gap-3.5 px-4 py-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
            <span
                aria-hidden
                className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg"
            >
                <Rocket className="size-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                    {deployLabel(deployment)}
                </p>
                <p className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-xs">
                    <span className="capitalize">{deployment.environment}</span>
                    <span aria-hidden>·</span>
                    <Time iso={deployment.createdAt} />
                </p>
            </div>
            <Status
                model="deployment"
                value={deployment.status}
                size="sm"
                className="shrink-0"
            />
            <ArrowUpRight
                className="text-muted-foreground size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                aria-hidden
            />
        </AuthDashboardDeployments.Link>
    )
}

/**
 * "Recent deployments" — the change stream, honestly named.
 *
 * The audit's defect was the label: "What changed" over a deployments-only read
 * claims a merged stream it does not have. Until the BFF's `recentActivity`
 * lands, the header says what the rows are.
 *
 * The name comes from the deployment row itself (`containerName`). The old
 * version joined a 100-service window and printed "Unknown service" when the
 * service fell outside it — a window artifact rendered as a product fact.
 */
export function RecentDeployments({
    deployments,
    total,
    loading,
    error,
    onRetry,
}: {
    deployments: readonly Deployment[]
    total: number
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const rows = deployments.slice(0, STREAM_LIMIT)

    return (
        <section className="bg-card border-border/60 overflow-hidden rounded-2xl border shadow-sm">
            <header className="border-border/50 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-3">
                <div className="flex items-center gap-2.5">
                    <h2 className="font-display text-base font-semibold">
                        Recent deployments
                    </h2>
                    {rows.length > 0 ? (
                        <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs font-medium tabular-nums">
                            {String(rows.length)} newest of {String(total)}
                        </span>
                    ) : null}
                </div>
                <AuthDashboardDeployments.Link className="text-muted-foreground hover:text-foreground focus-visible:outline-ring inline-flex items-center gap-0.5 text-xs font-medium focus-visible:outline-2">
                    all
                    <ArrowUpRight className="size-4" aria-hidden />
                </AuthDashboardDeployments.Link>
            </header>

            {loading ? (
                <ContentReserve
                    shape="lines"
                    count={STREAM_LIMIT}
                    label="Reading recent deployments…"
                    className="p-4"
                />
            ) : error ? (
                <PageError
                    register="blocked"
                    title="Recent deployments could not be read"
                    message="The deployment ledger did not answer; rows may be missing."
                    onRetry={onRetry}
                />
            ) : rows.length === 0 ? (
                <EmptyState
                    compact
                    className="px-4 py-6"
                    title="No deployment has run yet"
                    reason="Each run of a service appears here with its status."
                    action={{
                        label: 'Open projects',
                        href: AuthDashboardProjects(),
                    }}
                />
            ) : (
                <ul className="divide-border/50 divide-y">
                    {rows.map((deployment) => (
                        <li key={deployment.id}>
                            <DeploymentRow deployment={deployment} />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    )
}
