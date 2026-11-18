'use client'

import { Boxes, Globe, Layers, ListTree } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import {
    PageErrorState,
    StatStrip,
    StatStripItem,
    StatusBadge,
} from '@/components/dashboard'
import { useClusterServices, useClusterTasks } from '@/domains/cluster/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'

import { CopyId } from '../../_components/copy-id-button'

import { SwarmServiceActions } from './swarm-service-actions'

interface ServiceRow {
    id: string
    name: string
    mode: 'global' | 'replicated'
    replicas: number | null
    image: string
    desiredTasks: number
    runningTasks: number
    labels?: Record<string, string>
}

interface TaskRow {
    id: string
    serviceId: string
    serviceName: string
    nodeId: string | null
    slot: number | null
    state: string
    desiredState: string
    error?: string | null
    image?: string
}

/**
 * FleetWorkloadsPanel — the mesh-wide workload surface of the cluster page.
 *
 * Two tables fed by the real fleet API:
 *  - Services: every swarm service (global runs everywhere, replicated has
 *    a target replica count) with desired vs running task counts.
 *  - Tasks: live swarm tasks, filterable by service.
 *
 * This is the "cluster is not a node" spine: workloads live here at the
 * fleet level; per-node resources live on the node workspace.
 */
export function FleetWorkloadsPanel() {
    const [serviceFilter, setServiceFilter] = useState<string>('all')
    const canManage = useIsPlatformAdmin()

    const {
        data: servicesData,
        isLoading,
        error,
        refetch,
    } = useClusterServices()
    const {
        data: tasksData,
        isLoading: tasksLoading,
        isError: tasksError,
    } = useClusterTasks(
        serviceFilter === 'all' ? {} : { serviceId: serviceFilter }
    )

    const services = useMemo<ServiceRow[]>(
        () =>
            (servicesData ?? []).map((s) => ({
                id: s.id,
                name: s.name,
                mode: s.mode,
                replicas: s.replicas,
                image: s.image,
                desiredTasks: s.desiredTasks,
                runningTasks: s.runningTasks,
                labels: s.labels,
            })),
        [servicesData]
    )

    const tasks = useMemo<TaskRow[]>(
        () =>
            (tasksData ?? []).map((t) => ({
                id: t.id,
                serviceId: t.serviceId,
                serviceName: t.serviceName,
                nodeId: t.nodeId,
                slot: t.slot,
                state: t.state,
                desiredState: t.desiredState,
                error: t.error ?? null,
                image: t.image,
            })),
        [tasksData]
    )

    if (isLoading) return <Skeleton aria-busy="true" className="h-72 w-full" />

    if (error) {
        return (
            <PageErrorState
                title="Unable to load swarm workloads"
                message="Swarm services and tasks could not be read. Check that the Docker engine is in Swarm mode and reachable."
                onRetry={() => void refetch()}
            />
        )
    }

    const runningTasks = tasks.filter((t) => t.state === 'running').length
    const globalCount = services.filter((s) => s.mode === 'global').length

    return (
        <div className="space-y-5">
            {/* Fleet health strip */}
            <StatStrip>
                <StatStripItem
                    icon={Boxes}
                    label="Services"
                    value={services.length}
                />
                <StatStripItem
                    icon={Globe}
                    label="Global"
                    value={globalCount}
                    hint={globalCount > 0 ? 'on every node' : undefined}
                />
                <StatStripItem
                    icon={ListTree}
                    label="Tasks"
                    value={tasksError ? undefined : tasks.length}
                    hint={tasksError ? 'read failed' : undefined}
                />
                <StatStripItem
                    icon={Layers}
                    label="Running"
                    value={
                        tasksError
                            ? undefined
                            : `${String(runningTasks)} / ${String(tasks.length)}`
                    }
                    tone={
                        tasksError
                            ? undefined
                            : runningTasks === tasks.length
                              ? 'live'
                              : tasks.length === 0
                                ? undefined
                                : 'pending'
                    }
                />
            </StatStrip>

            {/* Services */}
            <Card>
                <CardHeader>
                    <CardTitle>Swarm services</CardTitle>
                    <CardDescription>
                        Services are mesh-wide objects. Global services run on
                        every node; replicated services have a target replica
                        count. Tasks are per-node — drill into a node to see its
                        share.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <Table stickyHeader containerClassName="max-h-96">
                        <TableHeader>
                            <TableRow>
                                <TableHead>Service</TableHead>
                                <TableHead>Mode</TableHead>
                                <TableHead
                                    className="text-right"
                                    title="Tasks the service should have"
                                >
                                    Desired
                                </TableHead>
                                <TableHead title="Tasks currently running">
                                    Running
                                </TableHead>
                                <TableHead>Image</TableHead>
                                <TableHead className="text-right">
                                    Actions
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {services.length === 0 ? (
                                <TableRow>
                                    <TableCell
                                        colSpan={6}
                                        className="text-muted-foreground py-10 text-center text-sm"
                                    >
                                        No swarm services yet. A service shows
                                        up here once a deployment schedules it
                                        (or a platform component is supervised).
                                    </TableCell>
                                </TableRow>
                            ) : (
                                services.map((service) => (
                                    <TableRow key={service.id}>
                                        <TableCell>
                                            <div className="flex items-center gap-2">
                                                <span className="font-mono text-sm font-medium">
                                                    {service.name}
                                                </span>
                                                {service.labels?.[
                                                    'deployer.managed'
                                                ] === 'true' && (
                                                    <Badge
                                                        variant="secondary"
                                                        className="font-mono text-[10px] uppercase"
                                                    >
                                                        managed
                                                    </Badge>
                                                )}
                                            </div>
                                        </TableCell>
                                        <TableCell>
                                            <Badge
                                                variant={
                                                    service.mode === 'global'
                                                        ? 'default'
                                                        : 'secondary'
                                                }
                                            >
                                                {service.mode}
                                                {service.mode ===
                                                    'replicated' &&
                                                service.replicas != null
                                                    ? ` × ${String(service.replicas)}`
                                                    : ''}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-right font-mono tabular-nums">
                                            {service.desiredTasks}
                                        </TableCell>
                                        <TableCell className="text-center">
                                            <div className="flex items-center justify-center gap-1.5">
                                                {service.runningTasks > 0 &&
                                                service.runningTasks >=
                                                    service.desiredTasks ? (
                                                    <StatusBadge status="healthy" />
                                                ) : service.runningTasks > 0 ? (
                                                    <StatusBadge status="degraded" />
                                                ) : (
                                                    <StatusBadge status="inactive" />
                                                )}
                                                <span className="font-mono">
                                                    {service.runningTasks}
                                                </span>
                                            </div>
                                        </TableCell>
                                        <TableCell className="text-muted-foreground max-w-80 truncate font-mono text-xs">
                                            {service.image || '—'}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <SwarmServiceActions
                                                service={service}
                                                disabled={!canManage}
                                            />
                                        </TableCell>
                                    </TableRow>
                                ))
                            )}
                        </TableBody>
                    </Table>
                    <p className="text-muted-foreground mt-3 text-xs">
                        Scale applies to replicated services only. A global
                        service runs one task per node, and the API refuses to
                        scale it rather than silently switching it to
                        replicated. The menu item stays disabled for that
                        reason.
                    </p>
                </CardContent>
            </Card>

            {/* Tasks */}
            <Card>
                <CardHeader className="flex-row items-center justify-between gap-4 space-y-0">
                    <div>
                        <CardTitle>Swarm tasks</CardTitle>
                        <CardDescription>
                            Where each task of each service is running right
                            now, with the error that stopped it if it failed.
                        </CardDescription>
                    </div>
                    <Select
                        value={serviceFilter}
                        onValueChange={setServiceFilter}
                        aria-label="Filter by service"
                    >
                        <SelectTrigger
                            className="w-full sm:w-56"
                            aria-label="Filter tasks by service"
                        >
                            <SelectValue placeholder="All services" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All services</SelectItem>
                            {services.map((service) => (
                                <SelectItem key={service.id} value={service.id}>
                                    {service.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </CardHeader>
                <CardContent>
                    {tasksError ? (
                        <p
                            role="status"
                            className="text-status-pending text-sm"
                        >
                            The task list could not be read, so task placement
                            is unknown — not empty. The services above still
                            come from their own read.
                        </p>
                    ) : tasksLoading ? (
                        <Skeleton aria-busy="true" className="h-40 w-full" />
                    ) : (
                        <Table stickyHeader containerClassName="max-h-96">
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Task</TableHead>
                                    <TableHead>Service</TableHead>
                                    <TableHead>Node</TableHead>
                                    <TableHead className="text-center">
                                        Slot
                                    </TableHead>
                                    <TableHead>State</TableHead>
                                    <TableHead>Desired</TableHead>
                                    <TableHead>Error</TableHead>
                                    <TableHead>Image</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {tasks.length === 0 ? (
                                    <TableRow>
                                        <TableCell
                                            colSpan={8}
                                            className="text-muted-foreground py-10 text-center text-sm"
                                        >
                                            {serviceFilter === 'all'
                                                ? 'No tasks are scheduled yet.'
                                                : 'This service has no tasks right now.'}
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    tasks.map((task) => (
                                        <TableRow key={task.id}>
                                            <TableCell>
                                                <CopyId
                                                    value={task.id}
                                                    label="task id"
                                                />
                                            </TableCell>
                                            <TableCell className="font-medium">
                                                {task.serviceName ||
                                                    task.serviceId.slice(0, 8)}
                                            </TableCell>
                                            <TableCell>
                                                {task.nodeId ? (
                                                    <CopyId
                                                        value={task.nodeId}
                                                        label="node id"
                                                    />
                                                ) : (
                                                    <span className="text-muted-foreground">
                                                        —
                                                    </span>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-center font-mono text-xs">
                                                {task.slot ?? '—'}
                                            </TableCell>
                                            <TableCell>
                                                <StatusBadge
                                                    status={
                                                        task.state === 'running'
                                                            ? 'healthy'
                                                            : task.state ===
                                                                    'failed' ||
                                                                task.state ===
                                                                    'rejected'
                                                              ? 'unhealthy'
                                                              : task.state ===
                                                                  'shutdown'
                                                                ? 'inactive'
                                                                : 'degraded'
                                                    }
                                                />
                                            </TableCell>
                                            <TableCell className="text-muted-foreground text-xs">
                                                {task.desiredState}
                                            </TableCell>
                                            <TableCell
                                                className="text-destructive max-w-64 truncate text-xs"
                                                title={task.error ?? undefined}
                                            >
                                                {task.error ?? ''}
                                            </TableCell>
                                            <TableCell className="text-muted-foreground max-w-70 truncate font-mono text-xs">
                                                {task.image === ''
                                                    ? '—'
                                                    : task.image}
                                            </TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}
