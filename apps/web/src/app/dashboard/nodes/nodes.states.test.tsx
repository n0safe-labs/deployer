import '@/test-support/mocks'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import {
    describePageStates,
    renderPage,
    resetScenario,
    scenario,
} from '@/test-support'
import { NODE_A } from '@/test-support/fixtures/fleet'

import DashboardNodeDetailPage from './[nodeId]/page'
import NodesCapacityPage from './capacity/page'
import NodesDiagnosticsPage from './diagnostics/page'
import DashboardNodesPage from './page'

describePageStates('Nodes list', {
    page: () => <DashboardNodesPage />,
    empty: { action: /add|connect|join|node/i },
})

describePageStates('Nodes capacity & admissions', {
    page: () => <NodesCapacityPage />,
    empty: { action: /add|reserve|allocate|create|node/i },
    adminOnly: /edit limits|save allocation|approve/i,
})

describePageStates('Nodes diagnostics', {
    page: () => <NodesDiagnosticsPage />,
    empty: { action: /issue|look/i },
    retryIsNotRefetch: true,
    adminOnly: /issue a join token/i,
})

describePageStates('Node detail', {
    page: () => <DashboardNodeDetailPage />,
    params: { nodeId: NODE_A },
    empty: { action: /all nodes/i },
})

describe('Node engine state', () => {
    afterEach(() => {
        cleanup()
        resetScenario()
    })

    it('renders engine Down and Drained, not the registry status', () => {
        resetScenario()
        scenario.state = 'populated'
        scenario.data = {
            useClusterNodes: [
                {
                    nodeId: 'swarm-b',
                    hostname: 'bravo',
                    swarmRole: 'worker',
                    availability: 'drain',
                    state: 'active',
                },
                {
                    nodeId: 'swarm-c',
                    hostname: 'charlie',
                    swarmRole: 'worker',
                    availability: 'active',
                    state: 'down',
                },
            ],
        }

        renderPage(<DashboardNodesPage />)

        expect(screen.getByText('Drained')).toBeTruthy()
        expect(screen.getByText('Down')).toBeTruthy()
    })
})
