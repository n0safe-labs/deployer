import '@/test-support/mocks'
import { describePageStates } from '@/test-support'
import { PROJECT_ID } from '@/test-support/fixtures/projects'

import { ProjectDeploymentsView } from './[projectId]/deployments/deployments-view'
import { ProjectDomainsView } from './[projectId]/domains/domains-view'
import { DashboardProjectEnvironmentsView } from './[projectId]/environments/environments-view'
import { DashboardProjectOverviewView } from './[projectId]/overview-view'
import { DashboardProjectServicesView } from './[projectId]/services/services-view'
import { ProjectTeamView } from './[projectId]/team/team-view'
import { DashboardProjectsView } from './projects-view'

const params = { projectId: PROJECT_ID }

describePageStates('Projects list', {
    page: () => <DashboardProjectsView />,
    empty: { action: /create your first project|new project/i },
    statesHandledByBoundary:
        'the project list suspends: page.tsx owns the fallback and the error boundary',
})

describePageStates('Project overview', {
    page: () => <DashboardProjectOverviewView />,
    params,
    empty: { action: /create a service|open services/i },
    variants: [
        {
            name: 'project not found',
            hooks: {},
            data: { useProject: undefined },
            expect: 'error',
            noRetry: 'a missing project has nothing to retry',
        },
    ],
})

describePageStates('Project deployments', {
    page: () => <ProjectDeploymentsView />,
    params,
    empty: { action: /deploy|service|trigger|create/i },
})

describePageStates('Project services', {
    page: () => <DashboardProjectServicesView />,
    params,
    empty: { action: /create|add|new service/i },
})

describePageStates('Project environments', {
    page: () => <DashboardProjectEnvironmentsView />,
    params,
    empty: { action: /create|add|new environment/i },
})

describePageStates('Project team', {
    page: () => <ProjectTeamView />,
    params,
    empty: { action: /add member/i },
})

describePageStates('Project domains', {
    page: () => <ProjectDomainsView />,
    params,
    empty: { action: /add domain/i },
})
