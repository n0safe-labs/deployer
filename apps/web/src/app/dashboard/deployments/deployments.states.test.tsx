import '@/test-support/mocks'
import {
    asComponent, describePageStates } from '@/test-support'

import DashboardDeploymentsPageRaw from './page'

const DashboardDeploymentsPage = asComponent(DashboardDeploymentsPageRaw)


describePageStates('Deployments list', {
    page: () => <DashboardDeploymentsPage />,
    empty: { action: /create|project|deploy|service/i },
})
