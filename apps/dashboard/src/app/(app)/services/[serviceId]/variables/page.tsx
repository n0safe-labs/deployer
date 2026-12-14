'use client'

import { EnvironmentMatrixPanel } from '@/domains/environments/matrix/components/environment-matrix-panel'
import { useServiceEnvironments } from '@/domains/services/hooks'

import { useServiceRoute } from '../_components/params'
import { ServiceFrame } from '../_components/service-frame'
import { VariablesView } from '../_components/variables-view'

export default function ServiceVariablesPage() {
    const { projectId, serviceId } = useServiceRoute()
    const environments = useServiceEnvironments(serviceId, {
        enabled: projectId !== '',
    })
    return (
        <ServiceFrame>
            {() => (
                <>
                    <VariablesView serviceId={serviceId} />
                    {projectId !== '' ? (
                        <EnvironmentMatrixPanel
                            projectId={projectId}
                            environments={environments.data?.environments ?? []}
                        />
                    ) : null}
                </>
            )}
        </ServiceFrame>
    )
}
