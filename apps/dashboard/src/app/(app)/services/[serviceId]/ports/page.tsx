'use client'

import { PreviewNote } from '@/mocks/preview-note'
import { DetectPanel, InternalAddress, ProcessesPanel } from '@/domains/topology/components/ports-links-index'
import { ServiceTopologyFrame } from '@/domains/topology/components/service-topology-frame'
import { BindingsPanel } from '@/domains/tree/components/network/bindings-panel'
import { NetworkFindings } from '@/domains/tree/components/network/network-findings'
import { PortsPanel } from '@/domains/tree/components/network/ports-panel'

/** Processes, ports and how this service is reached and reaches others. */
export default function ServicePortsPage() {
    return (
        <ServiceTopologyFrame>
            {({ service, state, apply }) => (
                <>
                    <PreviewNote what="Processes and port detection" />
                    <InternalAddress service={service} />
                    <NetworkFindings serviceId={service.serviceId} />
                    <PortsPanel serviceId={service.serviceId} />
                    <BindingsPanel serviceId={service.serviceId} />
                    <ProcessesPanel service={service} apply={apply} />
                    <DetectPanel service={service} apply={apply} />
                </>
            )}
        </ServiceTopologyFrame>
    )
}
