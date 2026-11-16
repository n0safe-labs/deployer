import '@/test-support/mocks'
import { asComponent, describePageStates } from '@/test-support'

import AnalyticsPageRaw from './page'

const AnalyticsPage = asComponent(AnalyticsPageRaw)

describePageStates('Analytics', {
    page: () => <AnalyticsPage />,
    empty: { action: /deploy|project|service|create/i },
})
