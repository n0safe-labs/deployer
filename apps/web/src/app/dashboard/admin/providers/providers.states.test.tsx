import '@/test-support/mocks'
import { asComponent, describePageStates } from '@/test-support'

import IntegrationsPageRaw from './page'

const IntegrationsPage = asComponent(IntegrationsPageRaw)

describePageStates('Admin providers hub', {
    page: () => <IntegrationsPage />,
    empty: { action: /connect/i },
})
