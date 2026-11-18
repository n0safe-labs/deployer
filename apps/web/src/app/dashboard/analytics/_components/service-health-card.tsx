'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { StatusBadge } from '@/components/dashboard'
import { AuthDashboardProjects } from '@/routes'

import { CardBody, DataSourceBadge } from './card-states'
import { LiveStreamStatus } from './live-stream'

import type { LiveQueryState } from '../_utils/history-state'

export interface ServiceHealthRow {
    serviceName: string
    status: string
    /** Share of probes that passed in the last 24 hours; `undefined` when none ran. */
    uptime: number | undefined
}

export function ServiceHealthCard({
    rows,
    source,
    loading,
    error,
    stream,
    onRetry,
}: {
    rows: ServiceHealthRow[]
    source: string | undefined
    loading: boolean
    error: boolean
    stream: LiveQueryState
    onRetry: () => void
}) {
    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                <div>
                    <CardTitle className="text-base">Service health</CardTitle>
                    <CardDescription>
                        Status from each service&apos;s latest health probe, or
                        its latest deployment when no probe has run. Uptime is
                        the share of probes that passed in the last 24 hours.
                    </CardDescription>
                </div>
                <DataSourceBadge source={source} />
            </CardHeader>
            <CardContent>
                <CardBody
                    loading={loading}
                    error={error}
                    onRetry={onRetry}
                    empty={rows.length === 0}
                    height="h-64"
                    emptyText="No services are registered yet, so there is no health to report."
                    emptyAction={
                        <Button asChild size="sm" variant="outline">
                            <AuthDashboardProjects.Link>
                                Go to projects
                            </AuthDashboardProjects.Link>
                        </Button>
                    }
                >
                    <ul className="divide-border/50 max-h-64 divide-y overflow-y-auto">
                        {rows.map((row) => (
                            <li
                                key={row.serviceName}
                                className="flex items-center justify-between gap-3 py-2"
                            >
                                <span className="truncate text-sm font-medium">
                                    {row.serviceName}
                                </span>
                                <span className="flex shrink-0 items-center gap-3">
                                    <span className="text-muted-foreground text-xs tabular-nums">
                                        {row.uptime === undefined
                                            ? 'uptime not reported'
                                            : `${String(row.uptime)}% over 24 h`}
                                    </span>
                                    <StatusBadge status={row.status} />
                                </span>
                            </li>
                        ))}
                    </ul>
                </CardBody>
                <LiveStreamStatus query={stream} staleAfterMs={35_000} />
            </CardContent>
        </Card>
    )
}
