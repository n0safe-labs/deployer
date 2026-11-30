'use client'

import { useEffect } from 'react'

import { useServiceRoute } from '@/app/(app)/services/[serviceId]/_components/params'
import { ServiceFrame } from '@/app/(app)/services/[serviceId]/_components/service-frame'
import { ServiceTabs } from '@/app/(app)/services/[serviceId]/_components/service-tabs'
import { AppLink } from '@/lib/app-link'
import { PreviewBadge } from '@/mocks/preview-note'

import { Breadcrumbs, Button, EmptyState, PageFrame, PageHeader, ReadError, SkeletonCard } from '@deployer/ui/dashboard'

import { takePrimitiveHint, type ApplyTopology } from '../hooks'
import { updateComponent } from '../state'
import { isLocalService, useServiceTopology } from '../store'

import type { ReactNode } from 'react'
import type { ProjectTopologyState } from '../seed'
import type { ServiceTopology } from '../types'

export interface TopologyContext {
    projectId: string
    serviceId: string
    service: ServiceTopology
    state: ProjectTopologyState
    apply: ApplyTopology
}

/** Loads the service's topology and renders `children` once it exists; every state has an answer. */
function TopologyBody({
    projectId,
    serviceId,
    children,
}: {
    projectId: string
    serviceId: string
    children: (context: TopologyContext) => ReactNode
}) {
    const topology = useServiceTopology(projectId, serviceId)
    const { service, apply } = topology

    // A primitive chosen in "Add a service" is recorded on the first component once it exists.
    const hasService = service !== null
    useEffect(() => {
        if (!hasService) return
        const hint = takePrimitiveHint(projectId, serviceId)
        if (!hint) return
        apply((state) => {
            const first = state.services.find((entry) => entry.serviceId === serviceId)?.components[0]
            return first && first.primitive !== hint ? updateComponent(state, serviceId, first.id, { primitive: hint }) : state
        })
    }, [hasService, projectId, serviceId, apply])

    if (service) {
        return <>{children({ projectId, serviceId, service, state: topology.state, apply })}</>
    }
    if (topology.isError) {
        return <ReadError what="the components of this service" onRetry={topology.refetch} />
    }
    if (!topology.ready) {
        return (
            <div className="space-y-6">
                <SkeletonCard lines={4} />
                <SkeletonCard lines={3} />
            </div>
        )
    }
    return (
        <EmptyState
            title="This service has no topology to show"
            hint={
                isLocalService(serviceId)
                    ? 'It was created in the preview and a reload cleared it. Import the compose file again to bring it back.'
                    : 'Its group no longer lists it. Go back to the group to see what is there.'
            }
            action={
                <Button asChild variant="primary">
                    <AppLink href="/groups">
                        {isLocalService(serviceId) ? 'Back to groups' : 'Back to the group'}
                    </AppLink>
                </Button>
            }
        />
    )
}

/** The header of a service that only exists in the topology store (no row in the real API). */
function LocalFrame({
    projectId,
    serviceId,
    children,
}: {
    projectId: string
    serviceId: string
    children: (context: TopologyContext) => ReactNode
}) {
    const { service } = useServiceTopology(projectId, serviceId)
    return (
        <PageFrame>
            <PageHeader
                title={service?.name ?? 'Service'}
                description="Created from a compose file in this session. No backend holds it yet, so it lives in this browser tab until a reload."
                meta={<PreviewBadge />}
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[
                            { label: 'Groups', href: '/groups' },
                            { label: service?.name ?? '…' },
                        ]}
                    />
                }
            />
            <ServiceTabs serviceId={serviceId} />
            <TopologyBody projectId={projectId} serviceId={serviceId}>
                {children}
            </TopologyBody>
        </PageFrame>
    )
}

/**
 * The frame of the ports and components pages. A real service goes through the shared
 * `ServiceFrame`; a local one (id starts with `local-`) gets its own minimal header, because the
 * real service API has no row for it.
 */
export function ServiceTopologyFrame({ children }: { children: (context: TopologyContext) => ReactNode }) {
    const { projectId, serviceId } = useServiceRoute()
    if (isLocalService(serviceId)) {
        return (
            <LocalFrame projectId={projectId} serviceId={serviceId}>
                {children}
            </LocalFrame>
        )
    }
    return (
        <ServiceFrame>
            {() => (
                <TopologyBody projectId={projectId} serviceId={serviceId}>
                    {children}
                </TopologyBody>
            )}
        </ServiceFrame>
    )
}
