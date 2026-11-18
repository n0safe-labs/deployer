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
import { Time } from '@/components/dashboard/relative-time'
import { AuthDashboardProjects } from '@/routes'

import { CardBody, DataSourceBadge } from './card-states'

export interface ServiceHealthRow {
    serviceName: string
    status: string
    /**
     * When the state was last observed — the latest deployment's time. `null`
     * when the service has never deployed. Nothing probes health yet, so this is
     * the only check age that exists.
     */
    lastCheck: string | Date | null
}

export function ServiceHealthCard({
    rows,
    source,
    loading,
    error,
    onRetry,
}: {
    rows: ServiceHealthRow[]
    source: string | undefined
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                <div>
                    <CardTitle className="text-base">Service health</CardTitle>
                    <CardDescription>
                        Status from each service&apos;s latest deployment.
                        Uptime is not measured, so only the status and the age
                        of that deployment are shown.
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
                                        {row.lastCheck === null ? (
                                            'no deployment yet'
                                        ) : (
                                            <Time
                                                iso={row.lastCheck}
                                                fallback="unknown when"
                                            />
                                        )}
                                    </span>
                                    <StatusBadge status={row.status} />
                                </span>
                            </li>
                        ))}
                    </ul>
                </CardBody>
            </CardContent>
        </Card>
    )
}
