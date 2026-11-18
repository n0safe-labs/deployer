'use client'

import { Save, Hash, Boxes, CalendarClock, HeartPulse } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { SERVICE_TYPES } from '@deployer/contracts-common'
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
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { AutocompleteField } from '@/app/dashboard/projects/_components/steps/autocomplete-field'
import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { ProjectViewerNote } from '@/components/auth/RequireProjectPermission'
import { PageSkeleton } from '@/components/dashboard'
import { useService, useUpdateService } from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral } from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'
import {
    NOT_ENFORCED_LABEL,
    runtimeFieldRow,
} from './_utils/runtime-enforcement'

import type { RuntimeFieldId } from './_utils/runtime-enforcement'

type ServiceData = NonNullable<ReturnType<typeof useService>['data']>

/** A stored-but-inert field: the badge never appears on an enforced one. */
function EnforcementBadge({ field }: { field: RuntimeFieldId }) {
    const row = runtimeFieldRow(field)
    if (row.enforced) return null
    return (
        <Badge
            variant="outline"
            className="shrink-0 text-[10px] font-normal"
            title={row.reason}
        >
            {NOT_ENFORCED_LABEL}
        </Badge>
    )
}

function numberOrNull(value: string): number | null {
    const trimmed = value.trim()
    if (!trimmed) return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
}

export function DashboardServiceConfigurationGeneralView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral
    )
    const query = useService(serviceId)

    if (query.isLoading)
        return (
            <PageSkeleton
                blocks={3}
                withStrip={false}
                header={false}
                label="Loading service configuration"
            />
        )
    if (query.error)
        return (
            <InlineError
                title="Could not load the service"
                error={query.error}
                onRetry={() => {
                    void query.refetch()
                }}
            />
        )
    if (!query.data)
        return (
            <InlineError
                title="Service not found"
                error={new Error('This service does not exist or was deleted.')}
            />
        )
    // Keyed so the form seeds once per service; a later refetch never overwrites what is being typed.
    return (
        <GeneralForm
            key={query.data.id}
            projectId={projectId}
            serviceId={serviceId}
            service={query.data}
        />
    )
}

function GeneralForm({
    projectId,
    serviceId,
    service,
}: {
    projectId: string
    serviceId: string
    service: ServiceData
}) {
    const updateService = useUpdateService()
    const canUpdate = useProjectCan(projectId, 'service:update')

    const [name, setName] = useState(service.name)
    const [description, setDescription] = useState(service.description ?? '')
    const [type, setType] = useState<string>(service.type)
    const [port, setPort] = useState(
        service.port === null ? '' : String(service.port)
    )
    const [memory, setMemory] = useState(service.resourceLimits?.memory ?? '')
    const [cpu, setCpu] = useState(service.resourceLimits?.cpu ?? '')
    const [storage, setStorage] = useState(
        service.resourceLimits?.storage ?? ''
    )
    // Health check values are the service's own; a sub-service inherits the
    // parent's resolved values when these are empty (shown on the overview).
    const [healthCheckPath, setHealthCheckPath] = useState(
        service.healthCheckPath ?? ''
    )
    const [healthCheckInterval, setHealthCheckInterval] = useState(
        String(service.healthCheckInterval ?? '')
    )
    const [healthCheckTimeout, setHealthCheckTimeout] = useState(
        String(service.healthCheckTimeout ?? '')
    )
    const [healthCheckRetries, setHealthCheckRetries] = useState(
        String(service.healthCheckRetries ?? '')
    )
    // `deploymentRetention` is nullable and its flags optional, so "unset" is a
    // real state. Defaulting to `true` would write an affirmative value the user
    // never chose, so unset shows as off.
    const [keepArtifacts, setKeepArtifacts] = useState(
        service.deploymentRetention?.keepArtifacts ?? false
    )
    const [autoCleanup, setAutoCleanup] = useState(
        service.deploymentRetention?.autoCleanup ?? false
    )
    // Empty means "not set": the contract field is optional, so a cleared field
    // must be omitted rather than rewritten to a value the operator never chose.
    const [maxDeployments, setMaxDeployments] = useState(
        String(service.deploymentRetention?.maxSuccessfulDeployments ?? '')
    )

    const handleSave = async () => {
        try {
            await updateService.mutateAsync({
                id: serviceId,
                name: name.trim() || undefined,
                // An emptied optional field must clear the stored value; sending
                // `undefined` would leave the old description/port in place.
                description: description.trim() || null,
                type: (type.trim() || undefined) as never,
                port: port.trim() ? Number(port) : null,
                resourceLimits: {
                    memory: memory.trim() || undefined,
                    cpu: cpu.trim() || undefined,
                    storage: storage.trim() || undefined,
                },
                healthCheckPath: healthCheckPath.trim() || null,
                healthCheckInterval: numberOrNull(healthCheckInterval),
                healthCheckTimeout: numberOrNull(healthCheckTimeout),
                healthCheckRetries: numberOrNull(healthCheckRetries),
                deploymentRetention: {
                    maxSuccessfulDeployments: maxDeployments.trim()
                        ? Number(maxDeployments)
                        : undefined,
                    keepArtifacts,
                    autoCleanup,
                },
            })
            toast.success('Service configuration saved')
        } catch (err) {
            toast.error('Failed to save', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    return (
        <div className="space-y-6">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="general"
            />

            {canUpdate ? null : <ProjectViewerNote />}

            {/* One save for every card on this page: the action and its effect are
                the same, so repeating it per card only asked which one to press.
                A disabled fieldset is the native way to make every input read-only. */}
            <fieldset disabled={!canUpdate} className="min-w-0 space-y-6">
                {/* ── Identity ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader className="flex flex-row items-center justify-between">
                        <div>
                            <CardTitle className="flex items-center gap-2 text-sm">
                                <Hash className="text-muted-foreground size-4" />{' '}
                                Identity
                            </CardTitle>
                            <CardDescription className="text-xs">
                                Name, description and service type.
                            </CardDescription>
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-1.5">
                            <Label>Name</Label>
                            <Input
                                value={name}
                                onChange={(e) => {
                                    setName(e.target.value)
                                }}
                                placeholder="my-service"
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label>Description</Label>
                            <Textarea
                                value={description}
                                onChange={(e) => {
                                    setDescription(e.target.value)
                                }}
                                placeholder="What does this service do?"
                                className="min-h-20 resize-y"
                            />
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-1.5">
                                <Label>Type</Label>
                                <AutocompleteField
                                    value={type}
                                    onChange={setType}
                                    options={SERVICE_TYPES}
                                    placeholder="application"
                                />
                                <p className="text-muted-foreground text-xs">
                                    How this service is deployed (application /
                                    compose / sub-services / …).
                                </p>
                            </div>
                            <div className="space-y-1.5">
                                <Label>Container port</Label>
                                <Input
                                    type="number"
                                    value={port}
                                    onChange={(e) => {
                                        setPort(e.target.value)
                                    }}
                                    placeholder="3000"
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* ── Resources ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <Boxes className="text-muted-foreground size-4" />{' '}
                            Resources
                        </CardTitle>
                        <CardDescription className="text-xs">
                            CPU, memory and storage limits. Stored on the
                            service; no runner applies them to the container
                            yet.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                            <div className="space-y-1.5">
                                <Label className="flex items-center justify-between gap-2">
                                    Memory
                                    <EnforcementBadge field="memory" />
                                </Label>
                                <AutocompleteField
                                    value={memory}
                                    onChange={setMemory}
                                    options={[
                                        '128m',
                                        '256m',
                                        '512m',
                                        '1g',
                                        '2g',
                                        '4g',
                                        '8g',
                                    ]}
                                    placeholder="No limit"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label className="flex items-center justify-between gap-2">
                                    CPU
                                    <EnforcementBadge field="cpu" />
                                </Label>
                                <AutocompleteField
                                    value={cpu}
                                    onChange={setCpu}
                                    options={[
                                        '0.25',
                                        '0.5',
                                        '1',
                                        '2',
                                        '4',
                                        '8',
                                    ]}
                                    placeholder="No limit"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label className="flex items-center justify-between gap-2">
                                    Storage
                                    <EnforcementBadge field="storage" />
                                </Label>
                                <AutocompleteField
                                    value={storage}
                                    onChange={setStorage}
                                    options={['1g', '5g', '10g', '20g', '50g']}
                                    placeholder="No limit"
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* ── Health check ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <HeartPulse className="text-muted-foreground size-4" />{' '}
                            Health check
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Path and probe timings stored on the service. The
                            deployment page reports the probe URL the run
                            recorded, not these values.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-1.5">
                                <Label className="flex items-center justify-between gap-2">
                                    Path
                                    <EnforcementBadge field="healthCheckPath" />
                                </Label>
                                <Input
                                    value={healthCheckPath}
                                    onChange={(e) => {
                                        setHealthCheckPath(e.target.value)
                                    }}
                                    placeholder="/health"
                                />
                                <p className="text-muted-foreground text-xs">
                                    Relative to the container port.
                                </p>
                            </div>
                            <div className="space-y-1.5">
                                <Label className="flex items-center justify-between gap-2">
                                    Interval (seconds)
                                    <EnforcementBadge field="healthCheckInterval" />
                                </Label>
                                <Input
                                    type="number"
                                    min={1}
                                    value={healthCheckInterval}
                                    onChange={(e) => {
                                        setHealthCheckInterval(e.target.value)
                                    }}
                                    placeholder="30"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label className="flex items-center justify-between gap-2">
                                    Timeout (seconds)
                                    <EnforcementBadge field="healthCheckTimeout" />
                                </Label>
                                <Input
                                    type="number"
                                    min={1}
                                    value={healthCheckTimeout}
                                    onChange={(e) => {
                                        setHealthCheckTimeout(e.target.value)
                                    }}
                                    placeholder="10"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label className="flex items-center justify-between gap-2">
                                    Retries
                                    <EnforcementBadge field="healthCheckRetries" />
                                </Label>
                                <Input
                                    type="number"
                                    min={0}
                                    value={healthCheckRetries}
                                    onChange={(e) => {
                                        setHealthCheckRetries(e.target.value)
                                    }}
                                    placeholder="3"
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* ── Retention ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <CalendarClock className="text-muted-foreground size-4" />{' '}
                            Deployment retention
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Deployments to keep and auto-cleanup.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                            <div className="space-y-1.5">
                                <Label>Max successful deployments</Label>
                                <AutocompleteField
                                    value={maxDeployments}
                                    onChange={setMaxDeployments}
                                    options={['1', '3', '5', '10', '20', '50']}
                                    placeholder="Not set"
                                />
                            </div>
                            <div className="flex items-center justify-between rounded-lg border p-3">
                                <div>
                                    <p className="text-sm font-medium">
                                        Keep artifacts
                                    </p>
                                    <p className="text-muted-foreground text-xs">
                                        Keep Docker images + build artifacts.
                                    </p>
                                </div>
                                <Switch
                                    checked={keepArtifacts}
                                    onCheckedChange={setKeepArtifacts}
                                />
                            </div>
                            <div className="flex items-center justify-between rounded-lg border p-3">
                                <div>
                                    <p className="text-sm font-medium">
                                        Auto cleanup
                                    </p>
                                    <p className="text-muted-foreground text-xs">
                                        Automatically clean old deployments.
                                    </p>
                                </div>
                                <Switch
                                    checked={autoCleanup}
                                    onCheckedChange={setAutoCleanup}
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>
            </fieldset>

            <div className="bg-background/80 supports-[backdrop-filter]:bg-background/60 sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 backdrop-blur">
                <p className="text-muted-foreground text-xs">
                    {canUpdate
                        ? 'Changes apply on the next deploy.'
                        : 'Saving requires the service:update permission.'}
                </p>
                <Button
                    size="sm"
                    onClick={() => {
                        void handleSave()
                    }}
                    disabled={updateService.isPending || !canUpdate}
                    title={
                        canUpdate
                            ? undefined
                            : 'Requires the service:update permission'
                    }
                >
                    <Save className="mr-1.5 size-3.5" />{' '}
                    {updateService.isPending ? 'Saving…' : 'Save'}
                </Button>
            </div>
        </div>
    )
}
