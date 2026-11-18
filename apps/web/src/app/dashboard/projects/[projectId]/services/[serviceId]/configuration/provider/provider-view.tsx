'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { isRecord } from '@n0safe-labs/type-guards'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import type { ConfigField } from '@/app/dashboard/projects/_components/provider-config/config-fields'
import {
    GitHubRepoPicker,
    type GitHubRepo,
} from '@/app/dashboard/projects/_components/provider-config/GitHubRepoPicker'
import { PageError } from '@/components/dashboard/PageStates'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { Form, FormField, FormSaveBar, useDirtyGuard } from '@/components/forms'
import { useReportServiceConfigDirty } from '@/domains/deployment/config-dirty'
import { useGitHubRepos } from '@/domains/github-apps/hooks'
import {
    useAllProviders,
    useProviderSchema,
} from '@/domains/provider-schema/hooks'
import { useService, useUpdateService } from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import { cn } from '@/lib/utils'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider } from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'
import { ConfigurationReadOnlyNote } from '../_components/configuration-read-only-note'
import { EffectLabel, EffectTag } from '../general/_utils/effect'

import {
    asJsonText,
    asText,
    entityKeyFor,
    mergeEdits,
    seedValues,
    validateValues,
} from './_utils/build-config'

type UpdateInput = Parameters<
    ReturnType<typeof useUpdateService>['mutateAsync']
>[0]
type ServiceData = NonNullable<ReturnType<typeof useService>['data']>
type Provider = NonNullable<
    ReturnType<typeof useAllProviders>['data']
>['providers'][number]

/** Read a stored value as text without ever printing "[object Object]". */
function readout(value: unknown): string {
    if (value === null || value === undefined) return '—'
    if (typeof value === 'string') return value || '—'
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    return JSON.stringify(value)
}

function humanizeKey(key: string): string {
    return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
}

export function DashboardServiceConfigurationProviderView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider
    )
    const canUpdate = useProjectCan(projectId, 'service:update')
    const serviceQuery = useService(serviceId)
    const providersQuery = useAllProviders()

    if (serviceQuery.isLoading || providersQuery.isLoading)
        return (
            <ContentReserve shape="form" label="Loading build configuration" />
        )

    const loadError = serviceQuery.error ?? providersQuery.error
    if (loadError)
        return (
            <PageError
                register="blocked"
                title="Could not load the build configuration"
                message="The service or its provider catalogue did not answer. The stored configuration was left untouched."
                details={getErrorMessage(loadError)}
                onRetry={() => {
                    void serviceQuery.refetch()
                    void providersQuery.refetch()
                }}
            />
        )

    if (!serviceQuery.data)
        return (
            <PageError
                register="blocked"
                title="Service not found"
                message="This service does not exist or was deleted."
            />
        )

    // Keyed so the editor seeds once per service; a refetch never overwrites edits.
    return (
        <ProviderBuildForm
            key={serviceQuery.data.id}
            projectId={projectId}
            serviceId={serviceId}
            service={serviceQuery.data}
            providers={providersQuery.data?.providers ?? []}
            canUpdate={canUpdate}
        />
    )
}

function ProviderBuildForm({
    projectId,
    serviceId,
    service,
    providers,
    canUpdate,
}: {
    projectId: string
    serviceId: string
    service: ServiceData
    providers: Provider[]
    canUpdate: boolean
}) {
    // Only a provider the catalogue publishes a schema for is editable. The rest
    // keep their stored config untouched instead of rendering an empty form.
    const catalogued = providers.some((p) => p.id === service.providerId)
    const schemaQuery = useProviderSchema(catalogued ? service.providerId : '')
    const { data: reposData, isLoading: reposLoading } = useGitHubRepos()

    const providerLabel =
        providers.find((p) => p.id === service.providerId)?.name ??
        service.providerId

    return (
        <div className="space-y-8">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="provider"
            />

            {canUpdate ? null : <ConfigurationReadOnlyNote />}

            {schemaQuery.error ? (
                <PageError
                    register="blocked"
                    title="Could not load the provider schema"
                    message="Without it there is no field to edit. The stored configuration was left untouched."
                    details={getErrorMessage(schemaQuery.error)}
                    onRetry={() => {
                        void schemaQuery.refetch()
                    }}
                />
            ) : null}

            {schemaQuery.isLoading && catalogued ? (
                <ContentReserve
                    shape="form"
                    label="Loading the provider schema"
                />
            ) : (
                <BuildEditor
                    key={service.updatedAt}
                    serviceId={serviceId}
                    providerLabel={providerLabel}
                    providerId={service.providerId}
                    runnerId={service.builderId}
                    runnerConfig={service.builderConfig}
                    fields={schemaQuery.data?.fields ?? []}
                    schemaVersion={schemaQuery.data?.version}
                    hasSchema={catalogued && Boolean(schemaQuery.data)}
                    repos={reposData?.repos ?? []}
                    reposLoading={reposLoading}
                    stored={service.providerConfig}
                    canUpdate={canUpdate}
                />
            )}
        </div>
    )
}

function BuildEditor({
    serviceId,
    providerLabel,
    providerId,
    runnerId,
    runnerConfig,
    fields,
    schemaVersion,
    hasSchema,
    repos,
    reposLoading,
    stored,
    canUpdate,
}: {
    serviceId: string
    providerLabel: string
    providerId: string
    runnerId: string
    runnerConfig: ServiceData['builderConfig']
    fields: readonly ConfigField[]
    schemaVersion?: string
    hasSchema: boolean
    repos: readonly GitHubRepo[]
    reposLoading: boolean
    /** The fetched config this save is merged over — never rebuilt from keys. */
    stored: ServiceData['providerConfig']
    canUpdate: boolean
}) {
    const updateService = useUpdateService()
    const [baseline] = useState(() => seedValues(fields, isRecord(stored) ? stored : null))
    const [values, setValues] = useState(baseline)
    const [submitError, setSubmitError] = useState<string | null>(null)
    const { dirtyCount } = useDirtyGuard(baseline, values)
    useReportServiceConfigDirty(serviceId, dirtyCount)

    const errors = useMemo(
        () => validateValues(fields, baseline, values),
        [fields, baseline, values]
    )
    const invalidFields = fields
        .filter((field) => errors[field.key])
        .map((field) => ({
            id: `build-${field.key}`,
            label: field.label,
            message: errors[field.key] ?? '',
        }))

    const storedRecord = isRecord(stored) ? stored : {}
    const keptKeys = Object.keys(storedRecord).filter(
        (key) => !fields.some((field) => entityKeyFor(field.key) === key)
    )

    function setField(key: string, value: unknown) {
        setValues((prev) => ({ ...prev, [key]: value }))
    }

    const handleSave = async () => {
        if (!canUpdate || invalidFields.length > 0 || dirtyCount === 0) return
        setSubmitError(null)
        const providerConfig = mergeEdits(
            storedRecord,
            fields,
            baseline,
            values
        )
        try {
            await updateService.mutateAsync({
                id: serviceId,
                // The config shape is chosen at runtime by the provider schema the API
                // served; the server re-validates it against `providerId` and merges it
                // over the stored object.
                providerConfig:
                    providerConfig as UpdateInput['providerConfig'],
            })
            toast.success('Build configuration saved')
        } catch (err) {
            setSubmitError(
                isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE
            )
        }
    }

    const hasRepositoryField = fields.some((f) => f.key === 'repositoryUrl')
    const fieldIds = new Set(fields.map((f) => f.key))

    return (
        <Form
            onSubmit={() => {
                void handleSave()
            }}
            pending={updateService.isPending}
            className="space-y-8"
        >
            <section aria-labelledby="build-source" className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <h2
                        id="build-source"
                        className="text-base font-semibold tracking-tight"
                    >
                        Source
                    </h2>
                    <p className="text-muted-foreground text-xs tabular-nums">
                        {schemaVersion
                            ? `Schema ${schemaVersion}`
                            : 'No editable schema'}
                        {keptKeys.length > 0
                            ? ` · ${String(keptKeys.length)} stored key${keptKeys.length === 1 ? '' : 's'} kept`
                            : ''}
                    </p>
                </div>

                <dl className="divide-border/60 divide-y rounded-xl border border-border/60">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                        <dt className="text-muted-foreground text-sm">
                            Provider
                        </dt>
                        <dd className="flex items-center gap-3">
                            <span className="font-mono text-sm">
                                {providerLabel}
                            </span>
                            <EffectTag effect="next-deploy" />
                        </dd>
                    </div>
                </dl>

                {!hasSchema ? (
                    <p className="text-muted-foreground text-sm">
                        {providerId} has no configuration schema in this build,
                        so there is no field to edit. Saving here cannot drop
                        the stored configuration.
                    </p>
                ) : null}

                {hasSchema && fields.length > 0 ? (
                    <div className="divide-border/60 divide-y rounded-xl border border-border/60">
                        {hasRepositoryField && providerId === 'github' ? (
                            <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                                <div className="min-w-0 flex-1">
                                    <GitHubRepoPicker
                                        repos={[...repos]}
                                        isLoading={reposLoading}
                                        selectedUrl={asText(
                                            values.repositoryUrl
                                        )}
                                        onSelect={(url, branch) => {
                                            setField('repositoryUrl', url)
                                            if (fieldIds.has('branch'))
                                                setField('branch', branch)
                                        }}
                                    />
                                    {errors.repositoryUrl ? (
                                        <p className="text-destructive mt-1 text-xs">
                                            {errors.repositoryUrl}
                                        </p>
                                    ) : null}
                                </div>
                                <EffectTag effect="next-deploy" />
                            </div>
                        ) : null}

                        {fields
                            .filter(
                                (field) =>
                                    !(
                                        providerId === 'github' &&
                                        field.key === 'repositoryUrl'
                                    )
                            )
                            .map((field) => (
                                <div key={field.key} className="px-4 py-3">
                                    <ConfigFieldRow
                                        field={field}
                                        value={values[field.key]}
                                        error={errors[field.key]}
                                        disabled={!canUpdate}
                                        onChange={(value) => {
                                            setField(field.key, value)
                                        }}
                                    />
                                </div>
                            ))}
                    </div>
                ) : null}
            </section>

            <section aria-labelledby="build-builder" className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <h2
                        id="build-builder"
                        className="text-base font-semibold tracking-tight"
                    >
                        Builder
                    </h2>
                    <p className="text-muted-foreground text-xs">
                        The runner contract is read-only in this build
                    </p>
                </div>

                <dl className="divide-border/60 divide-y rounded-xl border border-border/60">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                        <dt className="text-muted-foreground text-sm">
                            Runner
                        </dt>
                        <dd className="flex items-center gap-3">
                            <span className="font-mono text-sm">{runnerId}</span>
                            <EffectTag effect="next-deploy" />
                        </dd>
                    </div>
                    {isRecord(runnerConfig) && Object.keys(runnerConfig).length
                        ? Object.entries(runnerConfig).map(([key, value]) => (
                              <div
                                  key={key}
                                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3"
                              >
                                  <dt className="text-muted-foreground font-mono text-xs">
                                      {humanizeKey(key)}
                                  </dt>
                                  <dd className="font-mono text-sm break-all tabular-nums">
                                      {readout(value)}
                                  </dd>
                              </div>
                          ))
                        : null}
                </dl>

                <p className="text-muted-foreground text-sm">
                    Strategy, command, ports, mounts and shutdown are stored on
                    the service but the API publishes no editable schema for
                    them. Saving Source leaves this contract unchanged.
                </p>
            </section>

            {submitError ? (
                <PageError
                    register="blocked"
                    title="Could not save the build configuration"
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
                        setSubmitError(null)
                    }}
                    pending={updateService.isPending}
                    invalidFields={invalidFields}
                    disabledReason={
                        invalidFields.length > 0
                            ? 'Fix the highlighted fields before saving.'
                            : undefined
                    }
                    saveLabel="Save build · next deploy"
                />
            ) : null}
        </Form>
    )
}

function ConfigFieldRow({
    field,
    value,
    error,
    disabled,
    onChange,
}: {
    field: ConfigField
    value: unknown
    error?: string
    disabled: boolean
    onChange: (value: unknown) => void
}) {
    const id = `build-${field.key}`
    const label = <EffectLabel effect="next-deploy">{field.label}</EffectLabel>

    if (field.type === 'boolean')
        return (
            <FormField
                id={id}
                label={label}
                hint={field.description}
                disabled={disabled}
            >
                <input
                    type="checkbox"
                    className="border-input accent-primary size-4 rounded border"
                    checked={Boolean(value)}
                    onChange={(event) => {
                        onChange(event.target.checked)
                    }}
                />
            </FormField>
        )

    if (field.type === 'select')
        return (
            <FormField
                id={id}
                label={label}
                hint={field.description}
                error={error}
                required={field.required}
                disabled={disabled}
            >
                <select
                    className={cn(
                        'border-input bg-background h-9 w-full rounded-md border px-3 text-sm',
                        'disabled:cursor-not-allowed disabled:opacity-50'
                    )}
                    value={asText(value)}
                    onChange={(event) => {
                        onChange(event.target.value)
                    }}
                >
                    <option value="">
                        {field.required ? 'Select…' : 'Not set'}
                    </option>
                    {(field.options ?? []).map((option) => (
                        <option
                            key={String(option.value)}
                            value={String(option.value)}
                        >
                            {option.label}
                        </option>
                    ))}
                </select>
            </FormField>
        )

    if (field.type === 'json' || field.type === 'array')
        return (
            <FormField
                id={id}
                label={label}
                hint={field.description}
                error={error}
                required={field.required}
                disabled={disabled}
            >
                <Textarea
                    className="min-h-24 font-mono text-sm"
                    spellCheck={false}
                    value={asJsonText(value)}
                    onChange={(event) => {
                        onChange(event.target.value)
                    }}
                />
            </FormField>
        )

    if (field.type === 'textarea')
        return (
            <FormField
                id={id}
                label={label}
                hint={field.description}
                error={error}
                required={field.required}
                disabled={disabled}
            >
                <Textarea
                    value={asText(value)}
                    onChange={(event) => {
                        onChange(event.target.value)
                    }}
                    placeholder={field.placeholder}
                />
            </FormField>
        )

    return (
        <FormField
            id={id}
            label={label}
            hint={field.description}
            error={error}
            required={field.required}
            disabled={disabled}
        >
            <Input
                type={
                    field.type === 'url'
                        ? 'url'
                        : field.type === 'password'
                          ? 'password'
                          : field.type === 'number'
                            ? 'number'
                            : 'text'
                }
                value={asText(value)}
                onChange={(event) => {
                    onChange(event.target.value)
                }}
                placeholder={field.placeholder}
            />
        </FormField>
    )
}
