import { page } from '@/lib/server/loader'
import { AuthDashboardDockerContainers } from '@/routes'

import { DockerPageSkeleton } from '../_components/docker-loading-states'

import { ContainersView } from './containers-view'

/**
 * Docker containers — the list is a client live store reconciled straight from
 * the engine endpoint (not a TanStack query), and the runtime event stream is an
 * SSE observable, so this page has nothing to prefetch. It is still split into a
 * server `page.tsx` + client view so the route stays one boundary.
 */

export default AuthDashboardDockerContainers.Route(
    page<typeof AuthDashboardDockerContainers.$Infer.Props>(
        {
            // The live store reconciles from the engine stream; the shell still
            // reserves the list's shape so the page does not pop in.
            fallback: (
                <DockerPageSkeleton columns={5} label="Loading containers…" />
            ),
        },
        () => <ContainersView />
    )
)
