'use client'

import {
    Eye,
    EyeOff,
    Globe,
    KeyRound,
    LayoutTemplate,
    Plus,
    Rocket,
    X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { SECRET_COPY } from '@/app/dashboard/projects/_utils/deploy-action-copy'
import {
    isLikelySecretKey,
    type EnvEntry,
} from '@/app/dashboard/projects/_utils/env-file'
import {
    PAUSED_ENVIRONMENT,
    isEnvironmentPaused,
} from '@/app/dashboard/projects/_utils/environment-deployability'
import { EnvironmentBadge } from '@/components/dashboard'
import { PageError } from '@/components/dashboard/PageStates'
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
    AuthDashboardProjectsProjectIdEnvironments,
    AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'
import { ConfigurationReadOnlyNote } from '../_components/configuration-read-only-note'
import { EffectTag } from '../general/_utils/effect'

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

/**
 * The key search is view state, not form state: `?q=` survives a reload and a
 * pasted link (wave-4/22 row 13). Only the query lives in the URL; the rows
 * being edited never do.
 */
const editorQuerySchema = z.object({ q: z.string().default('') })

interface VariablesValues {
    /** Membership by environment id, because environments are project-defined. */
    enabledIds: string[]
    vars: EnvEntry[]
}

export function DashboardServiceConfigurationEnvironmentView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment
    )
    const query = useService(serviceId)

    if (query.isLoading)
        return <ContentReserve shape="form" label="Loading service variables" />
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
    // Keyed so the variable list seeds once per service and a refetch never overwrites edits.
    return (
        <VariablesForm
            key={query.data.id}
            projectId={projectId}
            serviceId={serviceId}
            service={query.data}
        />
    )
}

function VariablesForm({
    projectId,
    serviceId,
    service,
}: {
    projectId: string
    serviceId: string
    service: ServiceData
}) {
    const { data: templatesData } = useProjectVariableTemplates(projectId)
    // Membership lives on the link rows and the environments are project-defined,
    // so both reads decide the baseline: never seed "everything off".
    const links = useProjectServiceEnvironmentLinks(projectId)
    const environments = useProjectEnvironments(projectId)

    if (links.isLoading || environments.isLoading)
        return <ContentReserve shape="form" label="Loading service variables" />
    if (links.error || environments.error)
        return (
            <PageError
                register="blocked"
                title="Could not load environment membership"
                message={getErrorMessage(
                    links.error ?? environments.error,
                    UNKNOWN_ORPC_ERROR_MESSAGE
                )}
                onRetry={() => {
                    void links.refetch()
                    void environments.refetch()
                }}
            />
        )

    const enabledIds = new Set(
        (links.data?.links ?? [])
            .filter((link) => link.serviceId === serviceId && link.isEnabled)
            .map((link) => link.environmentId)
    )

    return (
        <VariablesEditor
            key={service.id}
            projectId={projectId}
            serviceId={serviceId}
            service={service}
            templates={templatesData?.templates ?? []}
            environments={environments.data?.environments ?? []}
            enabledIds={enabledIds}
        />
    )
}

function VariablesEditor({
    projectId,
    serviceId,
    service,
    templates,
    environments,
    enabledIds,
}: {
    projectId: string
    serviceId: string
    service: ServiceData
    templates: Template[]
    environments: ProjectEnvironment[]
    enabledIds: ReadonlySet<string>
}) {
    const upsertServiceEnvironmentLink = useUpsertServiceEnvironmentLink()
    const updateService = useUpdateService()
    const canUpdate = useProjectCan(projectId, 'service:update')

    // The committed snapshot: recomputed on refetch, so a successful save becomes
    // the new baseline without a remount.
    const baseline = useMemo<VariablesValues>(
        () => ({ enabledIds: [...enabledIds], vars: storedVars(service) }),
        [enabledIds, service]
    )
    const [values, setValues] = useState(baseline)
    const [revealedKeys, setRevealedKeys] = useState<Set<string>>(new Set())
    const [{ q: query }, setEditorQuery] = useSafeQueryParamStatesFromZod(
        editorQuerySchema,
        { history: 'replace' }
    )
    const setQuery = (value: string) => {
        setEditorQuery({ q: value })
    }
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

        const envVars: Record<string, string> = {}
        for (const v of values.vars) {
            if (v.key.trim()) envVars[v.key.trim()] = v.value
        }

        const membership = environments.filter(
            (environment) =>
                baseline.enabledIds.includes(environment.id) !==
                values.enabledIds.includes(environment.id)
        )

        let varsSaved = false
        try {
            // Variables first: if the second write fails, the first one's success
            // is what the error says, and the membership stays dirty for a retry.
            await updateService.mutateAsync({
                id: serviceId,
                environmentVariables: envVars,
            })
            varsSaved = true
            for (const environment of membership) {
                await upsertServiceEnvironmentLink.mutateAsync({
                    params: { id: projectId },
                    body: {
                        serviceId,
                        environmentId: environment.id,
                        isEnabled: values.enabledIds.includes(environment.id),
                    },
                })
            }
            toast.success(SECRET_COPY.savedTitle, {
                description: SECRET_COPY.savedDescription,
            })
        } catch (err) {
            const message = isDefinedORPCError(err)
                ? getErrorMessage(err, 'Unknown error')
                : UNKNOWN_ORPC_ERROR_MESSAGE
            setSubmitError(
                varsSaved
                    ? `Variables were saved, but environment membership was not: ${message}`
                    : `Nothing was saved: ${message}`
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
    }

    const needle = query.trim().toLowerCase()
    const visibleVars = needle
        ? values.vars
              .map((entry, index) => ({ entry, index }))
              .filter(({ entry }) => entry.key.toLowerCase().includes(needle))
        : values.vars.map((entry, index) => ({ entry, index }))

    // Filename scope: one env name when a single target is enabled, otherwise
    // say it applies to every enabled target. Values are still shared.
    const enabledNames = environments
        .filter((environment) => values.enabledIds.includes(environment.id))
        .map((environment) => environment.name.replace(/[^a-z0-9-]+/gi, '-'))
    const envScope =
        enabledNames.length === 1
            ? (enabledNames[0] ?? 'no-env')
            : enabledNames.length === 0
              ? 'no-env'
              : 'all-envs'

    const toggleReveal = (entry: EnvEntry) => {
        setRevealedKeys((prev) => {
            const next = new Set(prev)
            if (next.has(entry.key)) next.delete(entry.key)
            else if (entry.key) next.add(entry.key)
            return next
        })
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
                <section className="border-border/60 space-y-3 border-t pt-5">
                    <div className="space-y-1">
                        <h2 className="flex items-center gap-2 text-sm font-medium">
                            <Globe aria-hidden className="text-muted-foreground size-4" />{' '}
                            Membership <EffectTag effect="now" />
                        </h2>
                        <p className="text-muted-foreground max-w-prose text-sm">
                            Which project environments deploy this service.
                            Membership is a link row, read by the deploy path as
                            soon as it is saved.
                        </p>
                    </div>
                    {environments.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            This project has no environments yet.{' '}
                            <AuthDashboardProjectsProjectIdEnvironments.Link
                                projectId={projectId}
                                className="text-foreground underline underline-offset-2"
                            >
                                Create one
                            </AuthDashboardProjectsProjectIdEnvironments.Link>{' '}
                            and it appears here.
                        </p>
                    ) : (
                        <div className="divide-border/60 border-border/60 divide-y rounded-xl border">
                            {environments.map((environment) => {
                                const paused = isEnvironmentPaused(environment)
                                const enabled = values.enabledIds.includes(
                                    environment.id
                                )
                                return (
                                    <div
                                        key={environment.id}
                                        className="flex flex-wrap items-center gap-3 px-3 py-2"
                                    >
                                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                            <EnvironmentBadge
                                                environment={environment.name}
                                            />
                                            <Badge
                                                variant="outline"
                                                className="text-[10px]"
                                            >
                                                {environment.kind}
                                            </Badge>
                                            {paused ? (
                                                <Badge
                                                    variant="secondary"
                                                    className="text-[10px]"
                                                >
                                                    {PAUSED_ENVIRONMENT.badge}
                                                </Badge>
                                            ) : null}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1">
                                            <Button
                                                asChild
                                                size="sm"
                                                variant="ghost"
                                                className="h-6 gap-1 px-1.5 text-xs"
                                            >
                                                <AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.Link
                                                    projectId={projectId}
                                                    environmentId={
                                                        environment.id
                                                    }
                                                >
                                                    <KeyRound aria-hidden className="size-4" />{' '}
                                                    Config
                                                </AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.Link>
                                            </Button>
                                            {paused ? (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-6 gap-1 px-1.5 text-xs"
                                                    disabled
                                                >
                                                    <Rocket aria-hidden className="size-4" />{' '}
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
                                                        <Rocket aria-hidden className="size-4" />{' '}
                                                        Deploy
                                                    </AuthDashboardDeployments.Link>
                                                </Button>
                                            )}
                                            <Switch
                                                checked={enabled}
                                                onCheckedChange={(checked) => {
                                                    setValues((prev) => ({
                                                        ...prev,
                                                        enabledIds: checked
                                                            ? [
                                                                  ...prev.enabledIds,
                                                                  environment.id,
                                                              ]
                                                            : prev.enabledIds.filter(
                                                                  (id) =>
                                                                      id !==
                                                                      environment.id
                                                              ),
                                                    }))
                                                }}
                                                aria-label={`${environment.name}: deploy this service`}
                                            />
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    )}
                    {environments.some((environment) =>
                        isEnvironmentPaused(environment)
                    ) ? (
                        <p className="text-muted-foreground text-xs">
                            {PAUSED_ENVIRONMENT.reason}
                        </p>
                    ) : null}
                </section>

                {templates.length > 0 ? (
                    <section className="border-border/60 space-y-3 border-t pt-5">
                        <div className="space-y-1">
                            <h2 className="flex items-center gap-2 text-sm font-medium">
                                <LayoutTemplate aria-hidden className="text-muted-foreground size-4" />{' '}
                                Variable templates
                            </h2>
                            <p className="text-muted-foreground max-w-prose text-sm">
                                Stages a template&apos;s keys in this draft;
                                Save applies them. Templates are global — they
                                are shared by every project until the API stores
                                an owner.
                            </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {templates.map((t) => (
                                <Button
                                    key={t.id}
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="gap-1 text-xs"
                                    onClick={() => {
                                        applyTemplate(t)
                                    }}
                                >
                                    <LayoutTemplate aria-hidden className="size-4" /> Stage{' '}
                                    {t.name}
                                </Button>
                            ))}
                        </div>
                    </section>
                ) : null}

                <section className="border-border/60 space-y-3 border-t pt-5">
                    <div className="space-y-1">
                        <h2 className="flex items-center gap-2 text-sm font-medium">
                            <KeyRound aria-hidden className="text-muted-foreground size-4" />{' '}
                            Variables
                        </h2>
                        <p className="text-muted-foreground max-w-prose text-sm">
                            One value per key, injected into every environment
                            this service is enabled in — the API has no
                            per-environment layer, secret type or version
                            history yet. It returns values in clear on read, so
                            masking here is display only.{' '}
                            {SECRET_COPY.lastChanged}{' '}
                            <Time iso={service.updatedAt} />.
                        </p>
                    </div>

                    <EnvEditorToolbar
                        entries={values.vars}
                        visibleEntries={visibleVars.map(({ entry }) => entry)}
                        query={query}
                        onQueryChange={setQuery}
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
                        const revealed = revealedKeys.has(entry.key)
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
                                        type={revealed ? 'text' : 'password'}
                                        autoComplete="off"
                                        spellCheck={false}
                                        onChange={(e) => {
                                            setValues((prev) => {
                                                const vars = [...prev.vars]
                                                if (vars[i]) {
                                                    vars[i] = {
                                                        ...vars[i],
                                                        value: e.target.value,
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
                                            toggleReveal(entry)
                                        }}
                                        aria-label={
                                            revealed
                                                ? 'Hide value'
                                                : 'Reveal value'
                                        }
                                    >
                                        {revealed ? (
                                            <EyeOff aria-hidden className="size-4" />
                                        ) : (
                                            <Eye aria-hidden className="size-4" />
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
                                        aria-label="Delete variable"
                                    >
                                        <X aria-hidden className="size-4" />
                                    </Button>
                                </div>
                                {shownError ? (
                                    <p
                                        id={`var-key-${String(i)}-error`}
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
                                vars: [...prev.vars, { key: '', value: '' }],
                            }))
                        }}
                    >
                        <Plus aria-hidden className="size-4" /> Add variable
                    </Button>
                </section>
            </fieldset>

            {submitError ? (
                <PageError
                    register="blocked"
                    title="Could not finish the save"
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
