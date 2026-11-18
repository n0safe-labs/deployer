'use client'

import { useParams, useSelectedLayoutSegment } from 'next/navigation'

import type { DeploymentStatus } from '@deployer/contracts-common'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageBody } from '@/components/dashboard/PageBody'
import { PageFrame } from '@/components/dashboard/PageFrame'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import { hasNoAccess } from '@/components/error/no-access-state'
import { useProject, useProjectEnvironments } from '@/domains/project/hooks'
import { useUser } from '@/domains/user/hooks'
import { useCan } from '@/lib/access/permissions'
import {
    getErrorMessage,
    getErrorType,
    isDefinedORPCError,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardProjects } from '@/routes'

import { ProjectDetailSkeleton } from './project-detail-skeleton'
import { ProjectSectionNav } from './project-section-nav'

import type { ReactNode } from 'react'

/**
 * ProjectDetailLayoutInner — the project shell.
 *
 * One identity, one tab strip, on every URL below the project: overview, the
 * environment pages, settings, and the service subtree (which used to render
 * bare, with no project name and no way back — `D5`). The view below the strip is
 * the route's own; the shell owns nothing but the fact line and the tabs.
 *
 * Budget: two standalone reads here (the project, its environments) and one
 * single-row owner lookup, gated on `user:get`. The project read is prefetched by
 * every project page, so on a cold load it paints from the hydrated cache.
 */
export function ProjectDetailLayoutInner({
    children,
}: {
    children: ReactNode
}) {
    const params = useParams<{ projectId: string }>()
    const projectId = params.projectId
    const segment = useSelectedLayoutSegment()

    const projectQuery = useProject(projectId)
    const environmentsQuery = useProjectEnvironments(projectId)
    const canReadUser = useCan('user:get')
    const ownerQuery = useUser(
        canReadUser ? (projectQuery.data?.ownerId ?? '') : ''
    )

    if (projectQuery.isLoading) return <ProjectDetailSkeleton />

    // A forbidden and a missing project share one surface, so the response can
    // never confirm that a project exists.
    if (hasNoAccess(projectQuery.error)) {
        return (
            <PageBody width="standard" className="py-16">
                <EmptyState
                    title="This project is not available"
                    reason="It does not exist, or your account cannot see it. An owner can grant access."
                    action={{
                        label: 'Back to projects',
                        href: AuthDashboardProjects(),
                    }}
                />
            </PageBody>
        )
    }

    if (projectQuery.error) {
        return (
            <PageBody width="standard" className="py-16">
                <PageError
                    title="Could not load this project"
                    message={
                        isDefinedORPCError(projectQuery.error)
                            ? getErrorMessage(projectQuery.error)
                            : 'The project read failed. Nothing on this page is current yet.'
                    }
                    details={
                        isDefinedORPCError(projectQuery.error)
                            ? undefined
                            : (getErrorType(projectQuery.error) ?? undefined)
                    }
                    onRetry={() => {
                        void projectQuery.refetch()
                    }}
                />
            </PageBody>
        )
    }

    const project = projectQuery.data
    if (!project) {
        return (
            <PageBody width="standard" className="py-16">
                <EmptyState
                    title="This project is not available"
                    reason="It no longer exists. It may have been deleted."
                    action={{
                        label: 'Back to projects',
                        href: AuthDashboardProjects(),
                    }}
                />
            </PageBody>
        )
    }

    const environments = environmentsQuery.data?.environments ?? []
    const ownerLabel = ownerQuery.data?.name.trim() ?? ''
    const ownerName = ownerLabel === '' ? null : ownerLabel

    return (
        <PageFrame
            template="detail"
            eyebrow="Project"
            title={project.name}
            description={
                <ProjectFacts
                    ownerName={ownerName}
                    serviceCount={project._count.services}
                    environments={
                        environmentsQuery.isSuccess
                            ? environments.map((environment) => ({
                                  name: environment.name,
                                  paused: !environment.isActive,
                              }))
                            : null
                    }
                    latestDeployment={project.latestDeployment}
                />
            }
        >
            <ProjectSectionNav projectId={projectId} active={segment} />
            {children}
        </PageFrame>
    )
}

/**
 * One evidence sentence under the title: who owns it, where it deploys, how many
 * services it has, and how old its newest run is. A segment whose read has not
 * answered is omitted rather than printed as `0` — the fact line never asserts a
 * count it does not hold.
 */
function ProjectFacts({
    ownerName,
    serviceCount,
    environments,
    latestDeployment,
}: {
    ownerName: string | null
    serviceCount: number
    environments: readonly { name: string; paused: boolean }[] | null
    latestDeployment: {
        status: DeploymentStatus
        createdAt: string
    } | null
}) {
    const parts: ReactNode[] = []

    if (ownerName !== null) {
        parts.push(<span key="owner">owner {ownerName}</span>)
    }

    if (environments !== null && environments.length > 0) {
        const shown = environments.slice(0, 3)
        const rest = environments.length - shown.length
        parts.push(
            <span key="envs">
                {shown.map((environment, index) => (
                    <span key={environment.name}>
                        {index > 0 ? ', ' : null}
                        {environment.name}
                        {environment.paused ? ' (paused)' : null}
                    </span>
                ))}
                {rest > 0 ? ` +${String(rest)}` : null}
            </span>
        )
    }

    parts.push(
        <span key="services">
            {serviceCount} {serviceCount === 1 ? 'service' : 'services'}
        </span>
    )

    parts.push(
        <span key="last-run" className="inline-flex items-center gap-1.5">
            {latestDeployment === null ? (
                'never deployed'
            ) : (
                <>
                    last run
                    <Status
                        model="deployment"
                        value={latestDeployment.status}
                        form="inline"
                        size="sm"
                    />
                    <Time iso={latestDeployment.createdAt} />
                </>
            )}
        </span>
    )

    return (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {parts.map((part, index) => (
                <span key={index} className="inline-flex items-center gap-2">
                    {index > 0 ? (
                        <span aria-hidden className="text-border">
                            ·
                        </span>
                    ) : null}
                    {part}
                </span>
            ))}
        </span>
    )
}
