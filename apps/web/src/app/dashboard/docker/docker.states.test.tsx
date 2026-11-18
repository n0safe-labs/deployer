import '@/test-support/mocks'
import { describePageStates } from '@/test-support'

import { DockerActivityView } from './activity/activity-view'
import { ContainersView } from './containers/containers-view'
import { DockerView } from './docker-view'
import { ImagesView } from './images/images-view'
import { DockerLogsView } from './logs/logs-view'
import { DockerStorageView } from './storage/storage-view'

describePageStates('Docker overview', {
    page: () => <DockerView />,
    empty: { action: /all containers|projects|cluster/i },
    statesHandledByBoundary:
        'the container list suspends: page.tsx owns the fallback and the error boundary',
})
describePageStates('Docker containers', {
    page: () => <ContainersView />,
    empty: { action: /refresh/i },
})
describePageStates('Docker images', {
    page: () => <ImagesView />,
    empty: { action: /refresh/i },
    statesHandledByBoundary:
        'the image inventory suspends: page.tsx owns the fallback and the error boundary',
})
describePageStates('Docker storage', {
    page: () => <DockerStorageView />,
    empty: { action: /refresh|export/i },
})
describePageStates('Docker logs', {
    page: () => <DockerLogsView />,
    empty: { action: /containers|deploy|projects/i },
})
describePageStates('Docker activity', {
    page: () => <DockerActivityView />,
    empty: { action: /.+/ },
})
