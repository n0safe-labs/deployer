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
import { NodesView } from './nodes-view'

describePageStates('Nodes list', {
    page: () => <NodesView />,
    empty: { action: /add|connect|join|node/i },
    // Adding a node reveals a swarm credential (`cluster:join-token:reveal`),
    // which only the platform-danger bundle grants.
    role: 'superAdmin',
    statesHandledByBoundary:
        'the registry read suspends: page.tsx owns the fallback and the error boundary',
})

describePageStates('Node detail', {
    page: () => <NodeDetailView />,
    params: { nodeId: NODE_A },
    empty: { action: /all nodes/i },
})

describe('Node state vocabulary', () => {
    afterEach(() => {
        cleanup()
        resetScenario()
    })

    it('renders scheduling words and keeps pause apart from drain', () => {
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
                    nodeId: 'swarm-a',
                    hostname: 'alpha',
                    swarmRole: 'manager',
                    availability: 'pause',
                    state: 'active',
                },
            ],
        }

        renderPage(<NodesView />)

        // One chip and one cell per state; a paused node never says Drained.
        expect(screen.getAllByText('Drained').length).toBeGreaterThanOrEqual(2)
        expect(screen.getByText('Paused')).toBeTruthy()
    })

    it('reads a node whose engine is down as Offline, not a raw registry badge', () => {
        resetScenario()
        scenario.state = 'populated'
        scenario.data = {
            useClusterNodes: [
                {
                    nodeId: 'swarm-b',
                    hostname: 'bravo',
                    swarmRole: 'worker',
                    availability: 'active',
                    state: 'down',
                },
            ],
        }

        renderPage(<NodesView />)

        expect(screen.getAllByText('Offline').length).toBeGreaterThan(0)
    })
})
