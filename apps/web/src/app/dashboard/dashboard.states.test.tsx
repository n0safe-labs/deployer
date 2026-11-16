import '@/test-support/mocks'
import { describePageStates } from '@/test-support'

import { DashboardOverviewView } from './dashboard-view'

describePageStates('Dashboard command center', {
    page: () => <DashboardOverviewView />,
    empty: { action: /add|connect|deploy|create|join|go to nodes/i },
})
