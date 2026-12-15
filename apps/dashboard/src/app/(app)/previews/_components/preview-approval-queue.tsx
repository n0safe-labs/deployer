'use client'

import { InlineAlert, Panel, ReadError, Time } from '@deployer/ui/dashboard'

import { PreviewApprovalActions } from '@/domains/previews/components/preview-approval-actions'
import { previewCopy } from '@/domains/previews/copy'
import { usePreviewApprovals } from '@/domains/previews/pr-previews/hooks'

/** Pending preview approvals above the previews table. */
export function PreviewApprovalQueue({
    projectId,
    serviceId,
}: {
    projectId?: string
    serviceId?: string
}) {
    const query = usePreviewApprovals({
        limit: 50,
        offset: 0,
        ...(projectId === undefined ? {} : { projectId }),
        ...(serviceId === undefined ? {} : { serviceId }),
    })

    const approvals = query.data?.approvals ?? []

    if (
        query.data !== undefined &&
        approvals.length === 0 &&
        !query.isError &&
        !query.isFetching
    ) {
        return null
    }
    if (query.data === undefined && !query.isPending && !query.isError) {
        return null
    }

    return (
        <Panel
            title={previewCopy.approvals.title}
            meta={
                query.data === undefined
                    ? undefined
                    : previewCopy.approvals.meta(query.data.total)
            }
            description={previewCopy.approvals.description}
        >
            {query.isError && query.data === undefined ? (
                <div className="p-4">
                    <ReadError
                        what={previewCopy.approvals.what}
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                </div>
            ) : query.isPending ? (
                <p className="text-muted-foreground p-4 text-sm">
                    {previewCopy.approvals.loading}
                </p>
            ) : approvals.length === 0 ? (
                <div className="p-4">
                    <InlineAlert
                        tone="warn"
                        title={previewCopy.approvals.nonePending}
                    >
                        {previewCopy.approvals.detailDescription}
                    </InlineAlert>
                </div>
            ) : (
                <ul className="divide-border divide-y">
                    {approvals.map((approval) => (
                        <li
                            key={approval.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                        >
                            <div className="min-w-0 space-y-0.5">
                                <p className="truncate text-sm font-medium">
                                    {approval.serviceName}
                                    {' · '}
                                    {approval.previewName}
                                    {' · '}
                                    {`${approval.repositoryFullName}#${String(approval.pullRequestNumber)}`}
                                </p>
                                <p className="text-muted-foreground font-mono text-xs">
                                    {approval.headSha.slice(0, 7)}
                                    {' · '}
                                    <Time value={approval.createdAt} />
                                </p>
                                <p className="text-muted-foreground text-xs">
                                    {previewCopy.approvals.requestMeta(
                                        approval.requestedBy,
                                        approval.createdAt
                                    )}
                                </p>
                            </div>
                            <PreviewApprovalActions approval={approval} />
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}
