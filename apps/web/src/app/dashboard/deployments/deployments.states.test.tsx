import '@/test-support/mocks'
import { describePageStates } from '@/test-support'

import { DeploymentsView } from './deployments-view'

describePageStates('Deployments list', {
    page: () => <DeploymentsView />,
    empty: { action: /create|project|deploy|service/i },
    statesHandledByBoundary:
        'the run window suspends: page.tsx owns the fallback and the error boundary',
})
