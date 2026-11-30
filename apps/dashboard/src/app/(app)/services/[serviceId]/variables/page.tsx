'use client'

import { useServiceRoute } from '../_components/params'

import { ServiceFrame } from '../_components/service-frame'
import { VariablesView } from '../_components/variables-view'

export default function ServiceVariablesPage() {
    const { serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {() => (
                <VariablesView serviceId={serviceId} />
            )}
        </ServiceFrame>
    )
}
