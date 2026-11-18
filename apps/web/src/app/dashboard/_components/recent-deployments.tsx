'use client'

import { ArrowUpRight } from 'lucide-react'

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
            className="group focus-visible:outline-ring hover:bg-accent/25 focus-visible:bg-accent/25 flex h-10 items-center gap-3 px-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
            <span className="text-muted-foreground w-14 shrink-0 text-xs">
                Deploy
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {deployLabel(deployment)}
            </span>
            <span className="text-muted-foreground hidden shrink-0 items-center gap-1.5 text-xs sm:flex">
                <span className="capitalize">{deployment.environment}</span>
                <span aria-hidden>·</span>
                <Time iso={deployment.createdAt} />
            </span>
            <Status
                model="deployment"
                value={deployment.status}
                size="sm"
                className="shrink-0"
            />
            <span className="text-muted-foreground hidden shrink-0 items-center gap-0.5 text-xs opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 sm:inline-flex">
                Open run
                <ArrowUpRight className="size-3" aria-hidden />
            </span>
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
        <section className="border-border/60 border-t pt-3">
            <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3">
                <div className="flex items-baseline gap-2">
                    <h2 className="font-display text-sm font-semibold">
                        Recent deployments
                    </h2>
                    {rows.length > 0 ? (
                        <span className="text-muted-foreground text-xs tabular-nums">
                            {String(rows.length)} newest of {String(total)}
                        </span>
                    ) : null}
                </div>
                <AuthDashboardDeployments.Link className="text-muted-foreground hover:text-foreground focus-visible:outline-ring inline-flex items-center gap-0.5 text-xs font-medium focus-visible:outline-2">
                    all
                    <ArrowUpRight className="size-3" aria-hidden />
                </AuthDashboardDeployments.Link>
            </header>

            {loading ? (
                <ContentReserve
                    shape="lines"
                    count={STREAM_LIMIT}
                    label="Reading recent deployments…"
                    className="mt-2"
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
                    className="px-3"
                    title="No deployment has run yet"
                    reason="Each rollout of a service appears here with its status."
                    action={{
                        label: 'Open projects',
                        href: AuthDashboardProjects(),
                    }}
                />
            ) : (
                <ul className="divide-border/40 mt-1 divide-y">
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
