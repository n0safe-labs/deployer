import { pageMetadata } from '@/lib/page-metadata'
import { page } from '@/lib/server/loader'
import { AuthDashboardDockerContainersContainerId } from '@/routes'

import { DockerPageSkeleton } from '../../_components/docker-loading-states'

import { ContainerDetailView } from './container-detail-view'

/**
 * Container workspace — one route, five tabs (`?tab=`). The container itself is
 * read from the live store (SSE-reconciled) and its inspect record from the
 * engine, so there is nothing to prefetch here: both reads belong to the
 * request and the stream, not to the static shell.
 */
export const metadata = pageMetadata(
    'Container',
    'One container: state, output, shell, files and inspect record'
)

export default AuthDashboardDockerContainersContainerId.Route(
    page<typeof AuthDashboardDockerContainersContainerId.$Infer.Props>(
        {
            fallback: (
                <DockerPageSkeleton
                    columns={3}
                    label="Loading container…"
                />
            ),
        },
        () => <ContainerDetailView />
    )
)
