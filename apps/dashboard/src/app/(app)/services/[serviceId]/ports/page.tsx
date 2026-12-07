'use client'

import { ServicePortsView } from '@/domains/topology/components/ports-view'

import { ServiceFrame } from '../_components/service-frame'

/** The ports a service declares and the ports its running containers report. */
export default function ServicePortsPage() {
    return (
        <ServiceFrame>
            {({ id }) => <ServicePortsView serviceId={id} />}
        </ServiceFrame>
    )
}
