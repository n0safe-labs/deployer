'use client'

import { useMemo } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageFrame } from '@/components/dashboard/PageFrame'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import { useDeploymentList } from '@/domains/deployment/hooks'
import {
    useProject,
    useProjectEnvironment,
} from '@/domains/project/hooks'
import { useCan } from '@/lib/access/permissions'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardProjectsProjectIdEnvironments,
    AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId,
} from '@/routes'
import { useParams, usePush } from '@/routes/hooks'

import { EnvironmentKindChip } from '../_components/kind-chip'
import { lastDeployFor } from '../_utils/environments-model'

import { DangerSection } from './_sections/danger-section'
import { DeploymentSection } from './_sections/deployment-section'
import { IdentitySection } from './_sections/identity-section'
import { RulesSection } from './_sections/rules-section'
import { ServicesSection } from './_sections/services-section'
import { VariablesSection } from './_sections/variables-section'

const ANCHORS = [
    { id: 'identity', label: 'Identity' },
    { id: 'rules', label: 'Rules' },
    { id: 'variables', label: 'Variables' },
    { id: 'services', label: 'Services' },
    { id: 'deployment', label: 'Deployment' },
    { id: 'danger', label: 'Danger' },
] as const

/**
 * One environment — the editor (`wave-3/REWORK §4.9`).
 *
 * Every section writes what it shows: identity, rules, variables, service
 * membership, the deploy switches, and deletion. There is no second surface
 * that edits any of them.
 */
export function DashboardProjectEnvironmentView() {
    const { projectId, environmentId } = useParams(
        AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId
    )
    const back = usePush(AuthDashboardProjectsProjectIdEnvironments)

    const projectQuery = useProject(projectId)
    const envQuery = useProjectEnvironment(projectId, environmentId)
    const environment = envQuery.data

    const deploymentsQuery = useDeploymentList({
        query: {
            filter: {
                projectId: { operator: 'eq' as const, value: projectId },
            },
            limit: 20,
            offset: 0,
        },
    })

    const canWrite = useCan('project:write')
    const canDelete = useCan('project:delete')

    const lastDeploy = useMemo(
        () =>
            environment
                ? lastDeployFor(environment, deploymentsQuery.data?.data ?? [])
                : null,
        [environment, deploymentsQuery.data]
    )

    const title = environment?.name ?? 'Environment'
    const projectName = projectQuery.data?.name ?? 'Project'
    const failure = envQuery.error ?? projectQuery.error

    return (
        <PageFrame
            template="detail"
            eyebrow={projectName}
            title={title}
            chips={
                environment
                    ? [
                          <EnvironmentKindChip
                              key="kind"
                              kind={environment.kind}
                          />,
                          <Status
                              key="status"
                              model="environment"
                              value={
                                  environment.isActive
                                      ? environment.status
                                      : 'paused'
                              }
                              size="sm"
                          />,
                      ]
                    : undefined
            }
            description={
                environment
                    ? (environment.description ??
                      `No description. Deployments are ${environment.isActive ? 'allowed' : 'paused'} here.`)
                    : undefined
            }
            actions={
                <AuthDashboardProjectsProjectIdEnvironments.Link
                    projectId={projectId}
                    className="text-sm underline-offset-4 hover:underline"
                >
                    All environments
                </AuthDashboardProjectsProjectIdEnvironments.Link>
            }
        >
            {envQuery.isLoading ? (
                <DeferredLoading busy shape="detail" rows={4} />
            ) : failure ? (
                <PageError
                    title="Could not load the environment"
                    message={
                        isDefinedORPCError(failure)
                            ? getErrorMessage(failure)
                            : UNKNOWN_ORPC_ERROR_MESSAGE
                    }
                    onRetry={() => {
                        void envQuery.refetch()
                        void projectQuery.refetch()
                    }}
                    secondaryAction={
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                                back({ projectId })
                            }}
                        >
                            Back to environments
                        </Button>
                    }
                />
            ) : !environment ? (
                <PageError
                    title="Environment not found"
                    message="This environment does not exist in this project, or it was deleted."
                    secondaryAction={
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                                back({ projectId })
                            }}
                        >
                            Back to environments
                        </Button>
                    }
                />
            ) : (
                <div className="space-y-6">
                    <nav
                        aria-label="Environment sections"
                        className="flex gap-3 overflow-x-auto border-b pb-2 text-sm"
                    >
                        {ANCHORS.map((anchor) => (
                            <a
                                key={anchor.id}
                                href={`#${anchor.id}`}
                                className="text-muted-foreground hover:text-foreground whitespace-nowrap underline-offset-4 hover:underline"
                            >
                                {anchor.label}
                            </a>
                        ))}
                        <span className="text-muted-foreground ml-auto whitespace-nowrap text-xs">
                            Updated <Time iso={environment.updatedAt} />
                        </span>
                    </nav>

                    <IdentitySection
                        projectId={projectId}
                        environment={environment}
                        canWrite={canWrite}
                    />
                    <RulesSection
                        projectId={projectId}
                        environment={environment}
                        canWrite={canWrite}
                    />
                    <VariablesSection
                        projectId={projectId}
                        environmentId={environment.id}
                        canWrite={canWrite}
                    />
                    <ServicesSection
                        projectId={projectId}
                        projectName={projectName}
                        environment={environment}
                        canWrite={canWrite}
                    />
                    <DeploymentSection
                        projectId={projectId}
                        environment={environment}
                        lastDeploy={lastDeploy}
                        canWrite={canWrite}
                    />
                    <DangerSection
                        projectId={projectId}
                        environment={environment}
                        canDelete={canDelete}
                        onDeleted={() => {
                            back({ projectId })
                        }}
                    />
                </div>
            )}
        </PageFrame>
    )
}
