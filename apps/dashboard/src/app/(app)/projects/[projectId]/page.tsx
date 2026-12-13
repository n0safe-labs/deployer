'use client'

import { useParams } from 'next/navigation'
import type { ReactNode } from 'react'

import {
    DeferredLoading,
    EmptyState,
    PageFrame,
    PageHeader,
} from '@deployer/ui/dashboard'

import { ActivityFeed } from '@/domains/activity/components/activity-feed'
import { WatchButton } from '@/domains/activity/components/watch-button'
import { WatchesList } from '@/domains/activity/components/watches-list'
import { CommentPanel } from '@/domains/comments/components/comment-panel'
import { useProjectContext } from '@/domains/tree/hooks/use-project-groups'

/**
 * The project collaboration surface: its activity feed, the caller's
 * watches inside it, and the project thread.
 *
 * No platform capability gates these controls: comments and watches are
 * scoped by project membership, which the API enforces (and the BFF
 * resolves per row as `canEdit`/`canDelete`), while a platform `useCan`
 * would hide them from project owners whose platform role is `user`.
 * Hiding is UX only in any case — the server remains the boundary.
 */
export default function ProjectPage() {
    const params = useParams<{ projectId: string }>()
    const projectId = params.projectId
    const context = useProjectContext(projectId)
    const projectName = context.project?.name ?? 'Project'

    let body: ReactNode
    if (context.pending) {
        body = <DeferredLoading busy shape="detail" rows={4} />
    } else if (context.project === null) {
        body = (
            <EmptyState
                title="No project with this id"
                hint="It may have been removed, or you may not have access to it. Open Groups to see the projects you can reach."
            />
        )
    } else {
        body = (
            <>
                <ActivityFeed projectId={projectId} />
                <WatchesList projectId={projectId} />
                <CommentPanel
                    projectId={projectId}
                    resourceKind="project"
                    resourceId={projectId}
                    title="Project comments"
                />
            </>
        )
    }

    return (
        <PageFrame>
            <PageHeader
                title={projectName}
                description="Activity, watches and discussion for this project."
                meta={
                    context.project === null
                        ? undefined
                        : `${String(context.services.length)} service${context.services.length === 1 ? '' : 's'}`
                }
                actions={
                    <WatchButton
                        projectId={projectId}
                        resourceKind="project"
                        resourceId={projectId}
                        resourceLabel={
                            context.project === null
                                ? undefined
                                : context.project.name
                        }
                    />
                }
            />
            {body}
        </PageFrame>
    )
}
