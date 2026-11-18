'use client'

import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { Deployment } from '@deployer/contracts-entities'

import { Freshness } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { EmptyState } from '@/components/dashboard/EmptyState'
import { environmentLabel } from '@/components/dashboard/env-badge'
import {
    FilterBar,
    type FilterFacet,
} from '@/components/dashboard/filters/FilterBar'
import { PageFrame } from '@/components/dashboard/PageFrame'
import { PageError, PartialBanner } from '@/components/dashboard/PageStates'
import { lookupStatus } from '@/components/dashboard/status/vocabulary'
import { useNow } from '@/components/dashboard/use-now'
import { DataTableShell } from '@/components/data-table/DataTableShell'
import { DecisionDialog } from '@/components/forms/decision-dialog'
import {
    useDeploymentList,
    useRetryDeployment,
    useTriggerDeployment,
} from '@/domains/deployment/hooks'
import { useServiceList } from '@/domains/service/hooks'
import { installStage } from '@/lib/first-run/install-stage'
import { listQuerySchema, resolveView, useListQuery } from '@/lib/query'
import {
    AuthDashboardProjects,
    AuthDashboardServices,
} from '@/routes'

import { errorReason } from '../projects/_components/workload/WorkloadStates'
import { restartToastCopy } from '../projects/_utils/deploy-action-copy'
import { shortId } from '../projects/_utils/deployment-states'
import { isInProgress } from '../projects/_utils/workload'

import { CancelDeploymentSheet } from './_components/cancel-deployment-sheet'
import {
    DeploymentRowActions,
    deploymentColumns,
    deploymentRunHref,
    type ServiceRef,
} from './_components/deployments-table'
import { deployAgainSource } from './_utils/deployment-run'
import {
    DEPLOYMENT_PAGE_SIZE,
    DEPLOYMENT_VIEWS,
    ENV_FILTERS,
    SORT_FILTERS,
    STATUS_FILTERS,
    ledgerCaption,
    ledgerEmpty,
    ledgerListInput,
    ledgerSort,
} from './_utils/ledger'

/** The URL is the store: every facet below is read from it and written back. */
const ledgerQuerySchema = listQuerySchema.extend({
    status: z.enum(STATUS_FILTERS).default(''),
    env: z.enum(ENV_FILTERS).default(''),
    sort: z.enum(SORT_FILTERS).default(''),
})

const FACETS: readonly FilterFacet[] = [
    {
        key: 'status',
        label: 'Status',
        options: STATUS_FILTERS.map((value) => ({
            value,
            label:
                value === ''
                    ? 'Any status'
                    : lookupStatus('deployment', value).word,
        })),
    },
    {
        key: 'env',
        label: 'Environment',
        options: ENV_FILTERS.map((value) => ({
            value,
            label: value === '' ? 'Any environment' : environmentLabel(value),
        })),
    },
]

/** A UUID chip is noise; the short form is the one the rest of the console prints. */
function chipValue(key: string, value: string): string {
    if (key === 'status') return lookupStatus('deployment', value).word
    if (key === 'env') return environmentLabel(value)
    if (key === 'project' || key === 'service' || key === 'node') {
        return `${value.slice(0, 8)}…`
    }
    return value
}

export function DeploymentsSkeleton() {
    return (
        <PageFrame
            template="list"
            eyebrow="Workloads"
            title="Deployments"
            description="Every deployment run across the mesh."
            shape="table"
            rows={8}
        />
    )
}

export function DeploymentsView() {
    const query = useListQuery(ledgerQuerySchema, { mode: 'ledger' })
    const urlParams = query.params
    // A saved view is resolved read-only against this list's schema: the URL
    // keeps the slug, the read gets the params, and nothing rewrites the link
    // the operator pasted (AUDIT F2).
    const view = useMemo(
        () => resolveView(DEPLOYMENT_VIEWS, urlParams.view, ledgerQuerySchema),
        [urlParams.view]
    )
    const params = useMemo(
        () => (view === null ? urlParams : { ...urlParams, ...view.params }),
        [urlParams, view]
    )
    // Editing a facet leaves the named preset: the view is cleared in the same
    // write, and the hook treats a cleared view as a filter edit (no push).
    const setFilters = useCallback(
        (patch: Partial<z.infer<typeof ledgerQuerySchema>>) => {
            const orderingOnly = Object.keys(patch).every(
                (key) => key === 'sort' || key === 'page'
            )
            query.set(
                orderingOnly || 'view' in patch
                    ? patch
                    : { ...patch, view: '' }
            )
        },
        [query.set]
    )
    const now = useNow(30_000)

    const input = useMemo(() => ledgerListInput(params), [params])
    const deploymentsQuery = useDeploymentList(input)
    // Names are a lookup for the rows on this page, never a scope: a service
    // past the lookup window still renders, addressed by id.
    const servicesQuery = useServiceList({ query: { limit: 100, offset: 0 } })

    const retry = useRetryDeployment()
    const trigger = useTriggerDeployment()
    const [cancelRun, setCancelRun] = useState<Deployment | null>(null)
    const [deployRun, setDeployRun] = useState<Deployment | null>(null)

    const runs = deploymentsQuery.data?.data ?? []
    const meta = deploymentsQuery.data?.meta
    const total = Math.max(meta?.total ?? 0, runs.length)

    const services = useMemo(
        () =>
            new Map<string, ServiceRef>(
                (servicesQuery.data?.data ?? []).map((service) => [
                    service.id,
                    { name: service.name, projectId: service.projectId },
                ])
            ),
        [servicesQuery.data]
    )
    const servicesTotal = servicesQuery.data?.meta.total ?? 0

    const sort = ledgerSort(params.sort)
    const columns = useMemo(
        () => deploymentColumns({ services, now }),
        [services, now]
    )
    // What this page actually read: services and runs. It cannot claim "no node"
    // without a fleet read, so the bare stage is never returned here.
    const stage = installStage({
        services: servicesQuery.data?.meta.total,
        runs: meta?.total,
    })
    const empty = ledgerEmpty({
        node: params.node,
        // While the catalogue is still arriving, "no service exists" would be
        // a claim without evidence; assume there are services until told.
        services: servicesQuery.data === undefined ? 1 : servicesTotal,
        projectsHref: AuthDashboardProjects(),
        servicesHref: AuthDashboardServices(
            undefined,
            params.project === '' ? undefined : { project: params.project }
        ),
    })

    const actionPending = retry.isPending || trigger.isPending
    const live = runs.some((run) => isInProgress(run.status))

    // A run that is still building must not stay "Building" because nobody
    // pressed Refresh. Bounded to live rows, and in the page, not the hook.
    const refetch = deploymentsQuery.refetch
    useEffect(() => {
        if (!live) return
        const id = window.setInterval(() => {
            void refetch()
        }, 15_000)
        return () => {
            window.clearInterval(id)
        }
    }, [live, refetch])

    const handleRetry = (id: string) => {
        retry.mutate(
            { params: { id } },
            {
                onSuccess: (data) => {
                    const copy = restartToastCopy({ id: data.retryDeploymentId })
                    toast.success(copy.title, { description: copy.description })
                },
                onError: (error) => {
                    toast.error('Could not retry this deployment', {
                        description: errorReason(error),
                    })
                },
            }
        )
    }

    const handleDeploySource = () => {
        if (deployRun === null) return
        const plan = deployAgainSource(deployRun)
        if (!plan.ok) return
        trigger.mutate(
            {
                serviceId: deployRun.serviceId,
                environment: deployRun.environment,
                source: plan.source,
            },
            {
                onSuccess: (data) => {
                    toast.success(`Deployment ${shortId(data.deploymentId)} queued`, {
                        description:
                            'It builds from the source this run recorded. The earlier runs and their logs stay.',
                    })
                    setDeployRun(null)
                },
                onError: (error) => {
                    toast.error('Could not deploy this source', {
                        description: errorReason(error),
                    })
                },
            }
        )
    }

    // The header states the order actually in effect, not the one the default
    // happened to ship with.
    const order =
        sort.key === 'createdAt'
            ? sort.dir === 'desc'
                ? 'newest first'
                : 'oldest first'
            : `sorted by ${sort.key}`
    const description =
        params.node === ''
            ? `Every deployment run across the mesh, ${order}.`
            : `Deployment runs on node ${params.node.slice(0, 8)}, ${order}.`

    const body = deploymentsQuery.isLoading ? (
        <DeferredLoading busy shape="table" rows={8} />
    ) : deploymentsQuery.isError ? (
        <PageError
            title="Could not load deployments"
            message="The run ledger did not answer. The filters below are kept; retry reads the same view."
            onRetry={() => void deploymentsQuery.refetch()}
            filters={query.activeFilters.map(
                (filter) => `${filter.label}: ${chipValue(filter.key, filter.value)}`
            )}
        />
    ) : (
        <>
            {servicesQuery.isError ? (
                <PartialBanner
                    message="Service names could not be loaded, so rows show the service id."
                    sources={['service names']}
                    onRetry={() => void servicesQuery.refetch()}
                />
            ) : null}
            <DataTableShell
                label="Deployment runs"
                caption={
                    runs.length > 0
                        ? ledgerCaption({ total, rows: runs })
                        : 'Deployment runs'
                }
                captionHidden={false}
                rows={runs}
                columns={columns}
                rowKey={(run) => run.id}
                rowHref={(run) => deploymentRunHref(run.id)}
                density="compact"
                stickyHeader
                sort={sort}
                onSortChange={(next) => {
                    const requested =
                        next.dir === 'desc'
                            ? `${next.key}.desc`
                            : next.key
                    setFilters({
                        sort:
                            SORT_FILTERS.find(
                                (value) => value === requested
                            ) ?? '',
                    })
                }}
                isFetching={deploymentsQuery.isFetching}
                pager={{
                    page: params.page,
                    pageSize: DEPLOYMENT_PAGE_SIZE,
                    total,
                    onPageChange: (page) => {
                        setFilters({ page })
                    },
                }}
                mobileFamily="B"
                empty={
                    <EmptyState
                        variant={
                            params.node === '' &&
                            stage === 'fleet-no-workload'
                                ? 'first-run'
                                : 'zero'
                        }
                        title={empty.title}
                        reason={empty.reason}
                        action={
                            empty.clearsNode
                                ? {
                                      label: empty.action.label,
                                      onClick: () => {
                                          setFilters({ node: '' })
                                      },
                                  }
                                : {
                                      label: empty.action.label,
                                      href: empty.action.href,
                                  }
                        }
                    />
                }
                filtered={{
                    active: query.activeFilters.length > 0,
                    onClear: query.clearFilters,
                }}
                rowActionsHeader="Actions"
                rowActions={(run) => (
                    <DeploymentRowActions
                        run={run}
                        actionPending={actionPending}
                        onCancel={setCancelRun}
                        onRetry={handleRetry}
                        onDeploySource={setDeployRun}
                    />
                )}
            />
        </>
    )

    return (
        <PageFrame
            template="list"
            eyebrow="Workloads"
            title="Deployments"
            description={description}
            actions={
                <>
                    <Freshness dataUpdatedAt={deploymentsQuery.dataUpdatedAt} />
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => void deploymentsQuery.refetch()}
                        disabled={deploymentsQuery.isFetching}
                    >
                        <RefreshCw className="mr-1.5 size-4" aria-hidden />
                        Refresh
                    </Button>
                </>
            }
        >
            <FilterBar
                query={{
                    params,
                    set: setFilters,
                    clearFilters: query.clearFilters,
                    activeFilters: query.activeFilters.map((filter) => ({
                        ...filter,
                        value: chipValue(filter.key, filter.value),
                    })),
                }}
                searchPlaceholder="Search service or container"
                facets={FACETS}
                views={DEPLOYMENT_VIEWS}
            />
            {body}

            <CancelDeploymentSheet
                run={cancelRun}
                serviceName={
                    cancelRun === null
                        ? ''
                        : (services.get(cancelRun.serviceId)?.name ?? '')
                }
                onOpenChange={(open) => {
                    if (!open) setCancelRun(null)
                }}
            />

            <DecisionDialog
                open={deployRun !== null}
                onOpenChange={(open) => {
                    if (!open) setDeployRun(null)
                }}
                level="consequence"
                title="Deploy this source again?"
                objectName={
                    deployRun === null
                        ? ''
                        : (services.get(deployRun.serviceId)?.name ??
                          deployRun.serviceId.slice(0, 8))
                }
                confirmLabel="Deploy this source"
                consequence={
                    deployRun === null
                        ? null
                        : `A new run of this service in ${deployRun.environment} builds from ${
                              deployRun.sourceConfig?.branch ??
                              deployRun.sourceConfig?.commitSha?.slice(0, 8) ??
                              deployRun.sourceType
                          }. Run ${shortId(deployRun.id)} and its logs stay.`
                }
                pending={trigger.isPending}
                onConfirm={handleDeploySource}
            />
        </PageFrame>
    )
}
