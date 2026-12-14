'use client'

import { useParams } from 'next/navigation'
import type { ReactNode } from 'react'

import {
    DeferredLoading,
    EmptyState,
    InlineAlert,
    PageFrame,
    PageHeader,
} from '@deployer/ui/dashboard'

import { ActivityFeed } from '@/domains/activity/components/activity-feed'
import { WatchButton } from '@/domains/activity/components/watch-button'
import { WatchesList } from '@/domains/activity/components/watches-list'
import { CommentPanel } from '@/domains/comments/components/comment-panel'
import { ProjectArchivePanel } from '@/domains/projects/components/project-archive-panel'
import { ProjectMembersPanel } from '@/domains/projects/components/project-members-panel'
import { ProjectTransferPanel } from '@/domains/projects/components/project-transfer-panel'
import { useProjectDetail } from '@/domains/projects/hooks'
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
    const detail = useProjectDetail(projectId)
    const projectName = context.project?.name ?? 'Project'
    const archived = detail.data?.project.archived ?? false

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
                <div
                    aria-label="Members, ownership and archive"
                    className="space-y-6"
                >
                    {archived ? (
                        <InlineAlert
                            tone="warn"
                            title="This project is archived"
                        >
                            Reads still work — members, activity and history
                            stay readable. The project is hidden from default
                            lists, and settings, invitations and ownership
                            transfers are refused until it is restored below.
                            Running workloads are not stopped automatically.
                        </InlineAlert>
                    ) : null}
                    <div className="grid items-start gap-6 xl:grid-cols-2">
                        <ProjectMembersPanel
                            projectId={projectId}
                            archived={archived}
                        />
                        <ProjectTransferPanel
                            projectId={projectId}
                            projectName={projectName}
                            viewerId={detail.data?.viewerId}
                            ownerId={detail.data?.project.ownerId}
                            archived={archived}
                        />
                        <ProjectArchivePanel
                            projectId={projectId}
                            projectName={projectName}
                            archived={archived}
                        />
                    </div>
                </div>
            </>
        )
    }

    return (
        <PageFrame>
            <PageHeader
                title={projectName}
                description="Activity, watches and discussion for this project, with members, ownership and archive below."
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
