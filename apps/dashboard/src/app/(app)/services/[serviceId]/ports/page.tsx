'use client'

import { ServiceFrame } from '../_components/service-frame'
import { ServicePortsView } from '@/domains/topology/components/ports-view'

/** The ports a service declares and the ports its running containers report. */
export default function ServicePortsPage() {
    return <ServiceFrame>{({ id }) => <ServicePortsView serviceId={id} />}</ServiceFrame>
}
