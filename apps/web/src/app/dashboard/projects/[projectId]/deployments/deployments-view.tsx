'use client'

import { useForm } from '@tanstack/react-form'
import {
    Siren,
    RefreshCw,
    Rocket,
    RotateCcw,
    XCircle,
    Play,
    Trash2,
    ScrollText,
    Pause,
} from 'lucide-react'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod/v4'

import { DEPLOYMENT_ENVIRONMENT_VALUES } from '@deployer/contracts-common'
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
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import {
    StatusBadge,
    EmptyState,
    FilteredEmptyState,
    Freshness,
    StreamReconnectBanner,
} from '@/components/dashboard'
import { PageSkeleton } from '@/components/dashboard/Skeletons'
import {
    useTriggerDeployment,
    useCancelDeployment,
    useRollbackDeployment,
    useRetryDeployment,
    useDeleteDeployment,
    useProjectDeploymentStream,
} from '@/domains/deployment/hooks'
import { useProjectEnvironments } from '@/domains/project/hooks'
import { filterProjectTopLevelServices } from '@/domains/service/hierarchy'
import { useServiceList } from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId,
    AuthDashboardProjectsProjectIdServicesServiceIdLogs,
} from '@/routes'

import {
    ROLLBACK_NO_TARGET,
    ROLLBACK_UNDO_HINT,
    cancelDialogCopy,
    restartToastCopy,
    rollbackToastCopy,
} from '../../_utils/deploy-action-copy'
import { previousSuccessfulDeployment } from '../../_utils/deployment-states'
import {
    PAUSED_ENVIRONMENT,
    canDeployToEnvironment,
    isEnvironmentPaused,
} from '../../_utils/environment-deployability'
import { deploymentDetailsHref } from '../../../deployments/_components/deployments-table'
import { useProjectDetail } from '../_hooks/use-project-detail'
import { useDeploymentFilters } from '../_hooks/use-project-filters'
import { InlineError } from '../../_components/workload/WorkloadStates'
import { formatDate, shortId } from '../_utils/helpers'
import {
    filterDeployments,
    sortDeployments,
} from '../../_utils/deployment-list'
import { rollbackCandidatesFor } from './_utils/rollback-candidates'

/** The manual-trigger form: a service and one of the project's environments (DEPLOY-007). */
const triggerSchema = z.object({
    serviceId: z.string().min(1, 'Select a service'),
    // Any project environment — custom names included. The API resolves the
    // name (or slug/id) against the project and refuses an unknown one.
    environment: z.string().trim().min(1, 'Select an environment'),
})

export function ProjectDeploymentsView() {
    const {
        projectId,
        deployments,
        deploymentsUpdatedAt,
        deploymentsLoading,
        deploymentsError,
        isLoading,
        error,
        refetchDeployments,
    } = useProjectDetail()
    const { filters, setFilters } = useDeploymentFilters()
    const deploymentStream = useProjectDeploymentStream(projectId)
    const canDeploy = useProjectCan(projectId, 'deployment:create')
    const canCancel = useProjectCan(projectId, 'deployment:cancel')
    const canRollback = useProjectCan(projectId, 'deployment:rollback')

    const triggerDeployment = useTriggerDeployment()
    const cancelDeployment = useCancelDeployment()
    const rollbackDeployment = useRollbackDeployment()
    const retryDeployment = useRetryDeployment()
    const deleteDeployment = useDeleteDeployment()
    const { data: servicesData } = useServiceList({
        query: {
            filter: {
                projectId: { operator: 'eq' as const, value: projectId },
            },
            limit: 100,
            offset: 0,
        },
    })
    const { data: environmentsData } = useProjectEnvironments(projectId)

    // Real environment primitives of this project (free-form names + kinds).
    const projectEnvironments = useMemo(() => {
        if (!environmentsData) return []
        const list = Array.isArray(environmentsData)
            ? environmentsData
            : ((environmentsData as { environments?: unknown[] })
                  .environments ?? [])
        return list as {
            id: string
            name: string
            kind?: string
            isActive?: boolean
        }[]
    }, [environmentsData])

    /** Environment rows by NAME — the trigger stores and filters by the name. */
    const environmentsByName = useMemo(
        () => new Map(projectEnvironments.map((env) => [env.name, env])),
        [projectEnvironments]
    )

    /**
     * The trigger accepts any of the project's environments by name (DEPLOY-007),
     * so offer exactly those — custom names included. The legacy built-ins are
     * only a fallback while the environment list is not loaded.
     */
    const targetEnvironments = useMemo(
        () =>
            projectEnvironments.length > 0
                ? projectEnvironments
                : DEPLOYMENT_ENVIRONMENT_VALUES.map((name) => ({
                      id: name,
                      name,
                      // No row loaded yet: "no pause information", which never
                      // blocks. The field is required on the fallback shape so
                      // every union member stays assignable to
                      // `EnvironmentDeployability` (weak-type detection).
                      isActive: undefined,
                  })),
        [projectEnvironments]
    )

    // ── Service filter state (not URL-synced — derived per project) ──
    const [serviceFilter, setServiceFilter] = useState('all')

    // TOP-LEVEL services of this project only — sub-services are deployed from
    // their own page (inside the parent service), not from the project-level
    // trigger selector.
    const localServices = useMemo(() => {
        if (!servicesData?.data) return []
        return filterProjectTopLevelServices(servicesData.data, projectId)
    }, [servicesData, projectId])

    // ── Filter state ────────────────────────────────────────────────
    // Every service of the project, sub-services included: a run of a
    // sub-service must be named, not shown as a UUID. The trigger/filter
    // selectors still use `localServices` (top-level only).
    const serviceNames = useMemo(
        () => new Map((servicesData?.data ?? []).map((s) => [s.id, s.name])),
        [servicesData]
    )
    const filteredDeployments = useMemo(() => {
        const nameOf = (id: string) => serviceNames.get(id) ?? ''
        return sortDeployments(
            filterDeployments(
                deployments,
                {
                    search: filters.q,
                    status: filters.status,
                    environment: filters.environment,
                    serviceId: serviceFilter,
                },
                nameOf
            ),
            'newest',
            nameOf
        )
    }, [deployments, filters, serviceFilter, serviceNames])

    // Distinct environments present in this project's deployments
    const availableEnvironments = useMemo(() => {
        const set = new Set<string>()
        for (const d of deployments) {
            const env = d.environment
            set.add(env)
        }
        return Array.from(set).sort()
    }, [deployments])

    // ── Trigger dialog ──────────────────────────────────────────────
    const [triggerOpen, setTriggerOpen] = useState(false)

    const triggerForm = useForm({
        defaultValues: { serviceId: '', environment: 'production' },
        onSubmit: async ({ value }) => {
            const parsed = triggerSchema.safeParse(value)
            if (!parsed.success) {
                toast.error(parsed.error.issues[0]?.message ?? 'Invalid input')
                return
            }
            const svc = localServices.find(
                (s) => s.id === parsed.data.serviceId
            )
            if (!svc) {
                toast.error('Selected service not found')
                return
            }
            const env = environmentsByName.get(parsed.data.environment)
            if (!canDeployToEnvironment(env)) {
                toast.error(PAUSED_ENVIRONMENT.reason)
                return
            }
            try {
                await triggerDeployment.mutateAsync({
                    serviceId: parsed.data.serviceId,
                    environment: parsed.data.environment,
                })
                toast.success('Deployment triggered')
                setTriggerOpen(false)
                triggerForm.reset()
            } catch (err) {
                toast.error('Failed to trigger deployment', {
                    description: isDefinedORPCError(err)
                        ? getErrorMessage(err)
                        : UNKNOWN_ORPC_ERROR_MESSAGE,
                })
            }
        },
    })

    // ── Cancel confirm ──────────────────────────────────────────────
    const [cancelOpen, setCancelOpen] = useState(false)
    const [cancelId, setCancelId] = useState<string | null>(null)

    const cancelRow = useMemo(
        () => deployments.find((d) => d.id === cancelId) ?? null,
        [deployments, cancelId]
    )
    const cancelPreviousSuccessful = useMemo(
        () =>
            cancelRow
                ? previousSuccessfulDeployment(cancelRow, deployments)
                : null,
        [cancelRow, deployments]
    )

    const handleCancel = async () => {
        if (!cancelId) return
        const copy = cancelDialogCopy({
            id: cancelId,
            status: cancelRow?.status ?? 'pending',
            previousSuccessfulId: cancelPreviousSuccessful?.id ?? null,
        })
        try {
            await cancelDeployment.mutateAsync({ params: { id: cancelId } })
            toast.success('Deployment cancelled', {
                description: copy.description,
            })
            setCancelOpen(false)
            setCancelId(null)
        } catch (err) {
            toast.error('Failed to cancel', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    // ── Rollback confirm ────────────────────────────────────────────
    const [rollbackOpen, setRollbackOpen] = useState(false)
    const [rollbackId, setRollbackId] = useState<string | null>(null)
    const [rollbackTargetId, setRollbackTargetId] = useState<string | null>(
        null
    )

    /**
     * Every earlier SUCCESSFUL run of the same service, newest first. The API needs an explicit target
     * (`targetDeploymentId`); the newest candidate is the default, and the operator can pick an older one.
     */
    const rollbackCandidates = useMemo(
        () => rollbackCandidatesFor(deployments, rollbackId),
        [deployments, rollbackId]
    )
    const rollbackTarget =
        rollbackCandidates.find(
            (candidate) => candidate.id === rollbackTargetId
        ) ??
        rollbackCandidates[0] ??
        null

    const handleRollback = async () => {
        if (!rollbackId) return
        if (rollbackTarget === null) {
            toast.error(ROLLBACK_NO_TARGET)
            return
        }
        try {
            await rollbackDeployment.mutateAsync({
                params: { id: rollbackId },
                body: { targetDeploymentId: rollbackTarget.id },
            })
            const copy = rollbackToastCopy({ restoredId: rollbackTarget.id })
            toast.success(copy.title, { description: copy.description })
            setRollbackOpen(false)
            setRollbackId(null)
            setRollbackTargetId(null)
        } catch (err) {
            toast.error('Failed to rollback', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    // ── Retry ───────────────────────────────────────────────────────
    const handleRetry = async (id: string) => {
        try {
            const result = await retryDeployment.mutateAsync({ params: { id } })
            const copy = restartToastCopy({ id: result.retryDeploymentId })
            toast.success(copy.title, { description: copy.description })
        } catch (err) {
            toast.error('Failed to retry', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    // ── Delete confirm ──────────────────────────────────────────────
    const [deleteOpen, setDeleteOpen] = useState(false)
    const [deleteId, setDeleteId] = useState<string | null>(null)

    const handleDelete = async () => {
        if (!deleteId) return
        try {
            await deleteDeployment.mutateAsync({ params: { id: deleteId } })
            toast.success('Deployment deleted')
            setDeleteOpen(false)
            setDeleteId(null)
        } catch (err) {
            toast.error('Failed to delete', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    // ── Render ──────────────────────────────────────────────────────
    if (isLoading)
        return (
            <PageSkeleton
                label="Loading deployments"
                blocks={1}
                header={false}
            />
        )
    if (error)
        return (
            <Alert variant="destructive">
                <Siren className="size-4" />
                <AlertTitle>Failed to load deployments</AlertTitle>
                <AlertDescription>
                    {isDefinedORPCError(error)
                        ? getErrorMessage(error)
                        : 'An unexpected error occurred.'}
                    <button
                        type="button"
                        onClick={() => void refetchDeployments()}
                        className="border-destructive/30 text-destructive ml-2 inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium underline-offset-2 hover:underline"
                    >
                        <RefreshCw className="size-3" /> Retry
                    </button>
                </AlertDescription>
            </Alert>
        )

    return (
        <>
            <StreamReconnectBanner
                status={deploymentStream.status}
                lastEventAt={deploymentStream.lastEventAt}
                lastError={deploymentStream.error?.message ?? null}
            />
            <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                    <div>
                        <CardTitle>Deployments</CardTitle>
                        <CardDescription className="flex flex-wrap items-center gap-2">
                            {filteredDeployments.length} deployment
                            {filteredDeployments.length !== 1 ? 's' : ''}
                            <Freshness dataUpdatedAt={deploymentsUpdatedAt} />
                        </CardDescription>
                    </div>
                    <Dialog open={triggerOpen} onOpenChange={setTriggerOpen}>
                        {canDeploy ? (
                            <DialogTrigger asChild>
                                <Button size="sm">
                                    <Rocket className="mr-2 size-4" />
                                    New Deployment
                                </Button>
                            </DialogTrigger>
                        ) : null}
                        <DialogContent className="sm:max-w-md">
                            <DialogHeader>
                                <DialogTitle>Trigger Deployment</DialogTitle>
                                <DialogDescription>
                                    Select service and environment to deploy.
                                </DialogDescription>
                            </DialogHeader>
                            <div className="grid gap-4 py-4">
                                <triggerForm.Field name="serviceId">
                                    {(field) => (
                                        <div className="grid gap-2">
                                            <Label>Service</Label>
                                            <Select
                                                value={field.state.value}
                                                onValueChange={(v) => {
                                                    field.handleChange(v)
                                                }}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Select service" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {localServices.map((s) => (
                                                        <SelectItem
                                                            key={s.id}
                                                            value={s.id}
                                                        >
                                                            {s.name}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    )}
                                </triggerForm.Field>
                                <triggerForm.Field name="environment">
                                    {(field) => (
                                        <div className="grid gap-2">
                                            <Label>Environment</Label>
                                            <Select
                                                value={field.state.value}
                                                onValueChange={(v) => {
                                                    field.handleChange(v)
                                                }}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {targetEnvironments.map(
                                                        (env) => (
                                                            <SelectItem
                                                                key={env.id}
                                                                value={env.name}
                                                                className="capitalize"
                                                            >
                                                                <span className="inline-flex items-center gap-2">
                                                                    {env.name}
                                                                    {isEnvironmentPaused(
                                                                        env
                                                                    ) ? (
                                                                        <Badge
                                                                            variant="secondary"
                                                                            className="text-[10px]"
                                                                        >
                                                                            {
                                                                                PAUSED_ENVIRONMENT.badge
                                                                            }
                                                                        </Badge>
                                                                    ) : null}
                                                                </span>
                                                            </SelectItem>
                                                        )
                                                    )}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    )}
                                </triggerForm.Field>
                                <triggerForm.Subscribe
                                    selector={(s) => s.values.environment}
                                >
                                    {(environmentName) => {
                                        const env =
                                            environmentsByName.get(
                                                environmentName
                                            )
                                        if (!isEnvironmentPaused(env))
                                            return null
                                        return (
                                            <Alert>
                                                <Pause className="size-4" />
                                                <AlertTitle>
                                                    This environment is paused
                                                </AlertTitle>
                                                <AlertDescription className="space-y-1">
                                                    <p>
                                                        {
                                                            PAUSED_ENVIRONMENT.reason
                                                        }
                                                    </p>
                                                    {env?.id ? (
                                                        <AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId.Link
                                                            projectId={
                                                                projectId
                                                            }
                                                            environmentId={
                                                                env.id
                                                            }
                                                            className="text-primary text-xs underline underline-offset-2"
                                                        >
                                                            {
                                                                PAUSED_ENVIRONMENT.settingsLabel
                                                            }
                                                        </AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId.Link>
                                                    ) : null}
                                                </AlertDescription>
                                            </Alert>
                                        )
                                    }}
                                </triggerForm.Subscribe>
                            </div>
                            <DialogFooter>
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        setTriggerOpen(false)
                                    }}
                                >
                                    Cancel
                                </Button>
                                <triggerForm.Subscribe
                                    selector={(s) =>
                                        [
                                            s.isSubmitting,
                                            s.values.environment,
                                        ] as const
                                    }
                                >
                                    {([isSubmitting, environmentName]) => {
                                        const paused = !canDeployToEnvironment(
                                            environmentsByName.get(
                                                environmentName
                                            )
                                        )
                                        return (
                                            <Button
                                                onClick={() => {
                                                    void triggerForm.handleSubmit()
                                                }}
                                                disabled={
                                                    isSubmitting ||
                                                    paused ||
                                                    triggerDeployment.isPending
                                                }
                                                title={
                                                    paused
                                                        ? PAUSED_ENVIRONMENT.reason
                                                        : undefined
                                                }
                                            >
                                                {triggerDeployment.isPending
                                                    ? 'Triggering...'
                                                    : 'Deploy'}
                                            </Button>
                                        )
                                    }}
                                </triggerForm.Subscribe>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>
                </CardHeader>
                <CardContent>
                    {/* Filter bar — search / status / environment / service */}
                    <div className="mb-4 flex flex-wrap items-center gap-3">
                        <div className="grid gap-1.5">
                            <Label
                                htmlFor="project-deployments-search"
                                className="text-muted-foreground text-[11px]"
                            >
                                Search
                            </Label>
                            <Input
                                id="project-deployments-search"
                                value={filters.q}
                                onChange={(event) => {
                                    setFilters({ q: event.target.value })
                                }}
                                placeholder="Service, initiator or run id"
                                className="h-8 w-56"
                            />
                        </div>
                        <div className="grid gap-1.5">
                            <Label className="text-muted-foreground text-[11px]">
                                Status
                            </Label>
                            <Select
                                value={filters.status}
                                onValueChange={(v) => {
                                    setFilters({ status: v as never })
                                }}
                            >
                                <SelectTrigger className="h-8 w-36">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">
                                        All statuses
                                    </SelectItem>
                                    <SelectItem value="in-progress">
                                        In progress
                                    </SelectItem>
                                    <SelectItem value="success">
                                        Success
                                    </SelectItem>
                                    <SelectItem value="failed">
                                        Failed
                                    </SelectItem>
                                    <SelectItem value="cancelled">
                                        Cancelled
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="grid gap-1.5">
                            <Label className="text-muted-foreground text-[11px]">
                                Environment
                            </Label>
                            <Select
                                value={filters.environment}
                                onValueChange={(v) => {
                                    setFilters({ environment: v })
                                }}
                            >
                                <SelectTrigger className="h-8 w-36">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">
                                        All environments
                                    </SelectItem>
                                    {availableEnvironments.map((env) => (
                                        <SelectItem
                                            key={env}
                                            value={env}
                                            className="capitalize"
                                        >
                                            {env}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="grid gap-1.5">
                            <Label className="text-muted-foreground text-[11px]">
                                Service
                            </Label>
                            <Select
                                value={serviceFilter}
                                onValueChange={setServiceFilter}
                            >
                                <SelectTrigger className="h-8 w-44">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">
                                        All services
                                    </SelectItem>
                                    {localServices.map((s) => (
                                        <SelectItem key={s.id} value={s.id}>
                                            {s.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        {(filters.q.trim() !== '' ||
                            filters.status !== 'all' ||
                            filters.environment !== 'all' ||
                            serviceFilter !== 'all') && (
                            <Button
                                size="sm"
                                variant="ghost"
                                className="mt-4 h-8"
                                onClick={() => {
                                    setFilters({
                                        q: '',
                                        status: 'all',
                                        environment: 'all',
                                    })
                                    setServiceFilter('all')
                                }}
                            >
                                Clear filters
                            </Button>
                        )}
                    </div>

                    {deploymentsLoading ? (
                        <p
                            role="status"
                            className="text-muted-foreground text-sm"
                        >
                            Loading deployments…
                        </p>
                    ) : deploymentsError ? (
                        <InlineError
                            title="Could not load deployments"
                            error={deploymentsError}
                            onRetry={() => void refetchDeployments()}
                        />
                    ) : filteredDeployments.length === 0 ? (
                        /*
              Two different facts, previously told the same way. Filtering to a
              service with no deploys showed "No deployments yet — trigger a
              deployment to get started", which is false: deployments exist,
              you just filtered them out.
            */
                        filters.q.trim() !== '' ||
                        filters.status !== 'all' ||
                        filters.environment !== 'all' ||
                        serviceFilter !== 'all' ? (
                            <FilteredEmptyState
                                label="No deployment matches these filters."
                                onClear={() => {
                                    setFilters({
                                        q: '',
                                        status: 'all',
                                        environment: 'all',
                                    })
                                    setServiceFilter('all')
                                }}
                            />
                        ) : (
                            <EmptyState
                                icon={Rocket}
                                title="No deployments yet"
                                description="Trigger a deployment to get started."
                                action={
                                    canDeploy
                                        ? {
                                              label: 'Trigger deployment',
                                              onClick: () => {
                                                  setTriggerOpen(true)
                                              },
                                          }
                                        : undefined
                                }
                            />
                        )
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>ID</TableHead>
                                    <TableHead>Status</TableHead>
                                    <TableHead>Environment</TableHead>
                                    <TableHead>Service</TableHead>
                                    <TableHead>Date</TableHead>
                                    <TableHead className="w-40">
                                        Actions
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {filteredDeployments.map((dep) => {
                                    const status = dep.status.toLowerCase()
                                    // Read the id once and reuse it: the row already needed it for
                                    // the ID cell, and the action labels below need it too.
                                    const displayId = shortId(dep.id)
                                    return (
                                        <TableRow key={dep.id}>
                                            <TableCell className="font-mono text-xs">
                                                <Link
                                                    href={deploymentDetailsHref(
                                                        {
                                                            projectId,
                                                            serviceId:
                                                                dep.serviceId,
                                                            deploymentId:
                                                                dep.id,
                                                        }
                                                    )}
                                                    className="hover:underline"
                                                >
                                                    {displayId}
                                                </Link>
                                            </TableCell>
                                            <TableCell>
                                                <StatusBadge
                                                    status={status}
                                                    className="text-[11px]"
                                                />
                                            </TableCell>
                                            <TableCell>
                                                <span className="inline-flex items-center gap-1.5 capitalize">
                                                    {dep.environment}
                                                    {dep.environment ===
                                                    'preview' ? (
                                                        <Badge
                                                            variant="outline"
                                                            className="text-[10px]"
                                                        >
                                                            preview run
                                                        </Badge>
                                                    ) : null}
                                                    {isEnvironmentPaused(
                                                        environmentsByName.get(
                                                            dep.environment
                                                        )
                                                    ) ? (
                                                        <Badge
                                                            variant="secondary"
                                                            className="text-[10px]"
                                                            title={
                                                                PAUSED_ENVIRONMENT.reason
                                                            }
                                                        >
                                                            {
                                                                PAUSED_ENVIRONMENT.badge
                                                            }
                                                        </Badge>
                                                    ) : null}
                                                </span>
                                            </TableCell>
                                            <TableCell>
                                                {serviceNames.get(
                                                    dep.serviceId
                                                ) ?? (
                                                    <span
                                                        className="text-muted-foreground"
                                                        title={dep.serviceId}
                                                    >
                                                        Service unavailable
                                                    </span>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-muted-foreground text-xs">
                                                {formatDate(dep.createdAt)}
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex gap-1">
                                                    {/* Link to the service logs for this deployment */}
                                                    {dep.serviceId ? (
                                                        <AuthDashboardProjectsProjectIdServicesServiceIdLogs.Link
                                                            projectId={
                                                                projectId
                                                            }
                                                            serviceId={
                                                                dep.serviceId
                                                            }
                                                        >
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                className="size-7"
                                                                title="View service logs"
                                                                aria-label="View service logs"
                                                            >
                                                                <ScrollText className="size-3.5" />
                                                            </Button>
                                                        </AuthDashboardProjectsProjectIdServicesServiceIdLogs.Link>
                                                    ) : null}
                                                    {(status === 'pending' ||
                                                        status === 'queued' ||
                                                        status === 'building' ||
                                                        status ===
                                                            'deploying') && (
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="size-7"
                                                            disabled={
                                                                !canCancel
                                                            }
                                                            onClick={() => {
                                                                setCancelId(
                                                                    dep.id
                                                                )
                                                                setCancelOpen(
                                                                    true
                                                                )
                                                            }}
                                                            title={
                                                                canCancel
                                                                    ? 'Cancel'
                                                                    : 'Requires the deployment:cancel permission'
                                                            }
                                                            aria-label={`Cancel deployment ${displayId}`}
                                                        >
                                                            <XCircle className="size-3.5" />
                                                        </Button>
                                                    )}
                                                    {(status === 'success' ||
                                                        status ===
                                                            'failed') && (
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="size-7"
                                                            disabled={
                                                                !canRollback
                                                            }
                                                            onClick={() => {
                                                                setRollbackId(
                                                                    dep.id
                                                                )
                                                                setRollbackTargetId(
                                                                    null
                                                                )
                                                                setRollbackOpen(
                                                                    true
                                                                )
                                                            }}
                                                            title={
                                                                canRollback
                                                                    ? 'Rollback'
                                                                    : 'Requires the deployment:rollback permission'
                                                            }
                                                            aria-label={`Roll back deployment ${displayId}`}
                                                        >
                                                            <RotateCcw className="size-3.5" />
                                                        </Button>
                                                    )}
                                                    {status === 'failed' && (
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="size-7"
                                                            disabled={
                                                                !canDeploy
                                                            }
                                                            onClick={() => {
                                                                void handleRetry(
                                                                    dep.id
                                                                )
                                                            }}
                                                            title={
                                                                canDeploy
                                                                    ? 'Retry'
                                                                    : 'Requires the deployment:create permission'
                                                            }
                                                            aria-label={`Retry deployment ${displayId}`}
                                                        >
                                                            <Play className="size-3.5" />
                                                        </Button>
                                                    )}
                                                    {status !== 'pending' &&
                                                        status !== 'queued' &&
                                                        status !== 'building' &&
                                                        status !==
                                                            'deploying' && (
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                className="size-7"
                                                                disabled={
                                                                    !canDeploy
                                                                }
                                                                onClick={() => {
                                                                    setDeleteId(
                                                                        dep.id
                                                                    )
                                                                    setDeleteOpen(
                                                                        true
                                                                    )
                                                                }}
                                                                title={
                                                                    canDeploy
                                                                        ? 'Delete'
                                                                        : 'Requires the deployment:create permission'
                                                                }
                                                                aria-label={`Delete deployment ${displayId}`}
                                                            >
                                                                <Trash2 className="size-3.5" />
                                                            </Button>
                                                        )}
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>

            {/* Cancel Dialog */}
            <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Cancel Deployment</DialogTitle>
                        <DialogDescription>
                            {cancelRow
                                ? cancelDialogCopy({
                                      id: cancelRow.id,
                                      status: cancelRow.status,
                                      previousSuccessfulId:
                                          cancelPreviousSuccessful?.id ?? null,
                                  }).description
                                : 'Cancel this deployment. Nothing is deployed from it, and the previous successful deployment stays live.'}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setCancelOpen(false)
                            }}
                        >
                            Close
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={() => {
                                void handleCancel()
                            }}
                            disabled={cancelDeployment.isPending}
                        >
                            {cancelDeployment.isPending
                                ? 'Cancelling...'
                                : 'Cancel Deployment'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Rollback Dialog */}
            <Dialog open={rollbackOpen} onOpenChange={setRollbackOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Rollback Deployment</DialogTitle>
                        <DialogDescription>
                            {rollbackTarget === null ? (
                                ROLLBACK_NO_TARGET
                            ) : (
                                <>
                                    Revert deployment{' '}
                                    <strong className="font-mono">
                                        {shortId(rollbackId ?? '')}
                                    </strong>{' '}
                                    to{' '}
                                    <strong className="font-mono">
                                        {shortId(rollbackTarget.id)}
                                    </strong>
                                    .
                                </>
                            )}
                        </DialogDescription>
                    </DialogHeader>
                    {rollbackCandidates.length > 1 ? (
                        <div className="space-y-1.5">
                            <Label htmlFor="rollback-target">
                                Restore from
                            </Label>
                            <Select
                                value={rollbackTarget?.id ?? ''}
                                onValueChange={(value) => {
                                    setRollbackTargetId(value)
                                }}
                            >
                                <SelectTrigger id="rollback-target">
                                    <SelectValue placeholder="Choose a deployment" />
                                </SelectTrigger>
                                <SelectContent>
                                    {rollbackCandidates.map((candidate) => (
                                        <SelectItem
                                            key={candidate.id}
                                            value={candidate.id}
                                        >
                                            {shortId(candidate.id)} ·{' '}
                                            {formatDate(candidate.createdAt)}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    ) : null}
                    {rollbackTarget === null ? null : (
                        <p className="text-muted-foreground text-sm">
                            {[
                                rollbackTarget.environment,
                                rollbackTarget.sourceConfig?.commitSha
                                    ? `commit ${rollbackTarget.sourceConfig.commitSha.slice(0, 7)}`
                                    : rollbackTarget.sourceConfig?.branch,
                                rollbackTarget.triggeredBy
                                    ? `by ${rollbackTarget.triggeredBy}`
                                    : null,
                                formatDate(rollbackTarget.createdAt),
                            ]
                                .filter(Boolean)
                                .join(' · ')}
                        </p>
                    )}
                    <p className="text-muted-foreground text-sm">
                        {ROLLBACK_UNDO_HINT}
                    </p>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setRollbackOpen(false)
                            }}
                        >
                            Close
                        </Button>
                        <Button
                            onClick={() => {
                                void handleRollback()
                            }}
                            disabled={
                                rollbackDeployment.isPending ||
                                rollbackTarget === null
                            }
                        >
                            {rollbackDeployment.isPending
                                ? 'Rolling back...'
                                : 'Rollback'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Delete Dialog */}
            <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Delete Deployment</DialogTitle>
                        <DialogDescription>
                            This permanently removes the deployment record{' '}
                            <strong className="font-mono">
                                {shortId(deleteId ?? '')}
                            </strong>
                            .
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setDeleteOpen(false)
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={() => {
                                void handleDelete()
                            }}
                            disabled={deleteDeployment.isPending}
                        >
                            {deleteDeployment.isPending
                                ? 'Deleting...'
                                : 'Delete'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}
