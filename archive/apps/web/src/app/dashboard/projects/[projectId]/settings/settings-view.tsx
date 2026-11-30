'use client'

import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageBody } from '@/components/dashboard/PageBody'
import { PageError } from '@/components/dashboard/PageStates'
import { useProject } from '@/domains/project/hooks'
import { AuthDashboardProjectsProjectIdSettings } from '@/routes'
import { useParams, useSearchParams } from '@/routes/hooks'

import { AccessSection } from './_components/access-section'
import { DangerSection } from './_components/danger-section'
import { DomainsSection } from './_components/domains-section'
import { GeneralSection } from './_components/general-section'
import { SettingsNav } from './_components/settings-nav'

/**
 * Project settings — the four jobs on one address.
 *
 * The project shell above owns the `h1` (the project name) and the section
 * tabs; this route owns the in-page nav, the 880 measure and the body. A
 * `?section=` that the enum does not know is `general`, not a 404.
 *
 * Each section reads exactly what it renders: general reads the four config
 * surfaces, domains the domain list and its service bindings, access the
 * collaborators, danger the project's own counts.
 */
export function DashboardProjectSettingsView() {
    const { projectId } = useParams(AuthDashboardProjectsProjectIdSettings)
    const search = useSearchParams(AuthDashboardProjectsProjectIdSettings)
    const section = search.section
    const projectQuery = useProject(projectId)

    if (projectQuery.isLoading) {
        return (
            <PageBody width="form">
                <DeferredLoading busy shape="form" rows={5} />
            </PageBody>
        )
    }

    if (projectQuery.error) {
        return (
            <PageBody width="form">
                <PageError
                    title="Could not load the project"
                    message="The project was not read, so none of its settings can be shown. Try again — nothing was changed."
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
            <PageBody width="form">
                <PageError
                    title="Project not found"
                    message="This project does not exist, was deleted, or you no longer have access to it."
                />
            </PageBody>
        )
    }

    return (
        <PageBody width="form">
            <div className="gap-6 md:grid md:grid-cols-[10rem_minmax(0,1fr)] md:gap-8">
                <SettingsNav projectId={projectId} active={section} />
                <div className="min-w-0">
                    {section === 'general' ? (
                        <GeneralSection projectId={projectId} />
                    ) : section === 'domains' ? (
                        <DomainsSection projectId={projectId} project={project} />
                    ) : section === 'access' ? (
                        <AccessSection projectId={projectId} project={project} />
                    ) : (
                        <DangerSection projectId={projectId} project={project} />
                    )}
                </div>
            </div>
        </PageBody>
    )
}
