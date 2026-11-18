import { redirect } from 'next/navigation'

import {
    AuthDashboardProjectsProjectIdServicesServiceIdConfiguration,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral,
} from '@/routes'

/**
 * `/configuration` has no content of its own: the service's runtime settings live
 * in the Runtime section, so the Configuration tab lands there and the same
 * fields are never editable in two places.
 *
 * `?env=` is forwarded rather than dropped: the tab strip carries the scope onto
 * this route, and the section it lands on must not silently widen it back to all
 * environments.
 */
function DashboardServiceConfigurationIndexPage({
    params,
    searchParams = {},
}: {
    params: { projectId: string; serviceId: string }
    searchParams?: { env?: string }
}) {
    const href =
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral({
            projectId: params.projectId,
            serviceId: params.serviceId,
        })
    const { env } = searchParams
    redirect(
        env && env !== 'all' ? `${href}?env=${encodeURIComponent(env)}` : href
    )
    return null
}

export default AuthDashboardProjectsProjectIdServicesServiceIdConfiguration.Route(
    DashboardServiceConfigurationIndexPage
)
