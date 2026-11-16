import '@/test-support/mocks'
import { describePageStates } from '@/test-support'

import { DockerActivityView } from './activity/activity-view'
import { ContainersView } from './containers/containers-view'
import { DockerView } from './docker-view'
import { ImagesView } from './images/images-view'
import { DockerLogsView } from './logs/logs-view'
import { DockerNetworksView } from './networks/networks-view'
import { DockerShellView } from './shell/shell-view'
import { DockerVolumesView } from './volumes/volumes-view'

describePageStates('Docker overview', {
    page: () => <DockerView />,
    empty: { action: /all containers|projects|cluster/i },
    statesHandledByBoundary:
        'the container list suspends: page.tsx owns the fallback and the error boundary',
})
describePageStates('Docker containers', {
    page: () => <ContainersView />,
    empty: { action: /create|run|new/i },
})
describePageStates('Docker images', {
    page: () => <ImagesView />,
    empty: { action: /pull|create|run|deploy/i },
    statesHandledByBoundary:
        'the image inventory suspends: page.tsx owns the fallback and the error boundary',
})
describePageStates('Docker networks', {
    page: () => <DockerNetworksView />,
    empty: { action: /refresh|create/i },
})
describePageStates('Docker volumes', {
    page: () => <DockerVolumesView />,
    empty: { action: /refresh|create/i },
})
describePageStates('Docker logs', {
    page: () => <DockerLogsView />,
    empty: { action: /containers|deploy|projects/i },
})
describePageStates('Docker activity', {
    page: () => <DockerActivityView />,
    empty: { action: /.+/ },
})
describePageStates('Docker shell', {
    page: () => <DockerShellView />,
    empty: { action: /containers|deploy|projects/i },
})
