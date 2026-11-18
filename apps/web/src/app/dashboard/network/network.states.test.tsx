import '@/test-support/mocks'
import { describePageStates } from '@/test-support'

import { NetworkDnsView } from './dns/dns-view'
import { NetworkOverviewView } from './network-view'

describePageStates('Network overview', {
    page: () => <NetworkOverviewView />,
    empty: { action: /ingress|mesh|enable|open|set up|configure|record/i },
})

describePageStates('Network DNS', {
    page: () => <NetworkDnsView />,
    empty: { action: /provider|configure|connect|add/i },
})

