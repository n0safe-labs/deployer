'use client'

import { ArrowRight, Rocket } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, StatusBadge } from '@/components/dashboard'
import { AuthDashboardDeployments } from '@/routes'

import { CopyButton } from '../../../network/_components/copy-button'
import { Age } from '../../../network/_components/network-copy'

export interface DeploymentRow {
    id: string
    serviceId: string
    status: string
    environment?: string | null
    deployStartedAt?: string | null
    createdAt?: string | null
}

export function NodeDeploymentsTab({
    deployments,
    isLoading = false,
    isError = false,
    onRetry,
}: {
    deployments: readonly DeploymentRow[]
    isLoading?: boolean
    isError?: boolean
    onRetry?: () => void
}) {
    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex flex-wrap items-center justify-between gap-3">
                    <span>Deployments on this node</span>
                    <AuthDashboardDeployments.Link className="text-primary inline-flex items-center gap-1 text-sm font-medium hover:underline">
                        All deployments <ArrowRight className="size-3.5" />
                    </AuthDashboardDeployments.Link>
                </CardTitle>
                <CardDescription>
                    The 10 most recent deployments that ran here.
                </CardDescription>
            </CardHeader>
            <CardContent>
                {isError ? (
                    <p role="status" className="text-muted-foreground text-sm">
                        This node&apos;s deployments could not be read, so the
                        list is unknown — not empty.{' '}
                        {onRetry ? (
                            <Button
                                variant="link"
                                size="sm"
                                className="h-auto p-0"
                                onClick={onRetry}
                            >
                                Retry
                            </Button>
                        ) : null}
                    </p>
                ) : isLoading ? (
                    <p className="text-muted-foreground text-sm">
                        Loading deployments…
                    </p>
                ) : deployments.length === 0 ? (
                    <EmptyState
                        icon={Rocket}
                        title="No deployments on this node yet"
                        description="Deployments appear here once a service is scheduled onto this node."
                    />
                ) : (
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Deployment</TableHead>
                                <TableHead>Service</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead>Environment</TableHead>
                                <TableHead>Started</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {deployments.map((d) => (
                                <TableRow key={d.id}>
                                    <TableCell>
                                        <span className="inline-flex items-center gap-1 font-mono text-xs">
                                            {d.id.slice(0, 8)}
                                            <CopyButton
                                                value={d.id}
                                                label={`Copy deployment id ${d.id}`}
                                            />
                                        </span>
                                    </TableCell>
                                    <TableCell className="font-medium">
                                        {d.serviceId}
                                    </TableCell>
                                    <TableCell>
                                        <StatusBadge status={d.status} />
                                    </TableCell>
                                    <TableCell className="text-muted-foreground text-sm">
                                        {d.environment ?? '—'}
                                    </TableCell>
                                    <TableCell className="text-muted-foreground text-sm">
                                        <Age
                                            at={
                                                d.deployStartedAt ??
                                                d.createdAt ??
                                                null
                                            }
                                        />
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                )}
            </CardContent>
        </Card>
    )
}
