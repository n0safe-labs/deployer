'use client'

import {
    Save,
    Plus,
    X,
    Globe,
    KeyRound,
    Rocket,
    LayoutTemplate,
    Eye,
    EyeOff,
    CircleAlert,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { ENV_NAMES, type EnvName } from '@deployer/contracts-common'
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

import { RelativeTime } from '@/app/dashboard/_components/relative-time'
import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { SECRET_COPY } from '@/app/dashboard/projects/_utils/deploy-action-copy'
import {
    isLikelySecretKey,
    type EnvEntry,
} from '@/app/dashboard/projects/_utils/env-file'
import {
    PAUSED_ENVIRONMENT,
    isEnvironmentPaused,
} from '@/app/dashboard/projects/_utils/environment-deployability'
import { environmentIdsForService } from '@/app/dashboard/projects/_utils/environment-link'
import { ProjectViewerNote } from '@/components/auth/RequireProjectPermission'
import { EnvironmentBadge, PageSkeleton } from '@/components/dashboard'
import {
    useProjectVariableTemplates,
    useProjectEnvironments,
    useProjectServiceEnvironmentLinks,
    useUpsertServiceEnvironmentLink,
} from '@/domains/project/hooks'
import { useService, useUpdateService } from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment,
    AuthDashboardProjectsProjectIdServicesServiceIdDeployments,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'
import { EnvEditorToolbar } from './_components/env-editor-toolbar'
import { ResolvedEnvironmentsCard } from './_components/resolved-environments-card'

type ServiceData = NonNullable<ReturnType<typeof useService>['data']>

/** Seed the editable rows from the stored map. */
function storedVars(service: ServiceData): EnvEntry[] {
    return Object.entries(service.environmentVariables ?? {}).map(
        ([key, value]) => ({ key, value })
    )
}

export function DashboardServiceConfigurationEnvironmentView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment
    )
    const query = useService(serviceId)

    if (query.isLoading)
        return (
            <PageSkeleton
                blocks={3}
                withStrip={false}
                header={false}
                label="Loading service environment"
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
    // Keyed so the variable list seeds once per service and a refetch never overwrites edits.
    return (
        <EnvironmentForm
            key={query.data.id}
            projectId={projectId}
            serviceId={serviceId}
            service={query.data}
        />
    )
}

function EnvironmentForm({
    projectId,
    serviceId,
    service,
}: {
    projectId: string
    serviceId: string
    service: ServiceData
}) {
    const { data: templatesData } = useProjectVariableTemplates(projectId)
    const { data: envLinksData } = useProjectServiceEnvironmentLinks(projectId)
    const { data: projectEnvsData } = useProjectEnvironments(projectId)
    const upsertServiceEnvironmentLink = useUpsertServiceEnvironmentLink()
    const updateService = useUpdateService()
    const canUpdate = useProjectCan(projectId, 'service:update')

    const [editing, setEditing] = useState(false)
    const [editEnabledEnvs, setEditEnabledEnvs] = useState<EnvName[]>([])
    const [vars, setVars] = useState<EnvEntry[]>(() => storedVars(service))
    // `secret_environment_variables` is the API's mask list: those values never
    // leave the server, and the page must send it back or a key it marked secret
    // stops being masked.
    const [secretKeys, setSecretKeys] = useState<string[]>(
        () => service.secretEnvironmentVariables ?? []
    )
    const secretKeySet = useMemo(() => new Set(secretKeys), [secretKeys])
    const [revealedKeys, setRevealedKeys] = useState<Set<string>>(new Set())
    const [revealAll, setRevealAll] = useState(false)
    const [query, setQuery] = useState('')

    const templates = useMemo(
        () => templatesData?.templates ?? [],
        [templatesData]
    )

    /**
     * Enabled environments come from the `service_environments` link rows — the
     * only place membership is actually persisted. The service entity has no
     * `enabledEnvironments` field, so the previous `?? ENV_NAMES` fallback read a
     * phantom property and answered "all four" for every service regardless of
     * configuration (and the save sent that same phantom key, which Zod stripped).
     */
    const envIdByName = useMemo(
        () => environmentIdsForService(envLinksData?.links, serviceId),
        [envLinksData, serviceId]
    )

    /** Pause flag by environment name: paused envs keep their card, lose Deploy. */
    const envByName = useMemo(
        () =>
            new Map(
                (projectEnvsData?.environments ?? []).map((env) => [
                    env.name,
                    env,
                ])
            ),
        [projectEnvsData]
    )

    const enabledEnvs = useMemo<EnvName[]>(() => {
        const enabled = new Set<EnvName>()
        for (const link of envLinksData?.links ?? []) {
            if (link.serviceId !== serviceId || !link.isEnabled) continue
            if (
                (ENV_NAMES as readonly string[]).includes(link.environmentName)
            ) {
                enabled.add(link.environmentName as EnvName)
            }
        }
        return ENV_NAMES.filter((env) => enabled.has(env))
    }, [envLinksData, serviceId])

    const handleSave = async () => {
        try {
            const envVars: Record<string, string> = {}
            for (const v of vars) {
                if (v.key.trim()) envVars[v.key.trim()] = v.value
            }

            // Membership is persisted on the link rows, not on the service.
            await Promise.all(
                ENV_NAMES.map(async (env) => {
                    const environmentId = envIdByName.get(env)
                    if (!environmentId) return
                    const shouldBeEnabled = editEnabledEnvs.includes(env)
                    const currentlyEnabled = enabledEnvs.includes(env)
                    if (shouldBeEnabled === currentlyEnabled) return
                    await upsertServiceEnvironmentLink.mutateAsync({
                        params: { id: projectId },
                        body: {
                            serviceId,
                            environmentId,
                            isEnabled: shouldBeEnabled,
                        },
                    })
                })
            )

            await updateService.mutateAsync({
                id: serviceId,
                environmentVariables: envVars,
                // The API normalises this to keys that exist; sending the live
                // list is what keeps newly-marked keys masked and old ones not.
                secretEnvironmentVariables: Object.keys(envVars).filter((key) =>
                    secretKeySet.has(key)
                ),
            })
            toast.success(SECRET_COPY.savedTitle, {
                description: SECRET_COPY.savedDescription,
            })
            setEditing(false)
        } catch (err) {
            toast.error('Failed to save', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    /** Discard restores both membership and variable edits — one form, one reset. */
    const discard = () => {
        setEditing(false)
        setEditEnabledEnvs([...enabledEnvs])
        setVars(storedVars(service))
        setSecretKeys(service.secretEnvironmentVariables ?? [])
    }

    const applyTemplate = (template: (typeof templates)[number]) => {
        setVars((prev) => {
            const map = new Map(prev.map((v) => [v.key, v.value]))
            for (const tv of template.variables) {
                if (tv.key.trim()) map.set(tv.key.trim(), tv.defaultValue ?? '')
            }
            return [...map.entries()].map(([key, value]) => ({ key, value }))
        })
        if (!editing) setEditing(true)
        toast.success('Template variables applied')
    }

    const needle = query.trim().toLowerCase()
    const visibleVars = needle
        ? vars
              .map((entry, index) => ({ entry, index }))
              .filter(({ entry }) => entry.key.toLowerCase().includes(needle))
        : vars.map((entry, index) => ({ entry, index }))

    const toggleRevealAll = () => {
        const next = !revealAll
        setRevealAll(next)
        setRevealedKeys(next ? new Set(vars.map((v) => v.key)) : new Set())
    }

    return (
        <div className="space-y-6">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="environment"
            />

            {canUpdate ? null : <ProjectViewerNote />}

            {/* One save for membership + variables; Discard resets both. */}
            <fieldset disabled={!canUpdate} className="min-w-0 space-y-6">
                {/* ── Environment cards ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader className="flex flex-row items-center justify-between">
                        <div>
                            <CardTitle className="flex items-center gap-2 text-sm">
                                <Globe className="text-muted-foreground size-4" />{' '}
                                Environments
                            </CardTitle>
                            <CardDescription className="text-xs">
                                Deploy targets with per-env config links.
                            </CardDescription>
                        </div>
                        {editing ? (
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={discard}
                            >
                                Cancel
                            </Button>
                        ) : (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={!canUpdate}
                                onClick={() => {
                                    setEditing(true)
                                    setEditEnabledEnvs([...enabledEnvs])
                                }}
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
                    <CardContent>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            {ENV_NAMES.map((env) => {
                                const environmentId = envIdByName.get(env)
                                const paused = isEnvironmentPaused(
                                    envByName.get(env)
                                )
                                const enabled = (
                                    editing ? editEnabledEnvs : enabledEnvs
                                ).includes(env)
                                return (
                                    <div
                                        key={env}
                                        className={`bg-background/40 rounded-lg border p-3 transition-opacity ${enabled ? '' : 'opacity-50'}`}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <EnvironmentBadge
                                                environment={env}
                                            />
                                            <span className="flex items-center gap-1.5">
                                                {paused ? (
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
                                                {editing ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setEditEnabledEnvs(
                                                                (prev) =>
                                                                    prev.includes(
                                                                        env
                                                                    )
                                                                        ? prev.filter(
                                                                              (
                                                                                  e
                                                                              ) =>
                                                                                  e !==
                                                                                  env
                                                                          )
                                                                        : [
                                                                              ...prev,
                                                                              env,
                                                                          ]
                                                            )
                                                        }}
                                                        className={`rounded-md px-2 py-0.5 text-xs font-medium ${enabled ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}
                                                    >
                                                        {enabled ? 'On' : 'Off'}
                                                    </button>
                                                ) : (
                                                    <Badge
                                                        variant={
                                                            enabled
                                                                ? 'default'
                                                                : 'outline'
                                                        }
                                                        className="text-xs"
                                                    >
                                                        {enabled
                                                            ? 'enabled'
                                                            : 'disabled'}
                                                    </Badge>
                                                )}
                                            </span>
                                        </div>
                                        <div className="mt-2 flex flex-wrap gap-1.5">
                                            {environmentId ? (
                                                <Button
                                                    asChild
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-6 gap-1 px-1.5 text-xs"
                                                >
                                                    <AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId.Link
                                                        projectId={projectId}
                                                        environmentId={
                                                            environmentId
                                                        }
                                                    >
                                                        <KeyRound className="size-3" />{' '}
                                                        Config
                                                    </AuthDashboardProjectsProjectIdConfigurationEnvironmentsEnvironmentId.Link>
                                                </Button>
                                            ) : (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-6 gap-1 px-1.5 text-xs"
                                                    disabled
                                                    title="This service has no environment row to configure"
                                                >
                                                    <KeyRound className="size-3" />{' '}
                                                    Config
                                                </Button>
                                            )}
                                            {paused ? (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-6 gap-1 px-1.5 text-xs"
                                                    disabled
                                                    title={
                                                        PAUSED_ENVIRONMENT.reason
                                                    }
                                                >
                                                    <Rocket className="size-3" />{' '}
                                                    Deploy
                                                </Button>
                                            ) : (
                                                <Button
                                                    asChild
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-6 gap-1 px-1.5 text-xs"
                                                >
                                                    <AuthDashboardProjectsProjectIdServicesServiceIdDeployments.Link
                                                        projectId={projectId}
                                                        serviceId={serviceId}
                                                    >
                                                        <Rocket className="size-3" />{' '}
                                                        Deploy
                                                    </AuthDashboardProjectsProjectIdServicesServiceIdDeployments.Link>
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    </CardContent>
                </Card>

                {/* ── Variable templates ── */}
                {templates.length > 0 && (
                    <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2 text-sm">
                                <LayoutTemplate className="text-muted-foreground size-4" />{' '}
                                Variable templates
                            </CardTitle>
                            <CardDescription className="text-xs">
                                Apply a variable template to this service. These
                                templates are global: they are shared by every
                                project until the API stores an owner.
                            </CardDescription>
                        </CardHeader>
                        <CardContent>
                            <div className="flex flex-wrap gap-1.5">
                                {templates.map((t) => (
                                    <Button
                                        key={t.id}
                                        size="sm"
                                        variant="outline"
                                        className="gap-1 text-xs"
                                        onClick={() => {
                                            applyTemplate(t)
                                        }}
                                    >
                                        <LayoutTemplate className="size-3" />{' '}
                                        {t.name}
                                    </Button>
                                ))}
                            </div>
                        </CardContent>
                    </Card>
                )}

                {/* ── Environment variables ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <KeyRound className="text-muted-foreground size-4" />{' '}
                            Environment variables
                        </CardTitle>
                        <CardDescription className="text-xs">
                            The service layer: injected into every enabled
                            environment unless that environment (or a dependency
                            link) overrides the key. Stored encrypted at rest;
                            keys the API marks secret come back masked as{' '}
                            <code className="font-mono">***</code> and are
                            replaced only when you type a new value.{' '}
                            {SECRET_COPY.lastChanged}{' '}
                            <RelativeTime value={service.updatedAt} />.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <Alert>
                            <CircleAlert className="size-4" />
                            <AlertTitle>
                                Two different layers live here
                            </AlertTitle>
                            <AlertDescription className="space-y-1 text-xs">
                                <p>
                                    The rows above are the{' '}
                                    <strong>service</strong> layer: one value
                                    shared by every environment. Per-environment
                                    values (and dependency links) live in each
                                    environment's page and win over this layer —
                                    see “Resolved per environment” below.
                                </p>
                                <p>
                                    The column is encrypted at rest (PROJ-020).
                                    Keys included in{' '}
                                    <code className="font-mono">
                                        secretEnvironmentVariables
                                    </code>{' '}
                                    are masked on read, and saving the mask
                                    keeps the stored value — type a new value to
                                    replace it.
                                </p>
                            </AlertDescription>
                        </Alert>

                        <EnvEditorToolbar
                            entries={vars}
                            query={query}
                            onQueryChange={setQuery}
                            revealAll={revealAll}
                            onToggleRevealAll={toggleRevealAll}
                            onApplyImport={(next, counts) => {
                                setVars(next)
                                if (!editing) setEditing(true)
                                toast.success('Variables staged from .env', {
                                    description: `${String(counts.added)} new, ${String(counts.changed)} changed, ${String(counts.unchanged)} unchanged. Save to apply.`,
                                })
                            }}
                        />

                        {vars.length === 0 && (
                            <p className="text-muted-foreground text-sm">
                                No environment variables defined.
                            </p>
                        )}
                        {vars.length > 0 && visibleVars.length === 0 && (
                            <p className="text-muted-foreground text-sm">
                                No keys match “{query}”.{' '}
                                <button
                                    type="button"
                                    className="underline underline-offset-2"
                                    onClick={() => {
                                        setQuery('')
                                    }}
                                >
                                    Clear the search
                                </button>
                                .
                            </p>
                        )}
                        {/* Duplicate-key warning (last one wins on save) */}
                        {(() => {
                            const keys = vars
                                .map((v) => v.key.trim())
                                .filter(Boolean)
                            const dupes = [
                                ...new Set(
                                    keys.filter((k, i) => keys.indexOf(k) !== i)
                                ),
                            ]
                            if (dupes.length === 0) return null
                            return (
                                <p className="text-xs text-amber-600 dark:text-amber-400">
                                    Duplicate variable keys: {dupes.join(', ')}{' '}
                                    — the last value wins on save.
                                </p>
                            )
                        })()}
                        {visibleVars.map(({ entry, index: i }) => {
                            const revealed =
                                revealAll || revealedKeys.has(entry.key)
                            const isSecret = secretKeySet.has(entry.key)
                            const looksSecret = isLikelySecretKey(entry.key)
                            const masked = entry.value === '***'
                            return (
                                <div
                                    key={i}
                                    className="flex items-center gap-1.5"
                                >
                                    <Input
                                        value={entry.key}
                                        onChange={(e) => {
                                            const nv = [...vars]
                                            if (nv[i]) {
                                                nv[i] = {
                                                    ...nv[i],
                                                    key: e.target.value,
                                                }
                                                setVars(nv)
                                            }
                                        }}
                                        placeholder="DATABASE_URL"
                                        autoComplete="off"
                                        className="h-8 w-64 font-mono text-xs"
                                        aria-label="Variable key"
                                    />
                                    {isSecret || looksSecret ? (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            className="h-7 shrink-0 px-1.5 text-[10px]"
                                            aria-pressed={isSecret}
                                            title={
                                                isSecret
                                                    ? 'The API masks this value on read. Click to stop masking it.'
                                                    : 'The name looks secret, but the API stores it readable. Click to mark it secret.'
                                            }
                                            onClick={() => {
                                                setSecretKeys((prev) =>
                                                    prev.includes(entry.key)
                                                        ? prev.filter(
                                                              (key) =>
                                                                  key !==
                                                                  entry.key
                                                          )
                                                        : [...prev, entry.key]
                                                )
                                            }}
                                        >
                                            {isSecret
                                                ? 'secret'
                                                : 'mark secret?'}
                                        </Button>
                                    ) : null}
                                    <span className="text-muted-foreground">
                                        =
                                    </span>
                                    <Input
                                        value={entry.value}
                                        type={revealed ? 'text' : 'password'}
                                        autoComplete="off"
                                        spellCheck={false}
                                        onChange={(e) => {
                                            const nv = [...vars]
                                            if (nv[i]) {
                                                nv[i] = {
                                                    ...nv[i],
                                                    value: e.target.value,
                                                }
                                                setVars(nv)
                                            }
                                        }}
                                        placeholder={
                                            masked
                                                ? 'stored secret — type to replace'
                                                : 'value'
                                        }
                                        className="h-8 flex-1 font-mono text-xs"
                                        aria-label={`Value for ${entry.key || 'variable'}`}
                                    />
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="size-7 shrink-0"
                                        onClick={() => {
                                            if (revealAll) {
                                                setRevealAll(false)
                                                setRevealedKeys(
                                                    new Set(
                                                        vars
                                                            .map((v) => v.key)
                                                            .filter(
                                                                (key) =>
                                                                    key !==
                                                                    entry.key
                                                            )
                                                    )
                                                )
                                                return
                                            }
                                            setRevealedKeys((prev) => {
                                                const next = new Set(prev)
                                                if (revealed)
                                                    next.delete(entry.key)
                                                else if (entry.key)
                                                    next.add(entry.key)
                                                return next
                                            })
                                        }}
                                        title={
                                            revealed
                                                ? 'Hide value'
                                                : 'Reveal value'
                                        }
                                        aria-label={
                                            revealed
                                                ? 'Hide value'
                                                : 'Reveal value'
                                        }
                                    >
                                        {revealed ? (
                                            <EyeOff className="size-3.5" />
                                        ) : (
                                            <Eye className="size-3.5" />
                                        )}
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="size-7 shrink-0"
                                        onClick={() => {
                                            setVars(
                                                vars.filter(
                                                    (_, idx) => idx !== i
                                                )
                                            )
                                        }}
                                        aria-label="Remove variable"
                                    >
                                        <X className="size-3.5" />
                                    </Button>
                                </div>
                            )
                        })}
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 w-fit gap-1 text-xs"
                            onClick={() => {
                                setVars([...vars, { key: '', value: '' }])
                            }}
                        >
                            <Plus className="size-3" /> Add variable
                        </Button>
                    </CardContent>
                </Card>
            </fieldset>

            <ResolvedEnvironmentsCard
                projectId={projectId}
                serviceId={serviceId}
            />

            <div className="bg-background/80 supports-[backdrop-filter]:bg-background/60 sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 backdrop-blur">
                <p className="text-muted-foreground text-xs">
                    {canUpdate
                        ? 'Saves environment membership and variables in one change.'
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
