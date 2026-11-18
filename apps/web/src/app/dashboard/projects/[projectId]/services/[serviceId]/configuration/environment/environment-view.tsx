'use client'

import {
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

import { ENV_NAMES, type EnvName } from '@deployer/contracts-common'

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
import { EnvironmentBadge } from '@/components/dashboard'
import { Time } from '@/components/dashboard/relative-time'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { FormSaveBar, useDirtyGuard } from '@/components/forms'
import { useReportServiceConfigDirty } from '@/domains/deployment/config-dirty'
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
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'
import { ConfigurationReadOnlyNote } from '../_components/configuration-read-only-note'

import { EnvEditorToolbar } from './_components/env-editor-toolbar'

type ServiceData = NonNullable<ReturnType<typeof useService>['data']>
type ProjectEnvironment = NonNullable<
    ReturnType<typeof useProjectEnvironments>['data']
>['environments'][number]
type Template = NonNullable<
    ReturnType<typeof useProjectVariableTemplates>['data']
>['templates'][number]

/** Seed the editable rows from the stored map. */
function storedVars(service: ServiceData): EnvEntry[] {
    return Object.entries(service.environmentVariables ?? {}).map(
        ([key, value]) => ({ key, value })
    )
}

/** Same rule as the `.env` parser, so an import cannot create a key the row rejects. */
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

interface EnvironmentValues {
    enabledEnvs: EnvName[]
    vars: EnvEntry[]
}

export function DashboardServiceConfigurationEnvironmentView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment
    )
    const query = useService(serviceId)

    if (query.isLoading)
        return (
            <ContentReserve shape="form" label="Loading service environment" />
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
    // Membership lives on the link rows, so the baseline needs them: wait for
    // the read instead of seeding "everything off" and saving that by accident.
    const { data: envLinksData } = useProjectServiceEnvironmentLinks(projectId)
    const { data: projectEnvsData } = useProjectEnvironments(projectId)
    const canUpdate = useProjectCan(projectId, 'service:update')

    const templates = useMemo<Template[]>(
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

    /** Pause flag by environment name: paused envs keep their card, lose Deploy. */
    const envByName = useMemo(
        () =>
            new Map(
                (projectEnvsData?.environments ?? []).map(
                    (env) => [env.name, env] as const
                )
            ),
        [projectEnvsData]
    )

    if (!envLinksData)
        return (
            <ContentReserve shape="form" label="Loading service environment" />
        )

    return (
        <EnvironmentEditor
            key={service.id}
            projectId={projectId}
            serviceId={serviceId}
            service={service}
            templates={templates}
            envIdByName={envIdByName}
            enabledEnvs={enabledEnvs}
            envByName={envByName}
            canUpdate={canUpdate}
        />
    )
}

function EnvironmentEditor({
    projectId,
    serviceId,
    service,
    templates,
    envIdByName,
    enabledEnvs,
    envByName,
    canUpdate,
}: {
    projectId: string
    serviceId: string
    service: ServiceData
    templates: Template[]
    envIdByName: Map<EnvName, string>
    enabledEnvs: EnvName[]
    envByName: Map<string, ProjectEnvironment>
    canUpdate: boolean
}) {
    const upsertServiceEnvironmentLink = useUpsertServiceEnvironmentLink()
    const updateService = useUpdateService()

    // The committed snapshot: recomputed on refetch, so a successful save becomes
    // the new baseline without a remount.
    const baseline = useMemo<EnvironmentValues>(
        () => ({ enabledEnvs, vars: storedVars(service) }),
        [enabledEnvs, service]
    )
    const [values, setValues] = useState(baseline)
    const [revealedKeys, setRevealedKeys] = useState<Set<string>>(new Set())
    const [revealAll, setRevealAll] = useState(false)
    const [query, setQuery] = useState('')
    const [submitError, setSubmitError] = useState<string | null>(null)
    const { dirtyCount } = useDirtyGuard(baseline, values)
    // The deploy confirm reads this: a dirty buffer ships the SAVED config.
    useReportServiceConfigDirty(serviceId, dirtyCount)

    const keyErrors = useMemo(() => {
        const errors = new Map<number, string>()
        const counts = new Map<string, number>()
        for (const { key } of values.vars) {
            const trimmed = key.trim()
            if (!trimmed) continue
            counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1)
        }
        values.vars.forEach((entry, index) => {
            const key = entry.key.trim()
            if (!key) {
                if (entry.value.trim())
                    errors.set(index, 'Key is required for a value.')
                return
            }
            if (!KEY_RE.test(key))
                errors.set(
                    index,
                    'Use letters, digits and underscores; start with a letter or _.'
                )
            if ((counts.get(key) ?? 0) > 1)
                errors.set(index, 'Duplicate key: only one value can be saved.')
        })
        return errors
    }, [values.vars])

    const handleSave = async () => {
        setSubmitError(null)
        if (keyErrors.size > 0) return
        try {
            const envVars: Record<string, string> = {}
            for (const v of values.vars) {
                if (v.key.trim()) envVars[v.key.trim()] = v.value
            }

            // Membership is persisted on the link rows, not on the service.
            await Promise.all(
                ENV_NAMES.map(async (env) => {
                    const environmentId = envIdByName.get(env)
                    if (!environmentId) return
                    const shouldBeEnabled = values.enabledEnvs.includes(env)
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
            })
            toast.success(SECRET_COPY.savedTitle, {
                description: SECRET_COPY.savedDescription,
            })
        } catch (err) {
            // Keep both memberships and values dirty: half a change is not a save.
            setSubmitError(
                isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE
            )
        }
    }

    const applyTemplate = (template: Template) => {
        setValues((prev) => {
            const map = new Map(prev.vars.map((v) => [v.key, v.value]))
            for (const tv of template.variables) {
                if (tv.key.trim()) map.set(tv.key.trim(), tv.defaultValue ?? '')
            }
            return {
                ...prev,
                vars: [...map.entries()].map(([key, value]) => ({
                    key,
                    value,
                })),
            }
        })
        toast.success('Template variables applied')
    }

    const needle = query.trim().toLowerCase()
    const visibleVars = needle
        ? values.vars
              .map((entry, index) => ({ entry, index }))
              .filter(({ entry }) => entry.key.toLowerCase().includes(needle))
        : values.vars.map((entry, index) => ({ entry, index }))

    // Filename scope: one env name when a single target is enabled, otherwise
    // say it applies to every enabled target. Values are still shared.
    const envScope =
        values.enabledEnvs.length === 1
            ? (values.enabledEnvs[0] ?? 'no-env')
            : values.enabledEnvs.length === 0
              ? 'no-env'
              : 'all-envs'

    const toggleRevealAll = () => {
        const next = !revealAll
        setRevealAll(next)
        setRevealedKeys(
            next ? new Set(values.vars.map((v) => v.key)) : new Set()
        )
    }

    return (
        <div className="space-y-6">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="environment"
            />

            {canUpdate ? null : <ConfigurationReadOnlyNote />}

            {/* A disabled fieldset is the native way to make every input read-only. */}
            <fieldset disabled={!canUpdate} className="min-w-0 space-y-6">
                {/* ── Environment cards ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <Globe className="text-muted-foreground size-4" />{' '}
                            Environments
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Deploy targets with per-env config links.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            {ENV_NAMES.map((env) => {
                                const environmentId = envIdByName.get(env)
                                const paused = isEnvironmentPaused(
                                    envByName.get(env)
                                )
                                const enabled = values.enabledEnvs.includes(env)
                                return (
                                    <div
                                        key={env}
                                        className={`bg-background/40 rounded-lg border p-3 ${enabled ? '' : 'opacity-50'}`}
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
                                                <button
                                                    type="button"
                                                    aria-pressed={enabled}
                                                    aria-label={`${env}: ${enabled ? 'enabled' : 'disabled'}`}
                                                    onClick={() => {
                                                        setValues((prev) => ({
                                                            ...prev,
                                                            enabledEnvs:
                                                                prev.enabledEnvs.includes(
                                                                    env
                                                                )
                                                                    ? prev.enabledEnvs.filter(
                                                                          (e) =>
                                                                              e !==
                                                                              env
                                                                      )
                                                                    : [
                                                                          ...prev.enabledEnvs,
                                                                          env,
                                                                      ],
                                                        }))
                                                    }}
                                                    className={`rounded-md px-2 py-0.5 text-xs font-medium ${enabled ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}
                                                >
                                                    {enabled ? 'On' : 'Off'}
                                                </button>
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
                                                    <AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.Link
                                                        projectId={projectId}
                                                        environmentId={
                                                            environmentId
                                                        }
                                                    >
                                                        <KeyRound className="size-3" />{' '}
                                                        Config
                                                    </AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.Link>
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
                                                    <AuthDashboardDeployments.Link
                                                        search={{
                                                            service: serviceId,
                                                        }}
                                                    >
                                                        <Rocket className="size-3" />{' '}
                                                        Deploy
                                                    </AuthDashboardDeployments.Link>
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
                            Injected into every enabled environment as written —
                            the API has no per-environment layer yet. Values are
                            masked in this page, but the API still returns them
                            in clear on read. {SECRET_COPY.lastChanged}{' '}
                            <Time iso={service.updatedAt} />.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <Alert>
                            <CircleAlert className="size-4" />
                            <AlertTitle>
                                Not every env feature exists yet
                            </AlertTitle>
                            <AlertDescription className="space-y-1 text-xs">
                                <p>
                                    Per-environment values, a write-only secret
                                    type, version history, and{' '}
                                    <code>$&#123;&#123;ref&#125;&#125;</code>{' '}
                                    resolution need the API layers below this
                                    page. A key here is one value for every
                                    environment.
                                </p>
                                <p>
                                    Masking and the “looks secret” badge are
                                    client-side only — treat anything on this
                                    page as readable by anyone who can open it.
                                </p>
                            </AlertDescription>
                        </Alert>

                        <EnvEditorToolbar
                            entries={values.vars}
                            visibleEntries={visibleVars.map(
                                ({ entry }) => entry
                            )}
                            query={query}
                            onQueryChange={setQuery}
                            revealAll={revealAll}
                            onToggleRevealAll={toggleRevealAll}
                            route={`projects/${projectId}/services/${serviceId}/configuration/environment`}
                            filename={`service-env-${projectId.slice(0, 8)}-${envScope}`}
                            onApplyImport={(next, counts) => {
                                setValues((prev) => ({ ...prev, vars: next }))
                                toast.success('Variables staged from .env', {
                                    description: `${String(counts.added)} new, ${String(counts.changed)} changed, ${String(counts.unchanged)} unchanged. Save to apply.`,
                                })
                            }}
                        />

                        {values.vars.length === 0 && (
                            <p className="text-muted-foreground text-sm">
                                No environment variables defined.
                            </p>
                        )}
                        {values.vars.length > 0 && visibleVars.length === 0 && (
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
                        {visibleVars.map(({ entry, index: i }) => {
                            const revealed =
                                revealAll || revealedKeys.has(entry.key)
                            const likelySecret = isLikelySecretKey(entry.key)
                            const shownError = keyErrors.get(i)
                            return (
                                <div key={i} className="space-y-1">
                                    <div className="flex items-center gap-1.5">
                                        <Input
                                            value={entry.key}
                                            onChange={(e) => {
                                                setValues((prev) => {
                                                    const vars = [...prev.vars]
                                                    if (vars[i]) {
                                                        vars[i] = {
                                                            ...vars[i],
                                                            key: e.target.value,
                                                        }
                                                    }
                                                    return { ...prev, vars }
                                                })
                                            }}
                                            placeholder="DATABASE_URL"
                                            autoComplete="off"
                                            className="h-8 w-64 font-mono text-xs"
                                            aria-label="Variable key"
                                            aria-invalid={
                                                shownError ? true : undefined
                                            }
                                            aria-describedby={
                                                shownError
                                                    ? `var-key-${String(i)}-error`
                                                    : undefined
                                            }
                                        />
                                        {likelySecret ? (
                                            <Badge
                                                variant="outline"
                                                className="shrink-0 text-[10px]"
                                                title="Name looks like a secret. The API has no secret type yet (PROJ-021), so this only hides it in the page."
                                            >
                                                secret?
                                            </Badge>
                                        ) : null}
                                        <span className="text-muted-foreground">
                                            =
                                        </span>
                                        <Input
                                            value={entry.value}
                                            type={
                                                revealed ? 'text' : 'password'
                                            }
                                            autoComplete="off"
                                            spellCheck={false}
                                            onChange={(e) => {
                                                setValues((prev) => {
                                                    const vars = [...prev.vars]
                                                    if (vars[i]) {
                                                        vars[i] = {
                                                            ...vars[i],
                                                            value: e.target
                                                                .value,
                                                        }
                                                    }
                                                    return { ...prev, vars }
                                                })
                                            }}
                                            placeholder="value"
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
                                                            values.vars
                                                                .map(
                                                                    (v) => v.key
                                                                )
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
                                                setValues((prev) => ({
                                                    ...prev,
                                                    vars: prev.vars.filter(
                                                        (_, idx) => idx !== i
                                                    ),
                                                }))
                                            }}
                                            aria-label="Remove variable"
                                        >
                                            <X className="size-3.5" />
                                        </Button>
                                    </div>
                                    {shownError ? (
                                        <p
                                            id={`var-key-${String(i)}-error`}
                                            role="alert"
                                            className="text-destructive text-xs"
                                        >
                                            {shownError}
                                        </p>
                                    ) : null}
                                </div>
                            )
                        })}
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 w-fit gap-1 text-xs"
                            onClick={() => {
                                setValues((prev) => ({
                                    ...prev,
                                    vars: [
                                        ...prev.vars,
                                        { key: '', value: '' },
                                    ],
                                }))
                            }}
                        >
                            <Plus className="size-3" /> Add variable
                        </Button>
                    </CardContent>
                </Card>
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
                        void handleSave()
                    }}
                    onDiscard={() => {
                        setValues(baseline)
                        setSubmitError(null)
                    }}
                    pending={
                        updateService.isPending ||
                        upsertServiceEnvironmentLink.isPending
                    }
                    disabledReason={
                        keyErrors.size > 0
                            ? 'Fix the highlighted variable keys before saving.'
                            : undefined
                    }
                    saveLabel="Save variables"
                />
            ) : null}
        </div>
    )
}
