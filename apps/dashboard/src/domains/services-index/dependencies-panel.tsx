'use client'

import { useState } from 'react'

import {
    Badge,
    Button,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    Select,
} from '@deployer/ui/dashboard'

import { useQuery } from '@/lib/query/tanstack'

import { servicesIndexEndpoints } from './endpoints'

import {
    useAddServiceDependency,
    useRemoveServiceDependency,
    useServiceDependencies,
    useServiceDependencyGraph,
    useUpdateServiceDependency,
} from './hooks'

const REQUIRED_OPTIONS = [
    { value: 'required', label: 'Required' },
    { value: 'optional', label: 'Optional' },
] as const

function nameOf(
    services: readonly { id: string; name: string }[],
    id: string
): string {
    return services.find((service) => service.id === id)?.name ?? id
}

/**
 * The declared dependencies of one service: the edges stored in
 * `service_dependencies`, the edit controls, and the order a release will deploy
 * them in.
 *
 * The graph is the PROJECT tier's resolved view (dependency-first order, parallel
 * waves, cycle flag), so the screen never re-implements the ordering rules the
 * deploy path uses.
 */
export function ServiceDependenciesPanel({
    serviceId,
    projectId,
}: {
    serviceId: string
    projectId: string
}) {
    const dependencies = useServiceDependencies(serviceId)
    const graph = useServiceDependencyGraph(serviceId)
    const siblings = useQuery({
        ...servicesIndexEndpoints.projectsGet.queryOptions({
            input: { params: { projectId } },
        }),
        staleTime: 30_000,
    })
    const add = useAddServiceDependency(serviceId)
    const update = useUpdateServiceDependency(serviceId)
    const remove = useRemoveServiceDependency(serviceId)
    const [target, setTarget] = useState('')
    const [required, setRequired] = useState<'required' | 'optional'>(
        'required'
    )

    const services = siblings.data?.services ?? []
    const edges = dependencies.data?.dependencies ?? []
    const graphEdges = graph.data?.edges ?? []
    const hasGraph = graphEdges.length > 0
    const candidates = services.filter(
        (service) =>
            service.id !== serviceId &&
            !edges.some((edge) => edge.dependsOnServiceId === service.id)
    )
    const busy = add.pending || update.pending || remove.pending

    function submit() {
        if (target === '') return
        add.mutate(
            {
                dependsOnServiceId: target,
                isRequired: required === 'required',
            },
            {
                onSuccess: () => {
                    setTarget('')
                },
            }
        )
    }

    return (
        <Panel
            title="Depends on"
            padded
            meta={
                dependencies.data === undefined
                    ? undefined
                    : `${String(edges.length)} declared`
            }
            description="What this service needs before it can start. Required targets gate a release; optional ones are deployed first when they can be."
        >
            {dependencies.isError ? (
                <ReadError
                    what="the declared dependencies"
                    onRetry={() => void dependencies.refetch()}
                />
            ) : dependencies.isPending ? (
                <p className="text-muted-foreground text-sm" role="status">
                    Reading dependencies…
                </p>
            ) : edges.length === 0 ? (
                <EmptyState
                    title="No declared dependencies"
                    hint="Add a service this one needs. The deploy order follows these edges."
                />
            ) : (
                <ul className="divide-border divide-y">
                    {edges.map((edge) => (
                        <li
                            key={edge.id}
                            className="flex flex-wrap items-center justify-between gap-3 py-3"
                        >
                            <span className="flex min-w-0 flex-wrap items-center gap-2">
                                <span className="truncate font-medium">
                                    {edge.dependsOnService.name}
                                </span>
                                <Badge>
                                    {edge.isRequired ? 'Required' : 'Optional'}
                                </Badge>
                                <span className="text-muted-foreground text-xs">
                                    {edge.targetConfig.mode}
                                </span>
                            </span>
                            <span className="flex items-center gap-1">
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    disabled={busy}
                                    onClick={() => {
                                        update.mutate({
                                            dependencyId: edge.id,
                                            isRequired: !edge.isRequired,
                                        })
                                    }}
                                >
                                    Make{' '}
                                    {edge.isRequired ? 'optional' : 'required'}
                                </Button>
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    disabled={busy}
                                    onClick={() => {
                                        remove.mutate(edge.id)
                                    }}
                                >
                                    Remove
                                </Button>
                            </span>
                        </li>
                    ))}
                </ul>
            )}

            {graph.data?.hasCycle === true ? (
                <InlineAlert tone="warn" title="These edges form a cycle">
                    A release refuses a cycle. Remove or reverse one of the
                    edges below before deploying.
                </InlineAlert>
            ) : null}

            {graph.data !== undefined && hasGraph ? (
                <div className="border-border mt-4 rounded-lg border p-3">
                    <p className="text-sm font-medium">Deploy order</p>
                    <p className="text-muted-foreground mt-1 text-sm">
                        {graph.data.waves
                            .map((wave) =>
                                wave
                                    .map((id) => nameOf(services, id))
                                    .join(' + ')
                            )
                            .join(' → ') || 'Nothing to deploy'}
                    </p>
                    {graph.data.inactiveRequiredServiceIds.length > 0 ? (
                        <p className="text-fault mt-2 text-sm">
                            Paused required targets:{' '}
                            {graph.data.inactiveRequiredServiceIds
                                .map((id) => nameOf(services, id))
                                .join(', ')}
                            . A release is gated until they are resumed.
                        </p>
                    ) : null}
                </div>
            ) : null}

            <div className="mt-4 flex flex-wrap items-end gap-2">
                <div className="min-w-48 flex-1">
                    <Select
                        aria-label="Service to depend on"
                        value={target}
                        onValueChange={setTarget}
                        options={[
                            { value: '', label: 'Choose a service' },
                            ...candidates.map((service) => ({
                                value: service.id,
                                label: service.name,
                            })),
                        ]}
                    />
                </div>
                <Select
                    aria-label="Required or optional"
                    value={required}
                    onValueChange={(value) => {
                        setRequired(
                            value === 'optional' ? 'optional' : 'required'
                        )
                    }}
                    options={[...REQUIRED_OPTIONS]}
                />
                <Button
                    variant="primary"
                    loading={add.pending}
                    disabled={target === '' || busy}
                    onClick={submit}
                >
                    Add dependency
                </Button>
            </div>
        </Panel>
    )
}
