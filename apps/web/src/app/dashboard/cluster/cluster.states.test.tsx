import '@/test-support/mocks'

import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { ClusterNodeInventoryRow } from '@deployer/fleet-contracts'

import {
    asComponent,
    describePageStates,
    renderPage,
    resetScenario,
    scenario,
} from '@/test-support'
import { clusterNodes } from '@/test-support/fixtures/platform'

import { ClusterNodesTable } from './_components/cluster-nodes-table'
import DashboardClusterPage from './page'

describePageStates('Cluster', {
    page: () => {
        const Page = asComponent(DashboardClusterPage)
        return <Page />
    },
    empty: { action: /add|join|connect|node|swarm/i },
    adminOnly: /apply changes/i,
})

describe('Cluster node role controls', () => {
    afterEach(() => {
        cleanup()
        resetScenario()
    })

    function ingressSwitches() {
        return renderPage(
            <ClusterNodesTable
                nodes={clusterNodes as unknown as ClusterNodeInventoryRow[]}
            />
        )
    }

    it('are enabled for a platform administrator', () => {
        scenario.role = 'admin'
        ingressSwitches()
        expect(screen.getAllByRole('switch')[0]).toBeEnabled()
    })

    it('are disabled for a non-admin, with the reason shown', () => {
        scenario.role = 'viewer'
        ingressSwitches()
        expect(screen.getAllByRole('switch')[0]).toBeDisabled()
        expect(screen.getByText(/read-only/i)).toBeDefined()
    })
})
