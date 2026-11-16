import { redirect } from 'next/navigation'

import {
    AuthDashboardProjectsProjectIdServicesServiceIdConfiguration,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral,
} from '@/routes'

/**
 * `/configuration` has no content of its own: the service's identity lives on
 * Configuration → General (which also covers resources and retention). The
 * Configuration tab lands there so the same fields are never editable in two
 * places.
 */
function DashboardServiceConfigurationIndexPage({
    params,
}: {
    params: { projectId: string; serviceId: string }
}) {
    redirect(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral({
            projectId: params.projectId,
            serviceId: params.serviceId,
        })
    )
    return null
}

export default AuthDashboardProjectsProjectIdServicesServiceIdConfiguration.Route(
    DashboardServiceConfigurationIndexPage
)
