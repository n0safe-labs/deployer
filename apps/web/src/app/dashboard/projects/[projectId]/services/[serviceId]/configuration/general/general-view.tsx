'use client'

import { Hash, Boxes, CalendarClock, HeartPulse } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { SERVICE_TYPES } from '@deployer/contracts-common'

import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { FormField, FormSaveBar, useDirtyGuard } from '@/components/forms'
import { useReportServiceConfigDirty } from '@/domains/deployment/config-dirty'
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
import { ConfigurationReadOnlyNote } from '../_components/configuration-read-only-note'

import {
    isRetentionFlag,
    retentionPayload,
    seedRetention,
} from './_utils/retention'
import {
    NOT_ENFORCED_LABEL,
    runtimeFieldRow,
} from './_utils/runtime-enforcement'

import type { RetentionFlag } from './_utils/retention'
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

/** The page's whole edit buffer: one object, so dirty counting is one diff. */
interface GeneralValues {
    name: string
    description: string
    type: string
    port: string
    memory: string
    cpu: string
    storage: string
    healthCheckPath: string
    healthCheckInterval: string
    healthCheckTimeout: string
    healthCheckRetries: string
    keepArtifacts: RetentionFlag
    autoCleanup: RetentionFlag
    maxDeployments: string
}

function seed(service: ServiceData): GeneralValues {
    const retention = seedRetention(service.deploymentRetention)
    return {
        name: service.name,
        description: service.description ?? '',
        type: service.type,
        port: service.port === null ? '' : String(service.port),
        memory: service.resourceLimits?.memory ?? '',
        cpu: service.resourceLimits?.cpu ?? '',
        storage: service.resourceLimits?.storage ?? '',
        // Health check values are the service's own; a sub-service inherits the
        // parent's resolved values when these are empty (shown on the overview).
        healthCheckPath: service.healthCheckPath ?? '',
        healthCheckInterval: String(service.healthCheckInterval ?? ''),
        healthCheckTimeout: String(service.healthCheckTimeout ?? ''),
        healthCheckRetries: String(service.healthCheckRetries ?? ''),
        // `deploymentRetention` is nullable and its flags optional, so "unset" is
        // a real state; seeding it as `false` would write an opt-out nobody chose.
        maxDeployments: retention.maxSuccessfulDeployments,
        keepArtifacts: retention.keepArtifacts,
        autoCleanup: retention.autoCleanup,
    }
}

/** Empty means "not set"; otherwise a whole number of at least `min`. */
function wholeNumber(
    value: string,
    min: number,
    label: string
): string | undefined {
    if (!value.trim()) return undefined
    const parsed = Number(value)
    if (!Number.isInteger(parsed) || parsed < min)
        return `${label} must be a whole number of at least ${String(min)}.`
    return undefined
}

function validate(values: GeneralValues) {
    const errors: Partial<Record<keyof GeneralValues, string>> = {}
    if (!values.name.trim()) errors.name = 'Name is required.'
    if (values.port.trim()) {
        const port = Number(values.port)
        if (!Number.isInteger(port) || port < 1 || port > 65535)
            errors.port = 'Port must be a whole number between 1 and 65535.'
    }
    if (
        values.healthCheckPath.trim() &&
        !values.healthCheckPath.trim().startsWith('/')
    )
        errors.healthCheckPath = 'Path must start with "/".'
    const interval = wholeNumber(values.healthCheckInterval, 1, 'Interval')
    if (interval) errors.healthCheckInterval = interval
    const timeout = wholeNumber(values.healthCheckTimeout, 1, 'Timeout')
    if (timeout) errors.healthCheckTimeout = timeout
    const retries = wholeNumber(values.healthCheckRetries, 0, 'Retries')
    if (retries) errors.healthCheckRetries = retries
    const maxDeployments = wholeNumber(values.maxDeployments, 1, 'Retention')
    if (maxDeployments) errors.maxDeployments = maxDeployments
    return errors
}

const MEMORY_OPTIONS = ['128m', '256m', '512m', '1g', '2g', '4g', '8g']
const CPU_OPTIONS = ['0.25', '0.5', '1', '2', '4', '8']
const STORAGE_OPTIONS = ['1g', '5g', '10g', '20g', '50g']
const MAX_DEPLOYMENTS_OPTIONS = ['1', '3', '5', '10', '20', '50']

/** Native preset lists: an `Input` keeps its id and label, a combobox does not. */
function Presets({ id, options }: { id: string; options: readonly string[] }) {
    return (
        <datalist id={id}>
            {options.map((option) => (
                <option key={option} value={option} />
            ))}
        </datalist>
    )
}

export function DashboardServiceConfigurationGeneralView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral
    )
    const query = useService(serviceId)

    if (query.isLoading)
        return (
            <ContentReserve
                shape="form"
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
    // Keyed so the form seeds once per service; a refetch never overwrites what is being typed.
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

    // The committed snapshot: recomputed on refetch, so a successful save (or a
    // concurrent edit elsewhere) becomes the new baseline without a remount.
    const baseline = useMemo(() => seed(service), [service])
    const [values, setValues] = useState(baseline)
    const [attempted, setAttempted] = useState(false)
    const [submitError, setSubmitError] = useState<string | null>(null)
    const { dirtyCount } = useDirtyGuard(baseline, values)
    // The deploy confirm reads this: a dirty buffer ships the SAVED config.
    useReportServiceConfigDirty(serviceId, dirtyCount)

    const errors = validate(values)
    const errorCount = Object.keys(errors).length
    const errorFor = (key: keyof GeneralValues) =>
        attempted ? errors[key] : undefined

    function setField<K extends keyof GeneralValues>(
        key: K,
        value: GeneralValues[K]
    ) {
        setValues((prev) => ({ ...prev, [key]: value }))
    }

    const handleSave = async () => {
        setAttempted(true)
        setSubmitError(null)
        if (errorCount > 0) return
        const retention = retentionPayload(service.deploymentRetention, {
            maxSuccessfulDeployments: values.maxDeployments,
            keepArtifacts: values.keepArtifacts,
            autoCleanup: values.autoCleanup,
        })
        try {
            await updateService.mutateAsync({
                id: serviceId,
                name: values.name.trim() || undefined,
                description: values.description.trim() || undefined,
                type: (values.type.trim() || undefined) as never,
                port: values.port.trim() ? Number(values.port) : undefined,
                resourceLimits: {
                    memory: values.memory.trim() || undefined,
                    cpu: values.cpu.trim() || undefined,
                    storage: values.storage.trim() || undefined,
                },
                healthCheckPath: values.healthCheckPath.trim() || null,
                healthCheckInterval: numberOrNull(values.healthCheckInterval),
                healthCheckTimeout: numberOrNull(values.healthCheckTimeout),
                healthCheckRetries: numberOrNull(values.healthCheckRetries),
                // Omitted entirely when the retention block is unchanged: a rename
                // must not rewrite (and silently disable) retention.
                ...(retention === undefined
                    ? {}
                    : { deploymentRetention: retention }),
            })
            toast.success('Service configuration saved')
        } catch (err) {
            setSubmitError(
                isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE
            )
        }
    }

    return (
        <div className="space-y-6">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="general"
            />

            {canUpdate ? null : <ConfigurationReadOnlyNote />}

            {/* A disabled fieldset is the native way to make every input read-only. */}
            <fieldset disabled={!canUpdate} className="min-w-0 space-y-6">
                {/* ── Identity ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <Hash className="text-muted-foreground size-4" />{' '}
                            Identity
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Name, description and service type.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <FormField label="Name" error={errorFor('name')}>
                            <Input
                                value={values.name}
                                onChange={(e) => {
                                    setField('name', e.target.value)
                                }}
                                placeholder="my-service"
                            />
                        </FormField>
                        <FormField label="Description">
                            <Textarea
                                value={values.description}
                                onChange={(e) => {
                                    setField('description', e.target.value)
                                }}
                                placeholder="What does this service do?"
                                className="min-h-20 resize-y"
                            />
                        </FormField>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <FormField
                                label="Type"
                                help="How this service is deployed (application / compose / sub-services / …)."
                            >
                                <Input
                                    list="general-service-types"
                                    value={values.type}
                                    onChange={(e) => {
                                        setField('type', e.target.value)
                                    }}
                                    placeholder="application"
                                />
                            </FormField>
                            <FormField
                                label="Container port"
                                error={errorFor('port')}
                            >
                                <Input
                                    type="number"
                                    value={values.port}
                                    onChange={(e) => {
                                        setField('port', e.target.value)
                                    }}
                                    placeholder="3000"
                                />
                            </FormField>
                        </div>
                        <Presets
                            id="general-service-types"
                            options={SERVICE_TYPES}
                        />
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
                            <div className="space-y-2">
                                <FormField label="Memory">
                                    <Input
                                        list="general-memory-presets"
                                        value={values.memory}
                                        onChange={(e) => {
                                            setField('memory', e.target.value)
                                        }}
                                        placeholder="No limit"
                                    />
                                </FormField>
                                <EnforcementBadge field="memory" />
                            </div>
                            <div className="space-y-2">
                                <FormField label="CPU">
                                    <Input
                                        list="general-cpu-presets"
                                        value={values.cpu}
                                        onChange={(e) => {
                                            setField('cpu', e.target.value)
                                        }}
                                        placeholder="No limit"
                                    />
                                </FormField>
                                <EnforcementBadge field="cpu" />
                            </div>
                            <div className="space-y-2">
                                <FormField label="Storage">
                                    <Input
                                        list="general-storage-presets"
                                        value={values.storage}
                                        onChange={(e) => {
                                            setField('storage', e.target.value)
                                        }}
                                        placeholder="No limit"
                                    />
                                </FormField>
                                <EnforcementBadge field="storage" />
                            </div>
                        </div>
                        <Presets
                            id="general-memory-presets"
                            options={MEMORY_OPTIONS}
                        />
                        <Presets
                            id="general-cpu-presets"
                            options={CPU_OPTIONS}
                        />
                        <Presets
                            id="general-storage-presets"
                            options={STORAGE_OPTIONS}
                        />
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
                    <CardContent>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                                <FormField
                                    label="Path"
                                    help="Relative to the container port."
                                    error={errorFor('healthCheckPath')}
                                >
                                    <Input
                                        value={values.healthCheckPath}
                                        onChange={(e) => {
                                            setField(
                                                'healthCheckPath',
                                                e.target.value
                                            )
                                        }}
                                        placeholder="/health"
                                    />
                                </FormField>
                                <EnforcementBadge field="healthCheckPath" />
                            </div>
                            <div className="space-y-2">
                                <FormField
                                    label="Interval (seconds)"
                                    error={errorFor('healthCheckInterval')}
                                >
                                    <Input
                                        type="number"
                                        min={1}
                                        value={values.healthCheckInterval}
                                        onChange={(e) => {
                                            setField(
                                                'healthCheckInterval',
                                                e.target.value
                                            )
                                        }}
                                        placeholder="30"
                                    />
                                </FormField>
                                <EnforcementBadge field="healthCheckInterval" />
                            </div>
                            <div className="space-y-2">
                                <FormField
                                    label="Timeout (seconds)"
                                    error={errorFor('healthCheckTimeout')}
                                >
                                    <Input
                                        type="number"
                                        min={1}
                                        value={values.healthCheckTimeout}
                                        onChange={(e) => {
                                            setField(
                                                'healthCheckTimeout',
                                                e.target.value
                                            )
                                        }}
                                        placeholder="10"
                                    />
                                </FormField>
                                <EnforcementBadge field="healthCheckTimeout" />
                            </div>
                            <div className="space-y-2">
                                <FormField
                                    label="Retries"
                                    error={errorFor('healthCheckRetries')}
                                >
                                    <Input
                                        type="number"
                                        min={0}
                                        value={values.healthCheckRetries}
                                        onChange={(e) => {
                                            setField(
                                                'healthCheckRetries',
                                                e.target.value
                                            )
                                        }}
                                        placeholder="3"
                                    />
                                </FormField>
                                <EnforcementBadge field="healthCheckRetries" />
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
                    <CardContent>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                            <FormField
                                label="Max successful deployments"
                                error={errorFor('maxDeployments')}
                            >
                                <Input
                                    list="general-retention-presets"
                                    value={values.maxDeployments}
                                    onChange={(e) => {
                                        setField(
                                            'maxDeployments',
                                            e.target.value
                                        )
                                    }}
                                    placeholder="Not set"
                                />
                            </FormField>
                            <FormField
                                label="Keep artifacts"
                                help="Default keeps images for rollback. Off deletes them with the run."
                            >
                                <Select
                                    value={values.keepArtifacts}
                                    onValueChange={(value) => {
                                        if (isRetentionFlag(value))
                                            setField('keepArtifacts', value)
                                    }}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="unset">
                                            Default (keep images)
                                        </SelectItem>
                                        <SelectItem value="on">
                                            Keep images
                                        </SelectItem>
                                        <SelectItem value="off">
                                            Delete with the run
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                            </FormField>
                            <FormField
                                label="Auto cleanup"
                                help="Default sweeps and keeps the newest 5 successful runs."
                            >
                                <Select
                                    value={values.autoCleanup}
                                    onValueChange={(value) => {
                                        if (isRetentionFlag(value))
                                            setField('autoCleanup', value)
                                    }}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="unset">
                                            Default (keep 5)
                                        </SelectItem>
                                        <SelectItem value="on">
                                            Clean up old runs
                                        </SelectItem>
                                        <SelectItem value="off">
                                            Never clean up
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                            </FormField>
                        </div>
                        <Presets
                            id="general-retention-presets"
                            options={MAX_DEPLOYMENTS_OPTIONS}
                        />
                    </CardContent>
                </Card>
            </fieldset>

            <p className="text-muted-foreground text-xs">
                Changes apply on the next deploy.
            </p>

            {submitError ? (
                <InlineError
                    title="Could not save"
                    error={new Error(submitError)}
                />
            ) : null}

            {canUpdate ? (
                <FormSaveBar
                    dirtyCount={dirtyCount}
                    onSave={() => {
                        void handleSave()
                    }}
                    onDiscard={() => {
                        setValues(baseline)
                        setAttempted(false)
                        setSubmitError(null)
                    }}
                    pending={updateService.isPending}
                    disabledReason={
                        attempted && errorCount > 0
                            ? 'Fix the highlighted fields before saving.'
                            : undefined
                    }
                    saveLabel="Save general"
                />
            ) : null}
        </div>
    )
}
