'use client'

import { useForm, useSelector } from '@tanstack/react-form'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import {
    buildConfigFromFields,
    entityToUiKey,
    initialFormValues,
    toEntityConfig,
} from '@/app/dashboard/projects/_components/provider-config/config-fields'
import { DynamicField } from '@/app/dashboard/projects/_components/provider-config/DynamicField'
import {
    GitHubRepoPicker,
    type GitHubRepo,
} from '@/app/dashboard/projects/_components/provider-config/GitHubRepoPicker'
import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { FormSaveBar, useDirtyGuard } from '@/components/forms'
import { useReportServiceConfigDirty } from '@/domains/deployment/config-dirty'
import { useGitHubRepos } from '@/domains/github-apps/hooks'
import {
    useAllProviders,
    useAllBuilders,
    useProviderSchema,
    useBuilderSchema,
    useCompatibleBuilders,
} from '@/domains/provider-schema/hooks'
import { useService, useUpdateService } from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider } from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'
import { ConfigurationReadOnlyNote } from '../_components/configuration-read-only-note'

type UpdateInput = Parameters<
    ReturnType<typeof useUpdateService>['mutateAsync']
>[0]
type ServiceData = NonNullable<ReturnType<typeof useService>['data']>
type Provider = NonNullable<
    ReturnType<typeof useAllProviders>['data']
>['providers'][number]
type Builder = NonNullable<
    ReturnType<typeof useAllBuilders>['data']
>['builders'][number]

export function DashboardServiceConfigurationProviderView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider
    )

    const canUpdate = useProjectCan(projectId, 'service:update')
    const serviceQuery = useService(serviceId)
    const providersQuery = useAllProviders()
    const buildersQuery = useAllBuilders()

    const providers = useMemo(
        () => providersQuery.data?.providers ?? [],
        [providersQuery.data]
    )
    const builders = useMemo(
        () => buildersQuery.data?.builders ?? [],
        [buildersQuery.data]
    )

    const isLoading =
        serviceQuery.isLoading ||
        providersQuery.isLoading ||
        buildersQuery.isLoading
    if (isLoading)
        return (
            <ContentReserve
                shape="form"
                label="Loading provider configuration"
            />
        )
    const loadError =
        serviceQuery.error ?? providersQuery.error ?? buildersQuery.error
    if (loadError) {
        return (
            <InlineError
                title="Could not load the provider configuration"
                error={loadError}
                onRetry={() => {
                    void serviceQuery.refetch()
                    void providersQuery.refetch()
                    void buildersQuery.refetch()
                }}
            />
        )
    }
    if (!serviceQuery.data)
        return (
            <InlineError
                title="Service not found"
                error={new Error('This service does not exist or was deleted.')}
            />
        )

    // Keyed so the form seeds once per service; a refetch never overwrites edits.
    return (
        <ProviderForm
            key={serviceQuery.data.id}
            projectId={projectId}
            serviceId={serviceId}
            service={serviceQuery.data}
            providers={providers}
            builders={builders}
            canUpdate={canUpdate}
        />
    )
}

function ProviderForm({
    projectId,
    serviceId,
    service,
    providers,
    builders,
    canUpdate,
}: {
    projectId: string
    serviceId: string
    service: ServiceData
    providers: Provider[]
    builders: Builder[]
    canUpdate: boolean
}) {
    const updateService = useUpdateService()
    const [selectedProviderId, setSelectedProviderId] = useState(
        service.providerId ?? ''
    )
    const [selectedBuilderId, setSelectedBuilderId] = useState(
        service.builderId ?? ''
    )
    const [submitError, setSubmitError] = useState<string | null>(null)

    const providerSchemaQuery = useProviderSchema(selectedProviderId)
    const builderSchemaQuery = useBuilderSchema(selectedBuilderId)
    const providerSchema = providerSchemaQuery.data
    const builderSchema = builderSchemaQuery.data
    const schemaLoading = providerSchemaQuery.isLoading
    const builderSchemaLoading = builderSchemaQuery.isLoading
    // A failed schema read is a blocking state, not an empty schema: building a
    // config from `?? []` would persist `null` over a working stored config.
    const providerSchemaError = selectedProviderId
        ? providerSchemaQuery.error
        : null
    const builderSchemaError = selectedBuilderId
        ? builderSchemaQuery.error
        : null
    const { data: compatibleBuildersData } =
        useCompatibleBuilders(selectedProviderId)
    const { data: gitHubReposData, isLoading: gitHubReposLoading } =
        useGitHubRepos()

    const compatibleBuilderIds = useMemo(
        () =>
            new Set((compatibleBuildersData?.builders ?? []).map((b) => b.id)),
        [compatibleBuildersData]
    )
    const filteredBuilders = useMemo(
        () =>
            selectedProviderId
                ? builders.filter((b) => compatibleBuilderIds.has(b.id))
                : builders,
        [builders, selectedProviderId, compatibleBuilderIds]
    )
    const gitHubRepos = useMemo<GitHubRepo[]>(
        () => gitHubReposData?.repos ?? [],
        [gitHubReposData]
    )

    const saveConfig = async () => {
        setSubmitError(null)
        if (providerSchemaError || builderSchemaError) {
            setSubmitError(
                'The provider or builder schema failed to load. Retry it before saving; the stored configuration was left untouched.'
            )
            return
        }
        const providerConfig = providerSchema
            ? toEntityConfig(
                  buildConfigFromFields(
                      providerSchema.fields,
                      providerForm.state.values
                  )
              )
            : null
        const builderConfig = builderSchema
            ? toEntityConfig(
                  buildConfigFromFields(
                      builderSchema.fields,
                      builderForm.state.values
                  )
              )
            : null
        try {
            await updateService.mutateAsync({
                id: serviceId,
                // The config shape is chosen at runtime by the provider/builder schema the
                // API served, so it cannot be statically typed to the contract's per-provider
                // unions. The server validates it; these four assertions are the one boundary.
                providerId: (selectedProviderId ||
                    undefined) as UpdateInput['providerId'],
                // No schema means no answer: omit the key so the stored config survives.
                // An empty payload omits it too — the server merges a partial config
                // over the stored object, so a config it cannot shape is never wiped.
                providerConfig: (providerSchema
                    ? Object.keys(providerConfig ?? {}).length > 0
                        ? providerConfig
                        : undefined
                    : undefined) as UpdateInput['providerConfig'],
                builderId: (selectedBuilderId ||
                    undefined) as UpdateInput['builderId'],
                builderConfig: (builderSchema
                    ? Object.keys(builderConfig ?? {}).length > 0
                        ? builderConfig
                        : undefined
                    : undefined) as UpdateInput['builderConfig'],
            })
            toast.success('Provider configuration saved')
        } catch (err) {
            setSubmitError(
                isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE
            )
        }
    }

    const providerForm = useForm({ defaultValues: {}, onSubmit: saveConfig })
    const builderForm = useForm({ defaultValues: {}, onSubmit: saveConfig })

    // Seed each form when its schema arrives: schema defaults overlaid with what is already persisted.
    const persistedProviderConfig = service.providerConfig
    const persistedBuilderConfig = service.builderConfig
    useEffect(() => {
        if (providerSchema)
            providerForm.reset(
                initialFormValues(
                    providerSchema.fields,
                    persistedProviderConfig,
                    entityToUiKey
                )
            )
    }, [providerSchema, persistedProviderConfig, providerForm])
    useEffect(() => {
        if (builderSchema)
            builderForm.reset(
                initialFormValues(builderSchema.fields, persistedBuilderConfig)
            )
    }, [builderSchema, persistedBuilderConfig, builderForm])

    // TanStack tracks each sub-form's own dirty flag; a schema-shaped config has
    // no single field count worth showing, so one edited config counts as one.
    const providerDirty = useSelector(providerForm.store, (s) => s.isDirty)
    const builderDirty = useSelector(builderForm.store, (s) => s.isDirty)
    const { dirtyCount } = useDirtyGuard(
        {
            providerId: service.providerId ?? '',
            builderId: service.builderId ?? '',
            config: false,
        },
        {
            providerId: selectedProviderId,
            builderId: selectedBuilderId,
            config: providerDirty || builderDirty,
        }
    )
    // The deploy confirm reads this: a dirty buffer ships the SAVED config.
    useReportServiceConfigDirty(serviceId, dirtyCount)

    const changeProvider = (id: string) => {
        // Changing the provider invalidates the chosen builder (it may not be compatible).
        setSelectedProviderId(id as typeof selectedProviderId)
        setSelectedBuilderId('' as typeof selectedBuilderId)
        builderForm.reset({})
    }

    const discard = () => {
        setSelectedProviderId(service.providerId ?? '')
        setSelectedBuilderId(service.builderId ?? '')
        setSubmitError(null)
        providerForm.reset()
        builderForm.reset()
    }

    const disabledReason =
        providerSchemaError || builderSchemaError
            ? 'The provider or builder schema failed to load. Retry it above; the stored configuration was left untouched.'
            : schemaLoading || builderSchemaLoading
              ? 'Loading the provider or builder schema…'
              : undefined

    return (
        <div className="space-y-6">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="provider"
            />

            {canUpdate ? null : <ConfigurationReadOnlyNote />}

            {/* A disabled fieldset is the native way to make every input read-only. */}
            <fieldset disabled={!canUpdate} className="min-w-0 space-y-6">
                <Card>
                    <CardHeader>
                        <CardTitle>Provider &amp; runner</CardTitle>
                        <CardDescription>
                            Select a source provider and a build runner for{' '}
                            <strong>{service.name}</strong>.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                            <div className="space-y-3">
                                <Label htmlFor="provider-select">
                                    Provider
                                </Label>
                                <Select
                                    value={selectedProviderId}
                                    onValueChange={changeProvider}
                                >
                                    <SelectTrigger id="provider-select">
                                        <SelectValue placeholder="Select a provider" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {providers.map((p) => (
                                            <SelectItem key={p.id} value={p.id}>
                                                <span>
                                                    {p.name}{' '}
                                                    <span className="text-muted-foreground text-sm">
                                                        — {p.description}
                                                    </span>
                                                </span>
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-3">
                                <Label htmlFor="builder-select">
                                    Builder / runner
                                </Label>
                                <Select
                                    value={selectedBuilderId}
                                    onValueChange={(value) =>
                                        setSelectedBuilderId(
                                            value as typeof selectedBuilderId
                                        )
                                    }
                                    disabled={!selectedProviderId}
                                >
                                    <SelectTrigger id="builder-select">
                                        <SelectValue
                                            placeholder={
                                                selectedProviderId
                                                    ? 'Select a builder'
                                                    : 'Select a provider first'
                                            }
                                        />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {filteredBuilders.map((b) => (
                                            <SelectItem key={b.id} value={b.id}>
                                                <span>
                                                    {b.name}{' '}
                                                    <span className="text-muted-foreground text-sm">
                                                        — {b.description}
                                                    </span>
                                                </span>
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>

                        {!service.providerId && !selectedProviderId ? (
                            <p className="text-muted-foreground mt-6 text-sm">
                                No source provider is selected yet. Pick one to
                                load its settings.
                            </p>
                        ) : null}
                    </CardContent>
                </Card>

                {providerSchemaError ? (
                    <InlineError
                        title="Could not load the provider schema"
                        error={providerSchemaError}
                        onRetry={() => {
                            void providerSchemaQuery.refetch()
                        }}
                    />
                ) : null}

                {builderSchemaError ? (
                    <InlineError
                        title="Could not load the builder schema"
                        error={builderSchemaError}
                        onRetry={() => {
                            void builderSchemaQuery.refetch()
                        }}
                    />
                ) : null}

                {selectedProviderId && providerSchema ? (
                    <Card>
                        <CardHeader>
                            <CardTitle>{providerSchema.title}</CardTitle>
                            <CardDescription>
                                {providerSchema.description}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            {selectedProviderId === 'github' ? (
                                <providerForm.Field name="repositoryUrl">
                                    {(field) => (
                                        <GitHubRepoPicker
                                            repos={gitHubRepos}
                                            isLoading={gitHubReposLoading}
                                            selectedUrl={
                                                typeof field.state.value ===
                                                'string'
                                                    ? field.state.value
                                                    : ''
                                            }
                                            onSelect={(url, branch) => {
                                                field.handleChange(url)
                                                providerForm.setFieldValue(
                                                    'branch',
                                                    branch
                                                )
                                            }}
                                        />
                                    )}
                                </providerForm.Field>
                            ) : null}
                            {providerSchema.fields
                                .filter(
                                    (f) =>
                                        !(
                                            selectedProviderId === 'github' &&
                                            f.key === 'repositoryUrl'
                                        )
                                )
                                .map((fieldDef) => (
                                    <providerForm.Field
                                        key={fieldDef.key}
                                        name={fieldDef.key}
                                    >
                                        {(field) => (
                                            <DynamicField
                                                field={fieldDef}
                                                value={field.state.value}
                                                onChange={(val) => {
                                                    field.handleChange(val)
                                                }}
                                            />
                                        )}
                                    </providerForm.Field>
                                ))}
                        </CardContent>
                    </Card>
                ) : null}

                {selectedBuilderId && builderSchema ? (
                    <Card>
                        <CardHeader>
                            <CardTitle>{builderSchema.title}</CardTitle>
                            <CardDescription>
                                {builderSchema.description}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            {builderSchema.fields.map((fieldDef) => (
                                <builderForm.Field
                                    key={fieldDef.key}
                                    name={fieldDef.key}
                                >
                                    {(field) => (
                                        <DynamicField
                                            field={fieldDef}
                                            value={field.state.value}
                                            onChange={(val) => {
                                                field.handleChange(val)
                                            }}
                                        />
                                    )}
                                </builderForm.Field>
                            ))}
                        </CardContent>
                    </Card>
                ) : null}
            </fieldset>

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
                        void providerForm.handleSubmit()
                    }}
                    onDiscard={discard}
                    pending={updateService.isPending}
                    disabledReason={disabledReason}
                    saveLabel="Save source & build"
                />
            ) : null}
        </div>
    )
}
