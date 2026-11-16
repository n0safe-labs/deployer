import { page } from '@/lib/server/loader'
import { AuthDashboardNodesDiagnostics } from '@/routes'

import { DiagnosticsView } from './diagnostics-view'

/**
 * Control-mesh diagnostics — nodes, replicas and decisions all come from the
 * live mesh stream (SSE) and the two cards are mutations, so there is no
 * TanStack query to prefetch. Split only to keep the route a server entry.
 */

export default AuthDashboardNodesDiagnostics.Route(
    page<typeof AuthDashboardNodesDiagnostics.$Infer.Props>(
        {},
        () => <DiagnosticsView />
    )
)
