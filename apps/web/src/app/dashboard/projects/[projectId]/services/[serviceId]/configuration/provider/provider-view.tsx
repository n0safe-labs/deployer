'use client'

import { useForm } from '@tanstack/react-form'
import { Save } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { SERVICE_PROVIDER_TYPES } from '@deployer/contracts-common'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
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
import { ProjectViewerNote } from '@/components/auth/RequireProjectPermission'
import { PageSkeleton } from '@/components/dashboard'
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

type UpdateInput = Parameters<
    ReturnType<typeof useUpdateService>['mutateAsync']
>[0]

export function DashboardServiceConfigurationProviderView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationProvider
    )

    const serviceQuery = useService(serviceId)
    const updateService = useUpdateService()
    const canUpdate = useProjectCan(projectId, 'service:update')
    const providersQuery = useAllProviders()
    const buildersQuery = useAllBuilders()

    const service = serviceQuery.data
    const providers = useMemo(
        () => providersQuery.data?.providers ?? [],
        [providersQuery.data]
    )
    const builders = useMemo(
        () => buildersQuery.data?.builders ?? [],
        [buildersQuery.data]
    )

    const [editing, setEditing] = useState(false)
    const [selectedProviderId, setSelectedProviderId] = useState('')
    const [selectedBuilderId, setSelectedBuilderId] = useState('')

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
        if (providerSchemaError || builderSchemaError) {
            toast.error('Provider configuration not saved', {
                description:
                    'The provider or builder schema failed to load. Retry it before saving; the stored configuration was left untouched.',
            })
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
                providerConfig: (providerSchema
                    ? Object.keys(providerConfig ?? {}).length > 0
                        ? providerConfig
                        : null
                    : undefined) as UpdateInput['providerConfig'],
                builderId: (selectedBuilderId ||
                    undefined) as UpdateInput['builderId'],
                builderConfig: (builderSchema
                    ? Object.keys(builderConfig ?? {}).length > 0
                        ? builderConfig
                        : null
                    : undefined) as UpdateInput['builderConfig'],
            })
            toast.success('Provider configuration saved')
            setEditing(false)
        } catch (err) {
            toast.error('Failed to save', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    const providerForm = useForm({ defaultValues: {}, onSubmit: saveConfig })
    const builderForm = useForm({ defaultValues: {}, onSubmit: saveConfig })

    // Seed each form when its schema arrives: schema defaults overlaid with what is already persisted.
    const persistedProviderConfig = service?.providerConfig
    const persistedBuilderConfig = service?.builderConfig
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

    const startEditing = () => {
        setSelectedProviderId(service?.providerId ?? '')
        setSelectedBuilderId(service?.builderId ?? '')
        setEditing(true)
    }

    const cancelEditing = () => {
        setEditing(false)
        setSelectedProviderId('')
        setSelectedBuilderId('')
        providerForm.reset({})
        builderForm.reset({})
    }

    // Changing the provider invalidates the chosen builder (it may not be compatible).
    const changeProvider = (id: string) => {
        setSelectedProviderId(id)
        setSelectedBuilderId('')
        builderForm.reset({})
    }

    const isLoading =
        serviceQuery.isLoading ||
        providersQuery.isLoading ||
        buildersQuery.isLoading
    if (isLoading)
        return (
            <PageSkeleton
                blocks={2}
                withStrip={false}
                header={false}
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
    if (!service)
        return (
            <InlineError
                title="Service not found"
                error={new Error('This service does not exist or was deleted.')}
            />
        )

    const currentProvider = providers.find((p) => p.id === service.providerId)
    const currentBuilder = builders.find((b) => b.id === service.builderId)
    /**
     * The served catalog describes deploy SOURCE kinds (`github`, `gitlab`, `upload`, `custom`); a
     * saved service stores a SERVICE provider id (`SERVICE_PROVIDER_TYPES`). Only the intersection can
     * be persisted here — an uploaded bundle is per-deployment work product and a prebuilt image is a
     * service kind, so neither is a provider this form may write.
     */
    const selectableProviders = providers.filter((p) =>
        (SERVICE_PROVIDER_TYPES as readonly string[]).includes(p.id)
    )

    return (
        <div className="space-y-6">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="provider"
            />

            {canUpdate ? null : <ProjectViewerNote />}

            <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                    <div>
                        <CardTitle>Provider &amp; runner</CardTitle>
                        <CardDescription>
                            Select a source provider and a build runner for{' '}
                            <strong>{service.name}</strong>.
                        </CardDescription>
                    </div>
                    {editing ? (
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={cancelEditing}
                                disabled={updateService.isPending}
                            >
                                Cancel
                            </Button>
                            <Button
                                size="sm"
                                onClick={() => {
                                    void providerForm.handleSubmit()
                                }}
                                disabled={
                                    updateService.isPending ||
                                    schemaLoading ||
                                    builderSchemaLoading ||
                                    Boolean(providerSchemaError) ||
                                    Boolean(builderSchemaError) ||
                                    !canUpdate
                                }
                                title={
                                    providerSchemaError || builderSchemaError
                                        ? 'The provider or builder schema failed to load'
                                        : canUpdate
                                          ? undefined
                                          : 'Requires the service:update permission'
                                }
                            >
                                {updateService.isPending ? (
                                    'Saving…'
                                ) : (
                                    <>
                                        <Save className="mr-1 size-4" />
                                        Save changes
                                    </>
                                )}
                            </Button>
                        </div>
                    ) : (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={startEditing}
                            disabled={!canUpdate}
                            title={
                                canUpdate
                                    ? undefined
                                    : 'Requires the service:update permission'
                            }
                        >
                            Edit
                        </Button>
                    )}
                </CardHeader>
                <CardContent className="space-y-6">
                    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                        <div className="space-y-3">
                            <Label className="text-base font-medium">
                                Provider
                            </Label>
                            {editing ? (
                                <Select
                                    value={selectedProviderId}
                                    onValueChange={changeProvider}
                                >
                                    <SelectTrigger aria-label="Provider">
                                        <SelectValue placeholder="Select a provider" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {selectableProviders.map((p) => (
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
                            ) : currentProvider ? (
                                <div className="flex flex-wrap items-center gap-2">
                                    <Badge
                                        variant="default"
                                        className="px-3 py-1"
                                    >
                                        {currentProvider.name}
                                    </Badge>
                                    <span className="text-muted-foreground text-sm">
                                        {currentProvider.description}
                                    </span>
                                </div>
                            ) : (
                                <Badge variant="outline">
                                    {service.providerId}
                                </Badge>
                            )}
                        </div>
                        <div className="space-y-3">
                            <Label className="text-base font-medium">
                                Builder / runner
                            </Label>
                            {editing ? (
                                <Select
                                    value={selectedBuilderId}
                                    onValueChange={setSelectedBuilderId}
                                    disabled={!selectedProviderId}
                                >
                                    <SelectTrigger aria-label="Builder">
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
                            ) : currentBuilder ? (
                                <div className="flex flex-wrap items-center gap-2">
                                    <Badge
                                        variant="secondary"
                                        className="px-3 py-1"
                                    >
                                        {currentBuilder.name}
                                    </Badge>
                                    <span className="text-muted-foreground text-sm">
                                        {currentBuilder.description}
                                    </span>
                                </div>
                            ) : (
                                <Badge variant="outline">
                                    {service.builderId}
                                </Badge>
                            )}
                        </div>
                    </div>
                </CardContent>
            </Card>

            {editing && providerSchemaError ? (
                <InlineError
                    title="Could not load the provider schema"
                    error={providerSchemaError}
                    onRetry={() => {
                        void providerSchemaQuery.refetch()
                    }}
                />
            ) : null}

            {editing && builderSchemaError ? (
                <InlineError
                    title="Could not load the builder schema"
                    error={builderSchemaError}
                    onRetry={() => {
                        void builderSchemaQuery.refetch()
                    }}
                />
            ) : null}

            {editing && selectedProviderId && providerSchema ? (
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

            {editing && selectedBuilderId && builderSchema ? (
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

            {editing ? null : (
                <Card>
                    <CardHeader>
                        <CardTitle>Current configuration</CardTitle>
                        <CardDescription>
                            Provider and builder settings stored for this
                            service.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
                            <div>
                                <Label>Provider config</Label>
                                <pre className="bg-muted mt-1 max-h-32 overflow-auto rounded-md p-3 font-mono text-sm">
                                    {JSON.stringify(
                                        service.providerConfig,
                                        null,
                                        2
                                    )}
                                </pre>
                            </div>
                            <div>
                                <Label>Builder config</Label>
                                <pre className="bg-muted mt-1 max-h-32 overflow-auto rounded-md p-3 font-mono text-sm">
                                    {JSON.stringify(
                                        service.builderConfig,
                                        null,
                                        2
                                    )}
                                </pre>
                            </div>
                        </div>
                    </CardContent>
                </Card>
            )}
        </div>
    )
}
