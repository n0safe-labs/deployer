'use client'

import { ArrowRight, GitBranch, Scale } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import type { DockerContainer } from '@deployer/contracts-entities'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageBody } from '@/components/dashboard/PageBody'
import { PartialBanner } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { Form } from '@/components/forms/form'
import { FormField } from '@/components/forms/form-field'
import { FormSheet } from '@/components/forms/form-sheet'
import { useDeploymentList, useScaleService } from '@/domains/deployment/hooks'
import { useDockerContainerList } from '@/domains/docker/hooks'
import { useService, useServiceDependencies } from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import { formatNumber } from '@/lib/format/number'
import { formatPercent } from '@/lib/format/percent'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { useServiceEnv } from './_hooks/use-service-env'
import { commitLabel, filterByEnvironment } from './_utils/service-header'


/** Runs shown on the right; the full ledger is one click away. */
const RECENT_RUN_LIMIT = 5
const REPLICA_LIMIT = 100

/** One level of the recursive sub-service read, derived from the hook. */
type SubServiceNode = NonNullable<
    ReturnType<typeof useServiceDependencies>['data']
>['subServices'][number]

const REPLICA_COLUMNS: readonly DataTableColumn<DockerContainer>[] = [
    {
        id: 'name',
        header: 'Replica',
        priority: 1,
        cell: (row) => (
            <code className="font-mono text-xs" title={row.id}>
                {row.name}
            </code>
        ),
    },
    {
        id: 'health',
        header: 'Health',
        priority: 2,
        cell: (row) => (
            <Status model="containerHealth" value={row.health} size="sm" />
        ),
    },
    {
        id: 'cpu',
        header: 'CPU',
        align: 'end',
        priority: 3,
        cell: (row) => (
            <span className="tabular-nums">
                {formatPercent(row.cpuPercent, { scale: 'percent' })}
            </span>
        ),
    },
    {
        id: 'memory',
        header: 'Mem',
        align: 'end',
        priority: 4,
        cell: (row) => (
            <span className="tabular-nums">
                {formatPercent(row.memoryPercent, { scale: 'percent' })}
            </span>
        ),
    },
    {
        id: 'restarts',
        header: 'Restarts',
        align: 'end',
        priority: 5,
        cell: (row) => (
            <span className="tabular-nums">
                {formatNumber(row.restartCount)}
            </span>
        ),
    },
    {
        id: 'age',
        header: 'Age',
        align: 'end',
        priority: 6,
        nowrap: true,
        cell: (row) => <Time iso={row.startedAt ?? row.createdAt} />,
    },
]

/**
 * Service Overview — two readings, split by a hairline.
 *
 * Left: the replicas this node reports, with CPU/MEM/restarts/age and one
 * `Scale…` that writes the desired count and returns the engine's answer.
 * Right: the last five runs, each an address (`/deployments?deploymentId=`),
 * then the sub-services this service namespaces.
 *
 * The state sentence is the masthead's evidence line, not a second derivation
 * here: one fact, one place (wave-3 REWORK §3). There is no card per field, no
 * amber sub-service banner and no `StatStrip`.
 */
export function DashboardServiceOverviewView() {
    const params = useParams(AuthDashboardProjectsProjectIdServicesServiceId)
    const projectId = params.projectId
    const serviceId = params.serviceId
    const { env, setEnv } = useServiceEnv()
    const canUpdate = useProjectCan(projectId, 'service:update')

    const { data: serviceData } = useService(serviceId)
    const { data: depsData } = useServiceDependencies(serviceId)
    const {
        data: deploymentsData,
        isLoading: deploymentsLoading,
        error: deploymentsError,
        refetch: refetchDeployments,
    } = useDeploymentList({
        query: {
            filter: { serviceId: { operator: 'eq' as const, value: serviceId } },
            limit: 20,
            offset: 0,
        },
    })
    /**
     * Server-scoped replicas. Same input as the masthead's read, so React Query
     * serves both from one request instead of a 500-row global window.
     */
    const containers = useDockerContainerList({
        query: {
            limit: REPLICA_LIMIT,
            offset: 0,
            filter: { serviceId: { operator: 'eq', value: serviceId } },
        },
    })

    const scale = useScaleService()
    const [scaleOpen, setScaleOpen] = useState(false)
    const [draftReplicas, setDraftReplicas] = useState('')
    const [scaleError, setScaleError] = useState<string | null>(null)

    const replicas = useMemo(
        () =>
            (containers.data?.data ?? []).filter(
                (container) => env === 'all' || container.environment === env
            ),
        [containers.data, env]
    )
    const recentRuns = useMemo(
        () =>
            filterByEnvironment(deploymentsData?.data ?? [], env).slice(
                0,
                RECENT_RUN_LIMIT
            ),
        [deploymentsData, env]
    )
    // Runs in *some* environment, from the same read: the difference between
    // "never deployed" and "the scope above hides it".
    const hasAnyRun = (deploymentsData?.data ?? []).length > 0
    const subServices = useMemo(() => {
        const out: { serviceId: string; serviceName: string }[] = []
        const walk = (nodes: readonly SubServiceNode[]) => {
            for (const node of nodes) {
                out.push({
                    serviceId: node.serviceId,
                    serviceName: node.serviceName,
                })
                if (node.children !== undefined) walk(node.children)
            }
        }
        walk(depsData?.subServices ?? [])
        return out
    }, [depsData])

    const envWord = env === 'all' ? 'all environments' : env
    const openScale = () => {
        setScaleError(null)
        setDraftReplicas(String(replicas.length))
        setScaleOpen(true)
    }
    const submitScale = async () => {
        const next = Number(draftReplicas)
        if (!Number.isInteger(next) || next < 0 || next > 100) {
            setScaleError('Enter a whole number from 0 to 100.')
            return
        }
        try {
            const result = await scale.mutateAsync({
                params: { serviceId },
                body: { replicas: next },
            })
            setScaleOpen(false)
            toast.success(result.message, {
                description: `${String(result.runningReplicas)} running now.`,
            })
        } catch (err) {
            setScaleError(
                isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE
            )
        }
    }

    return (
        <PageBody width="standard">
            <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:gap-0">
                <section className="space-y-3 lg:pr-6">
                    <div className="flex flex-wrap items-end justify-between gap-2">
                        <div>
                            <h2 className="text-sm font-medium">Replicas</h2>
                            <p className="text-muted-foreground text-xs tabular-nums">
                                {replicas.length === 0
                                    ? `No replica in ${envWord}`
                                    : `${String(replicas.length)} in ${envWord}`}
                            </p>
                        </div>
                        {canUpdate ? (
                            <Button
                                size="sm"
                                variant="outline"
                                className="gap-1.5"
                                disabled={!serviceData}
                                onClick={openScale}
                            >
                                <Scale className="size-3.5" aria-hidden />
                                Scale…
                            </Button>
                        ) : (
                            <span className="text-muted-foreground text-xs">
                                Scale needs a project write role.
                            </span>
                        )}
                    </div>
                    <DataTableShell
                        label="Replica"
                        caption="Container replicas this node reports for the service"
                        rows={replicas}
                        columns={REPLICA_COLUMNS}
                        rowKey={(row) => row.id}
                        mobileFamily="B"
                        isLoading={containers.isLoading}
                        isFetching={containers.isFetching}
                        error={containers.error}
                        onRetry={() => void containers.refetch()}
                        empty={
                            <EmptyState
                                title="No replica reported here"
                                reason="Only containers on this node are visible to this API. A replica scheduled elsewhere is not missing — it is out of view."
                            />
                        }
                    />
                </section>

                <section className="space-y-6 lg:border-border/60 lg:border-l lg:pl-6">
                    <div className="space-y-2">
                        <div className="flex flex-wrap items-end justify-between gap-2">
                            <h2 className="text-sm font-medium">Recent runs</h2>
                            <AuthDashboardDeployments.Link
                                search={{
                                    project: projectId,
                                    service: serviceId,
                                    ...(env === 'all'
                                        ? {}
                                        : { environment: env }),
                                }}
                                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
                            >
                                All deployments
                                <ArrowRight className="size-3" aria-hidden />
                            </AuthDashboardDeployments.Link>
                        </div>
                        {deploymentsError ? (
                            <PartialBanner
                                message="Runs did not load."
                                sources={['deployments']}
                                onRetry={() => void refetchDeployments()}
                            />
                        ) : deploymentsLoading ? (
                            <p className="text-muted-foreground text-xs">
                                Loading runs…
                            </p>
                        ) : recentRuns.length === 0 ? (
                            <EmptyState
                                variant={
                                    env !== 'all' && hasAnyRun
                                        ? 'filtered'
                                        : 'zero'
                                }
                                title={
                                    env !== 'all' && hasAnyRun
                                        ? `No run in ${env}`
                                        : 'No run yet'
                                }
                                reason={
                                    env !== 'all' && hasAnyRun
                                        ? 'This service has runs in other environments.'
                                        : 'Deploy the service to create the first run; it will appear here.'
                                }
                                onClear={
                                    env !== 'all' && hasAnyRun
                                        ? () => {
                                              setEnv('all')
                                          }
                                        : undefined
                                }
                                docs={
                                    env === 'all' || !hasAnyRun
                                        ? 'logs'
                                        : undefined
                                }
                                compact
                            />
                        ) : (
                            <ul className="divide-border/60 divide-y">
                                {recentRuns.map((run) => {
                                    const commit = commitLabel(run)
                                    return (
                                        <li key={run.id}>
                                            <AuthDashboardDeployments.Link
                                                search={{
                                                    project: projectId,
                                                    service: serviceId,
                                                    deploymentId: run.id,
                                                    environment:
                                                        run.environment,
                                                }}
                                                className="hover:bg-muted/40 -mx-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2 py-2 text-sm"
                                            >
                                                <Status
                                                    model="deployment"
                                                    value={run.status}
                                                    size="sm"
                                                />
                                                <Badge
                                                    variant="outline"
                                                    className="capitalize"
                                                >
                                                    {run.environment}
                                                </Badge>
                                                {commit === null ? null : (
                                                    <code className="font-mono text-xs">
                                                        {commit}
                                                    </code>
                                                )}
                                                <Time
                                                    iso={run.createdAt}
                                                    className="text-muted-foreground ml-auto text-xs tabular-nums"
                                                />
                                            </AuthDashboardDeployments.Link>
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                    </div>

                    {subServices.length === 0 ? null : (
                        <div className="space-y-2">
                            <h2 className="flex items-center gap-1.5 text-sm font-medium">
                                <GitBranch
                                    className="text-muted-foreground size-3.5"
                                    aria-hidden
                                />
                                Sub-services
                            </h2>
                            <div className="flex flex-wrap gap-1.5">
                                {subServices.map((child) => (
                                    <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                        key={child.serviceId}
                                        projectId={projectId}
                                        serviceId={child.serviceId}
                                        className="border-border/60 hover:bg-muted/60 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs"
                                    >
                                        {child.serviceName}
                                    </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                                ))}
                            </div>
                        </div>
                    )}
                </section>
            </div>

            <FormSheet
                open={scaleOpen}
                onOpenChange={setScaleOpen}
                title={`Scale ${serviceData?.name ?? 'this service'}`}
                description="Sets the swarm service's desired replica count. This is not a deployment: no image is built and no run is created."
                pending={scale.isPending}
                footer={
                    <>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                                setScaleOpen(false)
                            }}
                            disabled={scale.isPending}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            onClick={() => void submitScale()}
                            disabled={scale.isPending}
                        >
                            {scale.isPending ? 'Scaling…' : 'Apply'}
                        </Button>
                    </>
                }
            >
                <Form
                    mode="submit"
                    pending={scale.isPending}
                    onSubmit={() => void submitScale()}
                >
                    <FormField
                        label="Replicas"
                        hint="0 stops the service without switching it off. Maximum 100."
                        required
                        error={scaleError}
                        validate={(value) => {
                            const next = Number(value)
                            return Number.isInteger(next) &&
                                next >= 0 &&
                                next <= 100
                                ? undefined
                                : 'Enter a whole number from 0 to 100.'
                        }}
                    >
                        <Input
                            type="number"
                            min={0}
                            max={100}
                            inputMode="numeric"
                            value={draftReplicas}
                            disabled={scale.isPending}
                            onChange={(event) => {
                                setDraftReplicas(event.target.value)
                                setScaleError(null)
                            }}
                        />
                    </FormField>
                </Form>
            </FormSheet>
        </PageBody>
    )
}
