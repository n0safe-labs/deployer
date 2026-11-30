'use client'

import { useServiceRoute } from '../_components/params'

import { ServiceFrame } from '../_components/service-frame'

import { RuntimeView } from './_components/runtime-view'

export default function ServiceRuntimePage() {
    const { serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {() => <RuntimeView serviceId={serviceId} />}
        </ServiceFrame>
    )
}
