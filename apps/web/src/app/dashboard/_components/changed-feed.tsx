'use client'

import { ArrowUpRight, Rocket } from 'lucide-react'
import { useRouter } from 'next/navigation'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import {
    EmptyState,
    EnvironmentBadge,
    StatusBadge,
    statusToneClasses,
    statusToneFrom,
} from '@/components/dashboard'
import { cn } from '@/lib/utils'
import {
    AuthDashboardDeployments,
    AuthDashboardProjects,
} from '@/routes'

import { Panel, PanelHeader } from './panel'
import { RelativeTime } from '@/components/dashboard/relative-time'

/** The stream is five rows; "all" is the deployments page. */
const CHANGE_LIMIT = 5

export interface RecentDeployment {
    id: string
    serviceId: string
    serviceName: string | null
    projectId: string | null
    status: string
    environment: string
    createdAt: string
}

function DeploymentRow({ dep }: { dep: RecentDeployment }) {
    const body = (
        <>
            <span
                aria-hidden
                className={cn(
                    'size-2 shrink-0 rounded-full',
                    statusToneClasses[statusToneFrom(dep.status)]
                )}
            />
            <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                    {dep.serviceName ?? 'Unknown service'}
                </p>
                <p className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-xs">
                    <EnvironmentBadge
                        environment={dep.environment}
                        className="hidden sm:inline-flex"
                    />
                    <span className="hidden sm:inline" aria-hidden>
                        ·
                    </span>
                    <RelativeTime value={dep.createdAt} />
                </p>
            </div>
            <StatusBadge status={dep.status} className="shrink-0" />
        </>
    )

    if (dep.projectId === null) {
        return (
            <div className="flex items-center gap-3 px-4 py-2.5 opacity-70">
                {body}
            </div>
        )
    }
    return (
        <AuthDashboardDeployments.Link
            search={{
                project: dep.projectId,
                service: dep.serviceId,
            }}
            className="hover:bg-accent/25 focus-visible:bg-accent/25 focus-visible:outline-ring flex items-center gap-3 px-4 py-2.5 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
            {body}
        </AuthDashboardDeployments.Link>
    )
}

/**
 * What changed lately — one stream, not a second set of counts.
 *
 * The band says what is true now and the queue says what needs a decision; this
 * list says what moved (deployments today; the BFF's `recentActivity` is the
 * join point once it lands). Rows keep their own status dot AND label, and a
 * row without a project is quiet rather than a dead link.
 */
export function ChangedFeed({
    deployments,
    loading,
    error,
    onRetry,
}: {
    deployments: RecentDeployment[]
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const router = useRouter()
    const rows = deployments.slice(0, CHANGE_LIMIT)

    return (
        <Panel>
            <PanelHeader
                title="What changed"
                meta={
                    rows.length > 0
                        ? `${String(rows.length)} newest`
                        : undefined
                }
                action={
                    <AuthDashboardDeployments.Link className="text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5 text-xs font-medium">
                        All deployments
                        <ArrowUpRight className="size-3" aria-hidden />
                    </AuthDashboardDeployments.Link>
                }
            />

            {loading ? (
                <div aria-busy="true" className="divide-border/40 divide-y">
                    {[0, 1, 2, 3, 4].map((i) => (
                        <div
                            key={i}
                            className="flex items-center gap-3 px-4 py-2.5"
                        >
                            <Skeleton className="size-2 rounded-full" />
                            <div className="flex-1 space-y-1.5">
                                <Skeleton className="h-3.5 w-40" />
                                <Skeleton className="h-3 w-24" />
                            </div>
                            <Skeleton className="h-5 w-16 rounded-md" />
                        </div>
                    ))}
                </div>
            ) : error ? (
                <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                    <p className="text-muted-foreground flex-1 text-sm">
                        Recent deployments could not be read.
                    </p>
                    <Button size="sm" variant="outline" onClick={onRetry}>
                        Try again
                    </Button>
                </div>
            ) : rows.length === 0 ? (
                <EmptyState
                    compact
                    className="rounded-none border-0 bg-transparent"
                    icon={Rocket}
                    title="No deployments yet"
                    description="Each rollout of a service shows up here with its status. Create a project and deploy a service to get started."
                    action={{
                        label: 'Create a project',
                        onClick: () => {
                            router.push(AuthDashboardProjects())
                        },
                    }}
                />
            ) : (
                <ul className="divide-border/40 divide-y">
                    {rows.map((dep) => (
                        <li key={dep.id}>
                            <DeploymentRow dep={dep} />
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}
