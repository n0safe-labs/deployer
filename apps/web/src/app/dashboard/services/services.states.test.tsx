import '@/test-support/mocks'
import { describePageStates } from '@/test-support'

import { ServicesView } from './services-view'

describePageStates('Services list', {
    page: () => <ServicesView />,
    empty: { action: /create|project|add|new/i },
})
