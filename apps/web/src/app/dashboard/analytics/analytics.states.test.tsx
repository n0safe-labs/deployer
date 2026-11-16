import '@/test-support/mocks'
import { describePageStates } from '@/test-support'

import { AnalyticsView } from './analytics-view'

describePageStates('Analytics', {
    page: () => <AnalyticsView />,
    empty: { action: /deploy|project|service|create/i },
})
