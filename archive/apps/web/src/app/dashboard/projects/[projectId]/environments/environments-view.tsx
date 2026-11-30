'use client'

import { Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageFrame } from '@/components/dashboard/PageFrame'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { useDeploymentList } from '@/domains/deployment/hooks'
import {
    useCloneProjectEnvironment,
    useCreateProjectEnvironment,
    useDeleteProjectEnvironment,
    useProjectEnvironments,
    useProjectEnvironmentStatus,
    useProjectServiceEnvironmentLinks,
    useUpdateProjectEnvironment,
    useUpsertServiceEnvironmentLink,
} from '@/domains/project/hooks'
import { useServiceList } from '@/domains/service/hooks'
import { useCan } from '@/lib/access/permissions'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import { useListQuery } from '@/lib/query'
import {
    AuthDashboardProjectsProjectIdEnvironments,
    AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { ComparePanel } from './_components/compare-panel'
import { CopyRulesSheet } from './_components/copy-rules-sheet'
import { CoverageView } from './_components/coverage-view'
import { DeleteEnvironmentDialog } from './_components/delete-environment-dialog'
import { EnvironmentFormSheet } from './_components/environment-form-sheet'
import { EnvironmentKindChip } from './_components/kind-chip'
import { EnvironmentRowActions } from './_components/row-actions'
import { useEnvironmentVariables } from './_hooks/use-environment-variables'
import {
    COVERAGE_VIEW,
    environmentsQuerySchema,
    NO_COMPARE,
} from './_models/environments-query'
import {
    buildLedgerRows,
    healthCounts,
    type LedgerRow,
    type ProjectEnvironment,
} from './_utils/environments-model'

type Sheet =
    | { kind: 'create' }
    | { kind: 'clone'; env: ProjectEnvironment }
    | { kind: 'copy'; env: ProjectEnvironment }
    | { kind: 'delete'; env: ProjectEnvironment }
    | null

const errDescription = (err: unknown): string =>
    isDefinedORPCError(err) ? getErrorMessage(err) : UNKNOWN_ORPC_ERROR_MESSAGE

/**
 * Project → Environments: one ledger, one editor per row.
 *
 * The ledger is `Name · Kind · Health · Coverage · Last deploy` and nothing
 * else; every row reaches the editor that owns its identity, rules, variables
 * and services. `?env=` + `?vs=` compare two of them on the same page and
 * `?view=coverage` is the service × environment matrix (`wave-4/07 §3`).
 */
export function DashboardProjectEnvironmentsView() {
    const { projectId } = useParams(
        AuthDashboardProjectsProjectIdEnvironments
    )
    const { params, set } = useListQuery(environmentsQuerySchema, {
        mode: 'inventory',
    })

    const canWrite = useCan('project:write')
    const canDelete = useCan('project:delete')

    const envsQuery = useProjectEnvironments(projectId)
    const statusesQuery = useProjectEnvironmentStatus(projectId)
    const linksQuery = useProjectServiceEnvironmentLinks(projectId)
    const servicesQuery = useServiceList({
        query: {
            filter: {
                projectId: { operator: 'eq' as const, value: projectId },
            },
            limit: 100,
            offset: 0,
        },
    })
    const deploymentsQuery = useDeploymentList({
        query: {
            filter: {
                projectId: { operator: 'eq' as const, value: projectId },
            },
            limit: 20,
            offset: 0,
        },
    })

    const createEnvironment = useCreateProjectEnvironment()
    const updateEnvironment = useUpdateProjectEnvironment()
    const deleteEnvironment = useDeleteProjectEnvironment()
    const cloneEnvironment = useCloneProjectEnvironment()
    const upsertLink = useUpsertServiceEnvironmentLink()

    const [sheet, setSheet] = useState<Sheet>(null)
    const [sheetError, setSheetError] = useState<string | null>(null)
    const [busyId, setBusyId] = useState<string | null>(null)

    const environments = useMemo(
        () => envsQuery.data?.environments ?? [],
        [envsQuery.data]
    )
    const services = useMemo(
        () =>
            (servicesQuery.data?.data ?? []).map((service) => ({
                id: service.id,
                name: service.name,
            })),
        [servicesQuery.data]
    )
    const links = useMemo(
        () =>
            (linksQuery.data?.links ?? []).map((link) => ({
                serviceId: link.serviceId,
                environmentId: link.environmentId,
                isEnabled: link.isEnabled,
            })),
        [linksQuery.data]
    )
    const rows = useMemo(
        () =>
            buildLedgerRows(
                environments,
                statusesQuery.data?.statuses ?? [],
                links,
                services.length,
                deploymentsQuery.data?.data ?? []
            ),
        [
            environments,
            statusesQuery.data,
            links,
            services.length,
            deploymentsQuery.data,
        ]
    )

    const vs = environments.find((env) => env.id === params.vs) ?? null
    const base =
        environments.find((env) => env.id === params.env) ??
        environments.find((env) => env.id !== vs?.id) ??
        null

    // The pair must be reproducible: when `?vs=` arrives alone, its left side
    // joins the URL on the first paint instead of being implied.
    useEffect(() => {
        if (vs && base && params.env !== base.id) {
            set({ env: base.id })
        }
    }, [vs, base, params.env, set])

    const closeSheet = useCallback(() => {
        setSheet(null)
        setSheetError(null)
    }, [])

    const runEnvWrite = useCallback(
        async (
            env: ProjectEnvironment,
            messages: { success: string; failure: string },
            write: () => Promise<unknown>
        ) => {
            setBusyId(env.id)
            try {
                await write()
                toast.success(messages.success, { description: env.name })
            } catch (err) {
                toast.error(messages.failure, {
                    description: errDescription(err),
                })
            } finally {
                setBusyId(null)
            }
        },
        []
    )

    const toggleActive = (env: ProjectEnvironment) => {
        void runEnvWrite(
            env,
            {
                success: env.isActive
                    ? 'Environment paused. Deploys stop; running services keep running.'
                    : 'Environment resumed. New deploys may target it again.',
                failure: env.isActive
                    ? 'Could not pause the environment'
                    : 'Could not resume the environment',
            },
            () =>
                updateEnvironment.mutateAsync({
                    params: { id: projectId, environmentId: env.id },
                    body: { isActive: !env.isActive },
                })
        )
    }

    const setLinks = async (
        serviceIds: readonly string[],
        environmentId: string,
        enabled: boolean
    ) => {
        const env = environments.find((entry) => entry.id === environmentId)
        if (!env) return
        const who = `${String(serviceIds.length)} service${serviceIds.length === 1 ? '' : 's'}`
        await runEnvWrite(
            env,
            {
                success: enabled
                    ? `${who} enabled in ${env.name}`
                    : `${who} disabled in ${env.name}`,
                failure: `Could not change ${who} in ${env.name}`,
            },
            async () => {
                for (const serviceId of serviceIds) {
                    await upsertLink.mutateAsync({
                        params: { id: projectId },
                        body: { serviceId, environmentId, isEnabled: enabled },
                    })
                }
            }
        )
    }

    const dialogEnv = sheet && sheet.kind !== 'create' ? sheet.env : null
    const variablesQuery = useEnvironmentVariables(
        projectId,
        dialogEnv?.id ?? '',
        Boolean(dialogEnv) && sheet?.kind === 'delete'
    )

    const columns: readonly DataTableColumn<LedgerRow>[] = [
        {
            id: 'name',
            header: 'Name',
            priority: 1,
            cell: (row) => (
                <AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.Link
                    projectId={projectId}
                    environmentId={row.environment.id}
                    className="font-medium underline-offset-4 hover:underline"
                >
                    {row.environment.name}
                </AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.Link>
            ),
        },
        {
            id: 'kind',
            header: 'Kind',
            priority: 2,
            cell: (row) => <EnvironmentKindChip kind={row.environment.kind} />,
        },
        {
            id: 'health',
            header: 'Health',
            priority: 3,
            cell: (row) => {
                const health = healthCounts(
                    row.status,
                    row.environment.isActive
                )
                return (
                    <span className="flex flex-wrap items-center gap-1.5">
                        {row.status || !row.environment.isActive ? (
                            <Status
                                model="environment"
                                value={
                                    row.environment.isActive
                                        ? row.status?.status ?? 'pending'
                                        : 'paused'
                                }
                                form="inline"
                                size="sm"
                            />
                        ) : (
                            <span className="text-muted-foreground">—</span>
                        )}
                        <span className="text-muted-foreground text-xs tabular-nums">
                            {health.counts}
                        </span>
                    </span>
                )
            },
        },
        {
            id: 'coverage',
            header: 'Coverage',
            priority: 4,
            align: 'end',
            nowrap: true,
            cell: (row) =>
                row.coverage.services === 0 ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span className="tabular-nums">
                        {String(row.coverage.enabled)} of{' '}
                        {String(row.coverage.services)}
                    </span>
                ),
        },
        {
            id: 'lastDeploy',
            header: 'Last deploy',
            priority: 5,
            nowrap: true,
            cell: (row) =>
                row.lastDeploy ? (
                    <span className="flex items-center gap-1.5">
                        <Time iso={row.lastDeploy.createdAt} />
                        <span className="text-muted-foreground">·</span>
                        <Status
                            model="deployment"
                            value={row.lastDeploy.status}
                            form="inline"
                            size="sm"
                        />
                    </span>
                ) : (
                    <span className="text-muted-foreground">— (never)</span>
                ),
        },
    ]

    const loading = envsQuery.isLoading
    const failure = envsQuery.error ?? statusesQuery.error ?? linksQuery.error

    return (
        <PageFrame
            template="list"
            eyebrow="Project"
            title="Environments"
            description="Where this project deploys to. Each environment carries its own rules; services opt into the environments they run in."
            actions={
                <>
                    <Button
                        variant={
                            params.view === COVERAGE_VIEW
                                ? 'secondary'
                                : 'outline'
                        }
                        aria-pressed={params.view === COVERAGE_VIEW}
                        onClick={() => {
                            set({
                                view:
                                    params.view === COVERAGE_VIEW
                                        ? ''
                                        : COVERAGE_VIEW,
                            })
                        }}
                    >
                        Coverage
                    </Button>
                    <Select
                        value={vs?.id ?? NO_COMPARE}
                        onValueChange={(value) => {
                            if (value === NO_COMPARE) {
                                set({ vs: '', env: '' })
                                return
                            }
                            const left =
                                environments.find(
                                    (env) => env.id === params.env
                                ) ??
                                environments.find((env) => env.id !== value)
                            set({ vs: value, env: left?.id ?? '' })
                        }}
                    >
                        <SelectTrigger
                            className="w-56"
                            aria-label="Compare environments"
                            disabled={environments.length < 2}
                        >
                            <SelectValue placeholder="Compare: off" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value={NO_COMPARE}>
                                Compare: off
                            </SelectItem>
                            {environments.map((env) => (
                                <SelectItem key={env.id} value={env.id}>
                                    Compare: {env.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {canWrite ? (
                        <Button
                            onClick={() => {
                                setSheet({ kind: 'create' })
                            }}
                        >
                            <Plus className="mr-1.5 size-4" aria-hidden />
                            Environment
                        </Button>
                    ) : null}
                </>
            }
        >
            {loading ? (
                <DeferredLoading busy shape="table" />
            ) : failure ? (
                <PageError
                    title="Could not load environments"
                    message={errDescription(failure)}
                    onRetry={() => {
                        void envsQuery.refetch()
                        void statusesQuery.refetch()
                        void linksQuery.refetch()
                    }}
                />
            ) : (
                <div className="space-y-5">
                    {vs && base && vs.id !== base.id ? (
                        <ComparePanel
                            base={base}
                            target={vs}
                            links={links}
                            services={services}
                            onClear={() => {
                                set({ vs: '', env: '' })
                            }}
                        />
                    ) : null}

                    {params.view === COVERAGE_VIEW ? (
                        <CoverageView
                            projectId={projectId}
                            environments={environments}
                            services={services}
                            links={links}
                            canWrite={canWrite}
                            pending={busyId !== null}
                            onSetLinks={(serviceIds, environmentId, enabled) => {
                                void setLinks(serviceIds, environmentId, enabled)
                            }}
                        />
                    ) : (
                        <DataTableShell
                            label="Environments"
                            rows={rows}
                            rowKey={(row) => row.environment.id}
                            columns={columns}
                            density="default"
                            mobileFamily="A"
                            empty={
                                <EmptyState
                                    variant="zero"
                                    title="No environments yet"
                                    reason="An environment is a deploy target with its own rules. Create one for each lane this project deploys to."
                                    action={{
                                        label: 'Create environment',
                                        can: canWrite,
                                        onClick: () => {
                                            setSheet({ kind: 'create' })
                                        },
                                    }}
                                />
                            }
                            rowActionsHeader={<span className="sr-only">Actions</span>}
                            rowActions={(row) => (
                                <EnvironmentRowActions
                                    environment={row.environment}
                                    canWrite={canWrite}
                                    canDelete={canDelete}
                                    canCopyRules={environments.length > 1}
                                    pending={busyId === row.environment.id}
                                    onClone={() => {
                                        setSheet({
                                            kind: 'clone',
                                            env: row.environment,
                                        })
                                    }}
                                    onCopyRules={() => {
                                        setSheet({
                                            kind: 'copy',
                                            env: row.environment,
                                        })
                                    }}
                                    onToggleActive={() => {
                                        toggleActive(row.environment)
                                    }}
                                    onDelete={() => {
                                        setSheet({
                                            kind: 'delete',
                                            env: row.environment,
                                        })
                                    }}
                                />
                            )}
                        />
                    )}
                </div>
            )}

            {sheet?.kind === 'create' ? (
                <EnvironmentFormSheet
                    mode="create"
                    initial={{ name: '', kind: 'stable', description: '' }}
                    pending={createEnvironment.isPending}
                    error={sheetError}
                    onClose={closeSheet}
                    onSubmit={(values) => {
                        setSheetError(null)
                        void createEnvironment
                            .mutateAsync({
                                params: { id: projectId },
                                body: {
                                    name: values.name,
                                    kind: values.kind,
                                    description: values.description,
                                },
                            })
                            .then(() => {
                                toast.success('Environment created', {
                                    description: values.name,
                                })
                                closeSheet()
                            })
                            .catch((err: unknown) => {
                                setSheetError(errDescription(err))
                            })
                    }}
                />
            ) : null}

            {sheet?.kind === 'clone' ? (
                <EnvironmentFormSheet
                    mode="clone"
                    initial={{
                        name: `${sheet.env.name} (clone)`,
                        kind: sheet.env.kind,
                        description: '',
                    }}
                    pending={cloneEnvironment.isPending}
                    error={sheetError}
                    onClose={closeSheet}
                    onSubmit={(values) => {
                        setSheetError(null)
                        void cloneEnvironment
                            .mutateAsync({
                                params: {
                                    id: projectId,
                                    environmentId: sheet.env.id,
                                },
                                body: { name: values.name, kind: values.kind },
                            })
                            .then(() => {
                                toast.success('Environment cloned', {
                                    description: `${sheet.env.name} → ${values.name}`,
                                })
                                closeSheet()
                            })
                            .catch((err: unknown) => {
                                setSheetError(errDescription(err))
                            })
                    }}
                />
            ) : null}

            {sheet?.kind === 'copy' ? (
                <CopyRulesSheet
                    source={sheet.env}
                    targets={environments.filter(
                        (env) => env.id !== sheet.env.id
                    )}
                    pending={updateEnvironment.isPending}
                    error={sheetError}
                    onClose={closeSheet}
                    onCopy={(target) => {
                        setSheetError(null)
                        void updateEnvironment
                            .mutateAsync({
                                params: {
                                    id: projectId,
                                    environmentId: target.id,
                                },
                                body: { rules: sheet.env.rules },
                            })
                            .then(() => {
                                toast.success(
                                    `Rules copied to ${target.name}`,
                                    {
                                        description: `From ${sheet.env.name}. Nothing was deployed.`,
                                    }
                                )
                                closeSheet()
                            })
                            .catch((err: unknown) => {
                                setSheetError(errDescription(err))
                            })
                    }}
                />
            ) : null}

            {sheet?.kind === 'delete' ? (
                <DeleteEnvironmentDialog
                    environment={sheet.env}
                    linksCount={
                        links.filter(
                            (link) => link.environmentId === sheet.env.id
                        ).length
                    }
                    variablesCount={
                        variablesQuery.data
                            ? variablesQuery.data.variables.length
                            : null
                    }
                    pending={deleteEnvironment.isPending}
                    error={sheetError}
                    onClose={closeSheet}
                    onConfirm={async () => {
                        setSheetError(null)
                        await deleteEnvironment
                            .mutateAsync({
                                params: {
                                    id: projectId,
                                    environmentId: sheet.env.id,
                                },
                            })
                            .then(() => {
                                toast.success('Environment deleted', {
                                    description: sheet.env.name,
                                })
                                closeSheet()
                            })
                            .catch((err: unknown) => {
                                setSheetError(errDescription(err))
                                throw err
                            })
                    }}
                />
            ) : null}
        </PageFrame>
    )
}
