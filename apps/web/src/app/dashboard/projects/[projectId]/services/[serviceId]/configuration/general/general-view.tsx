'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { SERVICE_TYPES, serviceTypeSchema } from '@deployer/contracts-common'

import { PageError } from '@/components/dashboard/PageStates'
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

import { EffectLabel } from './_utils/effect'
import {
    isRetentionFlag,
    retentionPayload,
    seedRetention,
} from './_utils/retention'
import { runtimeFieldRow } from './_utils/runtime-enforcement'

import type { ConfigEffect } from './_utils/effect'
import type { RetentionFlag } from './_utils/retention'
import type { RuntimeFieldId } from './_utils/runtime-enforcement'
import type { ReactNode } from 'react'

type ServiceData = NonNullable<ReturnType<typeof useService>['data']>

function numberOrNull(value: string): number | null {
    const trimmed = value.trim()
    if (!trimmed) return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
}

/**
 * The page's whole edit buffer: one object, so dirty counting is one diff.
 * The container port is NOT here — it belongs to Network → Reach (§4.13).
 */
interface RuntimeValues {
    name: string
    description: string
    type: string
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

function seed(service: ServiceData): RuntimeValues {
    const retention = seedRetention(service.deploymentRetention)
    return {
        name: service.name,
        description: service.description ?? '',
        type: service.type,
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

function validate(values: RuntimeValues) {
    const errors: Partial<Record<keyof RuntimeValues, string>> = {}
    if (!values.name.trim()) errors.name = 'Name is required.'
    if (!serviceTypeSchema.safeParse(values.type.trim()).success)
        errors.type = `Choose one of ${SERVICE_TYPES.join(', ')}.`
    if (
        values.healthCheckPath.trim() &&
        !values.healthCheckPath.trim().startsWith('/')
    )
        errors.healthCheckPath = 'Path must start with "/".'
    const interval = wholeNumber(values.healthCheckInterval, 1, 'Interval')
    if (interval) errors.healthCheckInterval = interval
    const timeout = wholeNumber(values.healthCheckTimeout, 1, 'Timeout')
    if (timeout) errors.healthCheckTimeout = timeout
    // A probe can never answer inside a window longer than its interval.
    if (
        !interval &&
        !timeout &&
        values.healthCheckInterval.trim() &&
        values.healthCheckTimeout.trim() &&
        Number(values.healthCheckTimeout) >= Number(values.healthCheckInterval)
    )
        errors.healthCheckTimeout = 'Timeout must be shorter than the interval.'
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

/** A stored field's effect comes from the one enforcement registry. */
function runtimeEffect(field: RuntimeFieldId): ConfigEffect {
    return runtimeFieldRow(field).enforced ? 'now' : 'inert'
}

/** One hairline section: title, one sentence, then rows. */
function Section({
    title,
    description,
    children,
}: {
    title: string
    description: string
    children: ReactNode
}) {
    return (
        <section className="border-border/60 space-y-3 border-t pt-5">
            <div className="space-y-1">
                <h2 className="text-sm font-medium">{title}</h2>
                <p className="text-muted-foreground max-w-prose text-sm">
                    {description}
                </p>
            </div>
            <div className="space-y-4">{children}</div>
        </section>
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
            <PageError
                register="blocked"
                title="Could not load the service"
                message={getErrorMessage(
                    query.error,
                    UNKNOWN_ORPC_ERROR_MESSAGE
                )}
                onRetry={() => {
                    void query.refetch()
                }}
            />
        )
    if (!query.data)
        return (
            <PageError
                register="blocked"
                title="Service not found"
                message="This service does not exist or was deleted."
            />
        )
    // Keyed so the form seeds once per service; a refetch never overwrites what is being typed.
    return (
        <RuntimeForm
            key={query.data.id}
            projectId={projectId}
            serviceId={serviceId}
            service={query.data}
        />
    )
}

function RuntimeForm({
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
    const errorFor = (key: keyof RuntimeValues) =>
        attempted ? errors[key] : undefined

    function setField<K extends keyof RuntimeValues>(
        key: K,
        value: RuntimeValues[K]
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
        const limits = {
            memory: values.memory.trim() || undefined,
            cpu: values.cpu.trim() || undefined,
            storage: values.storage.trim() || undefined,
        }
        const hasLimits = Object.values(limits).some(Boolean)
        const type = serviceTypeSchema.safeParse(values.type.trim())
        if (!type.success) return
        try {
            await updateService.mutateAsync({
                id: serviceId,
                name: values.name.trim(),
                // `null` clears; `undefined` would leave the old text in place.
                description: values.description.trim() || null,
                type: type.data,
                // The whole object replaces the stored one, so all three keys go.
                resourceLimits: hasLimits ? limits : null,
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
            toast.success('Runtime configuration saved')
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
                <Section
                    title="Identity"
                    description="The name is read by every route label; the type is read when the next run is built; the description is display-only."
                >
                    <FormField
                        label={<EffectLabel effect="now">Name</EffectLabel>}
                        error={errorFor('name')}
                        required
                    >
                        <Input
                            value={values.name}
                            onChange={(e) => {
                                setField('name', e.target.value)
                            }}
                            placeholder="my-service"
                        />
                    </FormField>
                    <FormField
                        label={
                            <EffectLabel effect="inert">
                                Description
                            </EffectLabel>
                        }
                        hint="Shown on the service pages. Cleared by emptying the field."
                    >
                        <Textarea
                            value={values.description}
                            onChange={(e) => {
                                setField('description', e.target.value)
                            }}
                            placeholder="What does this service do?"
                            className="min-h-20 resize-y"
                        />
                    </FormField>
                    <FormField
                        label={
                            <EffectLabel effect="next-deploy">Type</EffectLabel>
                        }
                        hint="Read when the next run is built; it chooses the runner."
                        error={errorFor('type')}
                        required
                    >
                        <Select
                            value={values.type}
                            onValueChange={(value) => {
                                setField('type', value)
                            }}
                        >
                            <SelectTrigger>
                                <SelectValue placeholder="Choose a type…" />
                            </SelectTrigger>
                            <SelectContent>
                                {(SERVICE_TYPES.some(
                                    (type) => type === values.type
                                )
                                    ? SERVICE_TYPES
                                    : [values.type, ...SERVICE_TYPES]
                                ).map((type) => (
                                    <SelectItem key={type} value={type}>
                                        {type}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </FormField>
                </Section>

                <Section
                    title="Limits"
                    description="Stored on the service; no runner copies them onto the container yet, so they are shown as inert."
                >
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <FormField
                            label={
                                <EffectLabel effect={runtimeEffect('memory')}>
                                    Memory
                                </EffectLabel>
                            }
                            hint="e.g. 512m, 1g. No limit when empty."
                        >
                            <Input
                                list="runtime-memory-presets"
                                value={values.memory}
                                onChange={(e) => {
                                    setField('memory', e.target.value)
                                }}
                                placeholder="No limit"
                            />
                        </FormField>
                        <FormField
                            label={
                                <EffectLabel effect={runtimeEffect('cpu')}>
                                    CPU
                                </EffectLabel>
                            }
                            hint="Cores, e.g. 0.5, 2. No limit when empty."
                        >
                            <Input
                                list="runtime-cpu-presets"
                                value={values.cpu}
                                onChange={(e) => {
                                    setField('cpu', e.target.value)
                                }}
                                placeholder="No limit"
                            />
                        </FormField>
                        <FormField
                            label={
                                <EffectLabel effect={runtimeEffect('storage')}>
                                    Storage
                                </EffectLabel>
                            }
                            hint="Volume size, e.g. 10g. Storage policies enforce no quota today."
                        >
                            <Input
                                list="runtime-storage-presets"
                                value={values.storage}
                                onChange={(e) => {
                                    setField('storage', e.target.value)
                                }}
                                placeholder="No limit"
                            />
                        </FormField>
                    </div>
                    <Presets
                        id="runtime-memory-presets"
                        options={MEMORY_OPTIONS}
                    />
                    <Presets id="runtime-cpu-presets" options={CPU_OPTIONS} />
                    <Presets
                        id="runtime-storage-presets"
                        options={STORAGE_OPTIONS}
                    />
                </Section>

                <Section
                    title="Health"
                    description="Path and probe timings stored on the service. No probe runs them yet; the run page reports the URL the run recorded."
                >
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <FormField
                            label={
                                <EffectLabel
                                    effect={runtimeEffect('healthCheckPath')}
                                >
                                    Path
                                </EffectLabel>
                            }
                            hint="Relative to the container port."
                            error={errorFor('healthCheckPath')}
                        >
                            <Input
                                value={values.healthCheckPath}
                                onChange={(e) => {
                                    setField('healthCheckPath', e.target.value)
                                }}
                                placeholder="/health"
                            />
                        </FormField>
                        <FormField
                            label={
                                <EffectLabel
                                    effect={runtimeEffect(
                                        'healthCheckInterval'
                                    )}
                                >
                                    Interval (seconds)
                                </EffectLabel>
                            }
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
                        <FormField
                            label={
                                <EffectLabel
                                    effect={runtimeEffect('healthCheckTimeout')}
                                >
                                    Timeout (seconds)
                                </EffectLabel>
                            }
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
                        <FormField
                            label={
                                <EffectLabel
                                    effect={runtimeEffect('healthCheckRetries')}
                                >
                                    Retries
                                </EffectLabel>
                            }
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
                    </div>
                </Section>

                <Section
                    title="Retention"
                    description="A sweep keeps the newest N successful runs and prunes every older terminal run — failed and cancelled included. A run that is still live is never pruned; the sweep re-evaluates on a timer, not on the next deploy."
                >
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <FormField
                            label={
                                <EffectLabel effect="now">
                                    Successful runs to keep
                                </EffectLabel>
                            }
                            hint="Default is 5. Empty means the default."
                            error={errorFor('maxDeployments')}
                        >
                            <Input
                                list="runtime-retention-presets"
                                value={values.maxDeployments}
                                onChange={(e) => {
                                    setField('maxDeployments', e.target.value)
                                }}
                                placeholder="Default (5)"
                            />
                        </FormField>
                        <FormField
                            label={
                                <EffectLabel effect="now">
                                    Keep artifacts
                                </EffectLabel>
                            }
                            hint="When a run is pruned, keep its image for rollback. Default keeps images."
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
                            label={
                                <EffectLabel effect="now">
                                    Auto cleanup
                                </EffectLabel>
                            }
                            hint="Default sweeps and keeps the newest 5. Off prunes nothing at all."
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
                        id="runtime-retention-presets"
                        options={MAX_DEPLOYMENTS_OPTIONS}
                    />
                </Section>
            </fieldset>

            {submitError ? (
                <PageError
                    register="blocked"
                    title="Could not save"
                    message={submitError}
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
                    saveLabel="Save runtime"
                />
            ) : null}
        </div>
    )
}
