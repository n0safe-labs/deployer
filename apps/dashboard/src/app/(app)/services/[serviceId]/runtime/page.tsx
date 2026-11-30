'use client'

import { useServiceRoute } from '../_components/params'

import { PreviewNote } from '@/mocks/preview-note'

import { ServiceFrame } from '../_components/service-frame'

import { RuntimeView } from './_components/runtime-view'

export default function ServiceRuntimePage() {
    const { projectId, serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {() => (
                <>
                    <PreviewNote what="The scaling, resources, update strategy, placement and volumes">
                        <p>Port, replicas, CPU and memory limits and reservations, restart policy, start command and graceful shutdown are saved on the service. Autoscaling, update strategy and placement are preview only.</p>
                    </PreviewNote>
                    <RuntimeView projectId={projectId} serviceId={serviceId} />
                </>
            )}
        </ServiceFrame>
    )
}
