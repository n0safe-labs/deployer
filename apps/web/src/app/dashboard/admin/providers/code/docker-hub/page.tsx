import { AuthDashboardAdminProvidersCodeDockerHub } from '@/routes'

import { RegistriesView } from './_components/registries-view'

function RegistriesIntegrationPage() {
    return <RegistriesView />
}

export default AuthDashboardAdminProvidersCodeDockerHub.Route(
    RegistriesIntegrationPage
)
