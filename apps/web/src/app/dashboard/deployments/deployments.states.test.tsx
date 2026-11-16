import '@/test-support/mocks'
import { describePageStates } from '@/test-support'

import { DeploymentsView } from './deployments-view'

describePageStates('Deployments list', {
    page: () => <DeploymentsView />,
    empty: { action: /create|project|deploy|service/i },
})
