import '@/test-support/mocks'
import { asComponent, describePageStates } from '@/test-support'
import { emptyIngress } from '@/test-support/fixtures/platform'

import { NetworkDnsView } from './dns/dns-view'
import NetworkDomainsPage from './domains/page'
import { NetworkIngressView } from './ingress/ingress-view'
import { NetworkMeshView } from './mesh/mesh-view'
import { NetworkOverviewView } from './network-view'

describePageStates('Network overview', {
    page: () => <NetworkOverviewView />,
    empty: { action: /ingress|mesh|enable|open|set up|configure/i },
})

describePageStates('Network ingress & edge', {
    page: () => <NetworkIngressView />,
    empty: { action: /turn on|enable|set up|configure|add|choose/i },
    adminOnly: /enable|save|set up|choose|apply|change|tear/i,
})

describePageStates('Network mesh', {
    page: () => <NetworkMeshView />,
    empty: { action: /settings|join|connect|add|invite/i },
    variants: [
        {
            name: 'mesh agent unreachable',
            hooks: {},
            data: {
                useIngress: {
                    ...emptyIngress,
                    mesh: {
                        ...emptyIngress.mesh,
                        available: false,
                        lastError: 'socket closed',
                    },
                },
            },
            expect: 'error',
        },
    ],
    adminOnly: /revoke|remove/i,
})

describePageStates('Network DNS', {
    page: () => <NetworkDnsView />,
    empty: { action: /provider|configure|connect|add/i },
})

describePageStates('Network domains', {
    page: () => {
        const Page = asComponent(NetworkDomainsPage)
        return <Page />
    },
    empty: { action: /create.*project|new project/i },
    variants: [
        {
            name: 'projects exist, no domains',
            hooks: { useProjectDomainsForProjects: 'empty' },
            expect: 'empty',
            empty: { action: /add domain/i },
        },
        {
            name: 'projects exist, domains query fails',
            hooks: { useProjectDomainsForProjects: 'error' },
            expect: 'error',
        },
        {
            name: 'projects exist, domains loading',
            hooks: { useProjectDomainsForProjects: 'loading' },
            expect: 'loading',
        },
    ],
})
