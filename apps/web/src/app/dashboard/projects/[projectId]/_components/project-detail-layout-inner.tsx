'use client'

import { Siren, ArrowLeft, Settings } from 'lucide-react'
import { useParams, useSelectedLayoutSegments } from 'next/navigation'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { PageHeader } from '@/components/dashboard'
import { NoAccess, isNoAccessCode } from '@/components/error'
import { useProject } from '@/domains/project/hooks'
import {
    isDefinedORPCError,
    getErrorType,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardProjects,
    AuthDashboardProjectsProjectIdConfiguration,
} from '@/routes'

import { ProjectDetailSkeleton } from './project-detail-skeleton'
import { ProjectSectionNav } from './project-section-nav'

import type { ReactNode } from 'react'

/**
 * ProjectDetailLayoutInner — client shell for the project detail layout.
 *
 * Reads URL data (useParams/useSelectedLayoutSegment) and project data via
 * React Query. Rendered inside a Suspense boundary in the server layout so
 * the dashboard shell stays in the static shell during prerendering.
 */
export function ProjectDetailLayoutInner({
    children,
}: {
    children: ReactNode
}) {
    const params = useParams<{ projectId: string }>()
    const projectId = params.projectId
    const segments = useSelectedLayoutSegments()
    const segment = segments[0] ?? null

    const {
        data: projectData,
        isLoading,
        error,
        refetch,
    } = useProject(projectId)

    // A service DETAIL page has its OWN shell (ServiceDetailLayout): breadcrumb,
    // service identity, service section nav. The project shell (header + project
    // tabs) is deliberately NOT rendered there so service-page navigation never
    // leaks into project-page tabs. The services LIST is still a project tab and
    // keeps the project header.
    if (segment === 'services' && segments.length > 1) {
        return <>{children}</>
    }

    // Determine active tab from URL segment
    const activeSection =
        segment === null
            ? 'overview'
            : segment === 'services'
              ? 'services'
              : segment === 'environments'
                ? 'environments'
                : segment === 'dependencies'
                  ? 'dependencies'
                  : segment === 'deployments'
                    ? 'deployments'
                    : segment === 'configuration'
                      ? 'configuration'
                      : segment === 'team'
                        ? 'team'
                        : segment === 'domains'
                          ? 'domains'
                          : segment === 'secrets'
                            ? 'secrets'
                            : 'overview'

    // Loading state
    if (isLoading) {
        return <ProjectDetailSkeleton />
    }

    // Error state — a forbidden/non-member URL and a missing one share one
    // surface, so the response cannot confirm that a project exists.
    if (error && isNoAccessCode(getErrorType(error))) {
        return <NoAccess />
    }

    if (error) {
        return (
            <div className="flex items-center justify-center p-12">
                <Alert variant="destructive" className="max-w-md">
                    <Siren className="size-4" />
                    <AlertTitle>Failed to load project</AlertTitle>
                    <AlertDescription>
                        {isDefinedORPCError(error)
                            ? getErrorMessage(error)
                            : 'An unexpected error occurred. Please try again.'}
                    </AlertDescription>
                    <Button
                        variant="outline"
                        size="sm"
                        className="mt-4"
                        onClick={() => void refetch()}
                    >
                        Retry
                    </Button>
                </Alert>
            </div>
        )
    }

    // Not-found state — same copy as forbidden, by design.
    if (!projectData) {
        return <NoAccess />
    }

    const projectName = projectData.name
    const projectDescription =
        'description' in projectData && projectData.description
            ? projectData.description
            : null

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex items-start gap-2">
                <AuthDashboardProjects.Link>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="mt-0.5 size-8 shrink-0"
                    >
                        <span className="sr-only">Back to projects</span>
                        <ArrowLeft className="size-4" />
                    </Button>
                </AuthDashboardProjects.Link>
                <PageHeader
                    eyebrow="Project"
                    title={projectName}
                    description={projectDescription ?? undefined}
                    actions={
                        <AuthDashboardProjectsProjectIdConfiguration.Link
                            projectId={projectId}
                        >
                            <Button variant="outline" size="sm">
                                <Settings className="mr-1 size-4" />
                                Settings
                            </Button>
                        </AuthDashboardProjectsProjectIdConfiguration.Link>
                    }
                />
            </div>

            {/* Tab Navigation */}
            <ProjectSectionNav projectId={projectId} active={activeSection} />

            {/* Tab Content */}
            {children}
        </div>
    )
}
