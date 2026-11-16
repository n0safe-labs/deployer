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

import { NodeDetailView } from './[nodeId]/node-detail-view'
import { CapacityView } from './capacity/capacity-view'
import { DiagnosticsView } from './diagnostics/diagnostics-view'
import { NodesView } from './nodes-view'

describePageStates('Nodes list', {
    page: () => <NodesView />,
    empty: { action: /add|connect|join|node/i },
    statesHandledByBoundary:
        'the registry read suspends: page.tsx owns the fallback and the error boundary',
})

describePageStates('Nodes capacity & admissions', {
    page: () => <CapacityView />,
    empty: { action: /add|reserve|allocate|create|node/i },
    adminOnly: /edit limits|save allocation|approve/i,
    statesHandledByBoundary:
        'the fleet registry suspends: page.tsx owns the fallback and the error boundary',
})

describePageStates('Nodes diagnostics', {
    page: () => <DiagnosticsView />,
    empty: { action: /issue|look/i },
    retryIsNotRefetch: true,
    adminOnly: /issue a join token/i,
})

describePageStates('Node detail', {
    page: () => <NodeDetailView />,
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

        renderPage(<NodesView />)

        expect(screen.getByText('Drained')).toBeTruthy()
        expect(screen.getByText('Down')).toBeTruthy()
    })
})
