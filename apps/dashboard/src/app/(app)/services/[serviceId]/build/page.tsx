'use client'

import { useServiceRoute } from '../_components/params'
import { ServiceFrame } from '../_components/service-frame'

import { BuildView } from './_components/build-view'

export default function ServiceBuildPage() {
    const { serviceId } = useServiceRoute()
    return (
        <ServiceFrame>{() => <BuildView serviceId={serviceId} />}</ServiceFrame>
    )
}
