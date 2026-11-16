import '@/test-support/mocks'
import { asComponent, describePageStates } from '@/test-support'

import { DockerActivityView } from './activity/activity-view'
import DashboardDockerContainersPage from './containers/page'
import DashboardDockerImagesPage from './images/page'
import { DockerLogsView } from './logs/logs-view'
import { DockerNetworksView } from './networks/networks-view'
import DashboardDockerPage from './page'
import { DockerShellView } from './shell/shell-view'
import { DockerVolumesView } from './volumes/volumes-view'

describePageStates('Docker overview', {
    page: () => {
        const Page = asComponent(DashboardDockerPage)
        return <Page />
    },
    empty: { action: /all containers|projects|cluster/i },
})
describePageStates('Docker containers', {
    page: () => {
        const Page = asComponent(DashboardDockerContainersPage)
        return <Page />
    },
    empty: { action: /create|run|new/i },
})
describePageStates('Docker images', {
    page: () => {
        const Page = asComponent(DashboardDockerImagesPage)
        return <Page />
    },
    empty: { action: /pull|create|run|deploy/i },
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
