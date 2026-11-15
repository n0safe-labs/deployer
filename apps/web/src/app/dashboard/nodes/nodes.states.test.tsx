import '@/test-support/mocks'
import { describePageStates } from '@/test-support'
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
