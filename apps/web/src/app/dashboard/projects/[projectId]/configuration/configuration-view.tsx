'use client'

import { GitBranch } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { PageSkeleton } from '@/components/dashboard'
import { useProject } from '@/domains/project/hooks'
import {
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdConfigurationSource,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { GeneralConfigCard } from '../../_components/configuration/GeneralConfigCard'
import { DeploymentRulesCard } from '../../_components/configuration/DeploymentRulesCard'
import {
    DeploymentConfigCard,
    ResourceConfigCard,
    SecurityConfigCard,
} from '../../_components/configuration/ProjectConfigSections'
import { InlineError } from '../../_components/workload/WorkloadStates'
import { ProjectContractsCard } from '../_components/project-contracts-card'

/**
 * Project settings — PROJECT-LEVEL configuration only: identity, deployment
 * defaults, security, resource defaults and notifications. Environments and
 * services have their own pages.
 */
export function DashboardProjectConfigurationView() {
    const { projectId } = useParams(AuthDashboardProjectsProjectId)
    const projectQuery = useProject(projectId)

    if (projectQuery.isLoading)
        return (
            <PageSkeleton
                blocks={3}
                withStrip={false}
                header={false}
                label="Loading project settings"
            />
        )
    if (projectQuery.error) {
        return (
            <InlineError
                title="Could not load the project"
                error={projectQuery.error}
                onRetry={() => {
                    void projectQuery.refetch()
                }}
            />
        )
    }
    const project = projectQuery.data
    if (!project) {
        return (
            <InlineError
                title="Project not found"
                error={
                    new Error('The project does not exist or has been deleted.')
                }
            />
        )
    }

    return (
        <div className="space-y-6">
            {/* Notifications editor removed: preferences are persisted and read back
                (useProjectNotificationConfig) but no transport consumes them. Restore
                this card under the delivery section when a sender ships. */}
            <GeneralConfigCard projectId={projectId} project={project} />
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <GitBranch aria-hidden className="size-4" />
                        Configuration source
                    </CardTitle>
                    <CardDescription>
                        The git-backed desired state: repository source, commit
                        history, diff vs live, plan, apply and rollback.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <Button asChild variant="outline">
                        <AuthDashboardProjectsProjectIdConfigurationSource.Link
                            projectId={projectId}
                        >
                            Open configuration source
                        </AuthDashboardProjectsProjectIdConfigurationSource.Link>
                    </Button>
                </CardContent>
            </Card>
            <DeploymentConfigCard projectId={projectId} />
            <DeploymentRulesCard projectId={projectId} />
            <SecurityConfigCard projectId={projectId} />
            <ResourceConfigCard projectId={projectId} />
            <ProjectContractsCard projectId={projectId} />
        </div>
    )
}
