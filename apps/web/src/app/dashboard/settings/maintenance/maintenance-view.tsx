'use client'

import { HardDrive, ShieldAlert, Trash2, Wrench } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, PageHeader } from '@/components/dashboard'
import { usePruneImages } from '@/domains/cluster/hooks'
import { useDockerRuntimeSnapshot } from '@/domains/docker/hooks'
import {
    useProjectDeploymentConfig,
    useProjectList,
    useUpdateProjectDeploymentConfig,
} from '@/domains/project/hooks'
import { useServiceList } from '@/domains/service/hooks'
import { useCan } from '@/lib/access/permissions'
import { getErrorMessage, isDefinedORPCError } from '@/lib/orpc/typed-errors'
import {
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral,
} from '@/routes'

import { QueryError } from '../_components/query-error'
import {
    formatBytes,
    NOT_ENFORCED_LABEL,
    retentionRows,
    summarizeDiskUsage,
    type RetentionConfig,
} from '../_utils/maintenance'

function DiskUsageCard() {
    const query = useDockerRuntimeSnapshot()
    const prune = usePruneImages()
    const canPrune = useCan('cluster:operate')
    const usage = query.data ? summarizeDiskUsage(query.data) : null
    const missingSizes =
        (usage?.imagesWithoutSize ?? 0) + (usage?.volumesWithoutSize ?? 0)

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <HardDrive className="text-primary size-5" /> Docker disk
                    usage
                </CardTitle>
                <CardDescription>
                    Images and volumes the engine reports on this node, and how
                    much of that no container references.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {query.isLoading ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        {[1, 2, 3, 4].map((i) => (
                            <Skeleton key={i} className="h-16 w-full" />
                        ))}
                    </div>
                ) : query.error ? (
                    <QueryError
                        what="Docker disk usage"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                ) : usage ? (
                    <>
                        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <div className="rounded-lg border p-3">
                                <dt className="text-muted-foreground text-xs">
                                    Images
                                </dt>
                                <dd className="text-sm font-medium">
                                    {usage.imageCount} ·{' '}
                                    {formatBytes(usage.imageBytes)}
                                </dd>
                            </div>
                            <div className="rounded-lg border p-3">
                                <dt className="text-muted-foreground text-xs">
                                    Volumes
                                </dt>
                                <dd className="text-sm font-medium">
                                    {usage.volumeCount} ·{' '}
                                    {formatBytes(usage.volumeBytes)}
                                </dd>
                            </div>
                            <div className="rounded-lg border p-3">
                                <dt className="text-muted-foreground text-xs">
                                    Unused images
                                </dt>
                                <dd className="text-sm font-medium">
                                    {usage.unusedImageCount} ·{' '}
                                    {formatBytes(usage.unusedImageBytes)}
                                </dd>
                            </div>
                            <div className="rounded-lg border p-3">
                                <dt className="text-muted-foreground text-xs">
                                    Unused volumes
                                </dt>
                                <dd className="text-sm font-medium">
                                    {usage.unusedVolumeCount} ·{' '}
                                    {formatBytes(usage.unusedVolumeBytes)}
                                </dd>
                            </div>
                        </dl>
                        <p className="text-sm">
                            Reclaimable by deleting unreferenced objects:{' '}
                            <span className="font-medium">
                                {usage.unusedImageCount +
                                    usage.unusedVolumeCount}{' '}
                                objects · {formatBytes(usage.reclaimableBytes)}
                            </span>
                        </p>
                        {missingSizes > 0 ? (
                            <p className="text-muted-foreground text-xs">
                                {missingSizes} object
                                {missingSizes === 1 ? '' : 's'} did not report a
                                size, so the totals leave them out.
                            </p>
                        ) : null}
                    </>
                ) : null}

                <p className="text-muted-foreground text-xs">
                    These are per-object sizes from the runtime snapshot. The
                    API exposes no filesystem total or build-cache figure, so
                    this page reports what the engine lists. Pruning removes
                    dangling images only; tagged images stay for rollback.
                </p>
                {canPrune ? (
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={prune.isPending}
                        onClick={() => {
                            void prune
                                .mutateAsync({ all: false })
                                .then((result) => {
                                    toast.success(
                                        `Removed ${String(result.deleted.length)} image(s), ${formatBytes(result.reclaimedBytes)} reclaimed`
                                    )
                                    void query.refetch()
                                })
                                .catch((error: unknown) => {
                                    toast.error(getErrorMessage(error))
                                })
                        }}
                    >
                        <Trash2 className="mr-2 size-4" />
                        {prune.isPending
                            ? 'Pruning…'
                            : 'Prune dangling images'}
                    </Button>
                ) : null}
            </CardContent>
        </Card>
    )
}

function RetentionValues({ config }: { config: RetentionConfig | null }) {
    return retentionRows(config).map((row) => (
        <TableCell key={row.id} className="text-sm">
            {row.value}
        </TableCell>
    ))
}

/** Per-row state, derived from what the retention sweep actually reads. */
function RetentionState({ config }: { config: RetentionConfig | null }) {
    const unenforced = retentionRows(config)
        .filter((row) => !row.enforced)
        .map((row) => row.label)

    if (unenforced.length === 0) {
        return <Badge>Enforced</Badge>
    }
    return (
        <Badge variant="outline">
            {NOT_ENFORCED_LABEL}: {unenforced.join(', ')}
        </Badge>
    )
}

function ProjectCleanupForm({
    projectId,
    current,
}: {
    projectId: string
    current: number
}) {
    const update = useUpdateProjectDeploymentConfig()
    const [days, setDays] = useState(String(current))

    const save = async () => {
        const parsed = Number(days)
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
            toast.error('Enter a whole number of days between 1 and 365')
            return
        }
        try {
            await update.mutateAsync({
                params: { id: projectId },
                body: { autoCleanupDays: parsed },
            })
            toast.success('Cleanup threshold saved', {
                description: `${NOT_ENFORCED_LABEL}: no cleanup job reads it.`,
            })
        } catch (err) {
            toast.error('Failed to save', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : 'Unknown error',
            })
        }
    }

    return (
        <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
                <Label htmlFor="cleanup-days">Delete deployments after</Label>
                <div className="flex items-center gap-2">
                    <Input
                        id="cleanup-days"
                        type="number"
                        min={1}
                        max={365}
                        value={days}
                        onChange={(e) => {
                            setDays(e.target.value)
                        }}
                        className="w-24"
                    />
                    <span className="text-muted-foreground text-sm">days</span>
                </div>
            </div>
            <Button
                onClick={() => void save()}
                disabled={update.isPending || days === String(current)}
            >
                {update.isPending ? 'Saving…' : 'Save'}
            </Button>
        </div>
    )
}

function CleanupPolicyCard() {
    const projects = useProjectList({ query: { limit: 100, offset: 0 } })
    const [selectedId, setSelectedId] = useState('')
    const projectList = projects.data?.data ?? []
    const projectId = selectedId || (projectList[0]?.id ?? '')
    const config = useProjectDeploymentConfig(projectId)
    const project = projectList.find((item) => item.id === projectId)

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                    <Wrench className="text-primary size-5" /> Cleanup policy
                    <Badge variant="outline">{NOT_ENFORCED_LABEL}</Badge>
                </CardTitle>
                <CardDescription>
                    The project&apos;s auto-cleanup threshold. It is persisted
                    with the project's deployment defaults; no cleanup job reads
                    it yet, so deployments are not deleted when it is exceeded.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {projects.isLoading ? (
                    <Skeleton className="h-10 w-full max-w-md" />
                ) : projects.error ? (
                    <QueryError
                        what="the project list"
                        onRetry={() => {
                            void projects.refetch()
                        }}
                    />
                ) : projectList.length === 0 ? (
                    <EmptyState
                        compact
                        icon={Wrench}
                        title="No projects to configure"
                        description="A cleanup threshold belongs to a project, so create one first."
                    />
                ) : (
                    <>
                        <div className="grid max-w-md gap-1.5">
                            <Label htmlFor="cleanup-project">Project</Label>
                            <select
                                id="cleanup-project"
                                className="border-input h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                                value={projectId}
                                onChange={(e) => {
                                    setSelectedId(e.target.value)
                                }}
                            >
                                {projectList.map((item) => (
                                    <option key={item.id} value={item.id}>
                                        {item.name}
                                    </option>
                                ))}
                            </select>
                        </div>

                        {config.isLoading ? (
                            <Skeleton className="h-10 w-full max-w-md" />
                        ) : config.error ? (
                            <QueryError
                                what={`${project?.name ?? 'this project'}'s cleanup policy`}
                                onRetry={() => {
                                    void config.refetch()
                                }}
                            />
                        ) : config.data ? (
                            <ProjectCleanupForm
                                key={projectId}
                                projectId={projectId}
                                current={config.data.autoCleanupDays}
                            />
                        ) : null}
                    </>
                )}

                <p className="text-muted-foreground text-xs">
                    Service-level retention (max deployments, keep artifacts,
                    auto cleanup, schedule) is stored per service; the table
                    below lists the services that set it.
                </p>
            </CardContent>
        </Card>
    )
}

function RetentionCard() {
    const query = useServiceList({ query: { limit: 100, offset: 0 } })
    const services = (query.data?.data ?? []).filter(
        (service) => service.deploymentRetention
    )

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                    <Wrench className="text-primary size-5" /> Deployment
                    retention
                    <Badge variant="secondary">Partly enforced</Badge>
                </CardTitle>
                <CardDescription>
                    Retention stored per service and resolved through the
                    inheritance chain. The retention sweep applies max
                    deployments, artifact keeping and auto cleanup. The cleanup
                    schedule is stored but not read — the sweep runs on a fixed
                    interval.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {query.isLoading ? (
                    <div className="space-y-2">
                        {[1, 2, 3].map((i) => (
                            <Skeleton key={i} className="h-10 w-full" />
                        ))}
                    </div>
                ) : query.error ? (
                    <QueryError
                        what="deployment retention"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                ) : services.length === 0 ? (
                    <EmptyState
                        compact
                        icon={Wrench}
                        title="No service has a retention policy"
                        description="Set max deployments, artifact keeping or auto cleanup in a service's Configuration → General. The retention sweep applies them; the schedule is the only field it does not read."
                    />
                ) : (
                    <div className="overflow-x-auto">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Service</TableHead>
                                    <TableHead>Max successful</TableHead>
                                    <TableHead>Keep artifacts</TableHead>
                                    <TableHead>Auto cleanup</TableHead>
                                    <TableHead>Schedule</TableHead>
                                    <TableHead>State</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {services.map((service) => (
                                    <TableRow key={service.id}>
                                        <TableCell className="font-medium">
                                            <AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral.Link
                                                projectId={service.projectId}
                                                serviceId={service.id}
                                                className="underline"
                                            >
                                                {service.name}
                                            </AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral.Link>
                                        </TableCell>
                                        <RetentionValues
                                            config={service.deploymentRetention}
                                        />
                                        <TableCell>
                                            <RetentionState
                                                config={
                                                    service.deploymentRetention
                                                }
                                            />
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}

                <div className="text-muted-foreground space-y-1 text-xs">
                    <p>
                        Project auto-cleanup (days) is stored with the project's
                        deployment defaults; edit it above or in Project →
                        Configuration → Deployment defaults. It is not enforced
                        either.
                    </p>
                    <p>
                        Log retention has no API field, so there is nothing to
                        configure on this page.
                    </p>
                </div>
            </CardContent>
        </Card>
    )
}

/**
 * Settings → Maintenance. What the engine reports as on-disk and the retention
 * values the API stores — with the controls that do not exist left out.
 */
function SettingsMaintenancePage() {
    // Same capability the settings area declares, so the nav cannot offer a page that refuses this account.
    const canManage = useCan('settings:manage')

    if (!canManage) {
        return (
            <Alert>
                <ShieldAlert className="size-4" />
                <AlertTitle>Administrators only</AlertTitle>
                <AlertDescription>
                    Docker disk usage is reported per node and needs a platform
                    administrator to read it.
                </AlertDescription>
            </Alert>
        )
    }

    return (
        <div className="space-y-8">
            <PageHeader
                eyebrow="Settings"
                title="Maintenance"
                description="Docker disk usage on this node and the deployment retention the platform stores. Anything the API cannot enforce is labelled instead of presented as working."
            />

            <DiskUsageCard />

            <CleanupPolicyCard />

            <RetentionCard />
        </div>
    )
}

export { SettingsMaintenancePage as SettingsMaintenanceView }
