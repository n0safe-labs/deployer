'use client'

import { useParams } from 'next/navigation'
import { useState } from 'react'

import {
    Breadcrumbs,
    Button,
    ConfirmDialog,
    DeploymentStatusMark,
    InlineAlert,
    KeyValueList,
    MonoId,
    Missing,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonCard,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { PreviewAccessPanel } from '@/domains/previews/components/preview-access-panel'
import { PreviewActionHistoryPanel } from '@/domains/previews/components/preview-action-history-panel'
import { PreviewApprovalPanel } from '@/domains/previews/components/preview-approval-panel'
import { PreviewBindingsPanels } from '@/domains/previews/components/preview-bindings-panels'
import { PreviewExtendSheet } from '@/domains/previews/components/preview-extend-sheet'
import { previewCopy } from '@/domains/previews/copy'
import {
    canExtendPreview,
    canRedeployPreview,
    canRetryPreview,
    canTeardownPreview,
    checkStateLabel,
    checkStateTone,
    deploymentHref,
    isAwaitingApproval,
    isExpired,
    previewStatusLabel,
    previewStatusTone,
    prLabel,
    refusalLabel,
    ttlLabel,
} from '@/domains/previews/pr-previews/model'
import {
    usePrPreview,
    useRemovePrPreview,
    useRedeployPrPreview,
    useRetryPrPreview,
} from '@/domains/previews/pr-previews/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { isNotFound } from '@/lib/errors/http-errors'
import { useNow } from '@/lib/state/use-now'
import { Previews } from '@/routes'
import { usePush } from '@/routes/hooks'

export default function PreviewDetailPage() {
    const params = useParams<{ previewId: string }>()
    const previewId = params.previewId
    const pushPreviews = usePush(Previews)
    const query = usePrPreview(previewId)
    // Captured before the pending/error narrowing below, which otherwise
    // hides the query needed by the retry action.
    const retry = () => {
        void query.refetch()
    }
    const remove = useRemovePrPreview()
    const retryPreview = useRetryPrPreview()
    const redeployPreview = useRedeployPrPreview()
    const [confirming, setConfirming] = useState(false)
    const [extending, setExtending] = useState(false)
    const now = useNow()

    const back = (
        <Breadcrumbs
            items={[
                { label: 'Previews', href: Previews() },
                { label: 'Preview' },
            ]}
            link={AppLink}
        />
    )

    if (query.isPending) {
        return (
            <PageFrame>
                {back}
                <SkeletonCard lines={5} />
            </PageFrame>
        )
    }

    if (query.isError && query.data === undefined) {
        return (
            <PageFrame>
                {back}
                {isNotFound(query.error) ? (
                    <Missing
                        what="preview with this id"
                        hint="It was deleted, or the link is from before it existed. Open the previews list to see what is there."
                        action={{
                            label: 'Back to previews',
                            href: Previews(),
                        }}
                    />
                ) : (
                    <ReadError
                        what="this pull-request preview"
                        onRetry={retry}
                    />
                )}
            </PageFrame>
        )
    }

    const preview = query.data
    const expired = isExpired(preview, now)
    const check = preview.statusCheck
    const refusal =
        check === null
            ? null
            : refusalLabel(check.refusalReason, preview.provider)
    const href = deploymentHref(preview)

    return (
        <PageFrame>
            {back}
            <PageHeader
                title={`${preview.serviceName} #${String(preview.pullRequestNumber)}`}
                description={`${preview.connectionName} · ${prLabel(preview)} · ${preview.environmentName} environment`}
                meta={
                    <>
                        <StatusMark
                            tone={
                                expired
                                    ? 'idle'
                                    : previewStatusTone(preview.status)
                            }
                            word={
                                expired
                                    ? 'Expired'
                                    : previewStatusLabel(preview.status)
                            }
                        />
                        <span>{ttlLabel(preview, now)}</span>
                    </>
                }
                actions={
                    <>
                        <Button asChild variant="quiet">
                            <AppLink href={Previews()}>
                                Back to previews
                            </AppLink>
                        </Button>
                        {canExtendPreview(preview.status) ? (
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setExtending(true)
                                }}
                            >
                                {previewCopy.actions.extend}
                            </Button>
                        ) : null}
                        {canRetryPreview(preview.status) ? (
                            <Button
                                variant="secondary"
                                loading={retryPreview.pending}
                                onClick={() => {
                                    retryPreview.mutate(preview.id)
                                }}
                            >
                                {previewCopy.actions.retry}
                            </Button>
                        ) : null}
                        {canRedeployPreview(preview.status) ? (
                            <Button
                                variant="secondary"
                                loading={redeployPreview.pending}
                                onClick={() => {
                                    redeployPreview.mutate(preview.id)
                                }}
                            >
                                {previewCopy.actions.redeploy}
                            </Button>
                        ) : null}
                        {canTeardownPreview(preview.status) ? (
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setConfirming(true)
                                }}
                            >
                                Delete preview
                            </Button>
                        ) : null}
                    </>
                }
            />

            {query.isError ? (
                <InlineAlert
                    tone="warn"
                    title="Showing the last successful read"
                >
                    The refresh failed, so these facts may be out of date.
                </InlineAlert>
            ) : null}

            <Panel
                title="Preview"
                description="What the platform provisioned for this change, and the deployment that backs it."
                padded
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Repository',
                            value: (
                                <a
                                    href={preview.repositoryUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-mono text-xs hover:underline"
                                >
                                    {preview.repositoryFullName}
                                </a>
                            ),
                        },
                        {
                            label: 'Pull request',
                            value: `#${String(preview.pullRequestNumber)}`,
                        },
                        { label: 'Connection', value: preview.connectionName },
                        { label: 'Service', value: preview.serviceName },
                        {
                            label: 'Environment',
                            value: preview.environmentName,
                        },
                        {
                            label: 'Branches',
                            value: `${preview.headBranch ?? 'detached'} → ${preview.baseBranch}`,
                        },
                        {
                            label: 'Head commit',
                            value: preview.headSha,
                            mono: true,
                        },
                        {
                            label: 'Preview name',
                            value: preview.previewName,
                            mono: true,
                        },
                        {
                            label: 'Preview domain',
                            value: preview.previewDomain,
                            mono: true,
                        },
                        {
                            label: 'Preview URL',
                            value:
                                preview.previewUrl === null ? null : (
                                    <a
                                        href={preview.previewUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="font-mono text-xs break-all hover:underline"
                                    >
                                        {preview.previewUrl}
                                    </a>
                                ),
                        },
                        {
                            label: 'Deployment',
                            value:
                                href === null ? null : (
                                    <AppLink
                                        href={href}
                                        className="inline-flex hover:underline"
                                    >
                                        {preview.deploymentStatus === null ? (
                                            'Open deployment'
                                        ) : (
                                            <DeploymentStatusMark
                                                status={
                                                    preview.deploymentStatus
                                                }
                                            />
                                        )}
                                    </AppLink>
                                ),
                        },
                        {
                            label: 'Last delivery',
                            value: preview.lastDeliveryId,
                            mono: true,
                        },
                        {
                            label: 'Closed',
                            value:
                                preview.closedAt === null ? null : (
                                    <Time value={preview.closedAt} />
                                ),
                        },
                        {
                            label: 'Created',
                            value: <Time value={preview.createdAt} />,
                        },
                        {
                            label: 'Updated',
                            value: <Time value={preview.updatedAt} />,
                        },
                    ]}
                />
                {preview.statusDetail === null ? null : (
                    <div className="mt-4">
                        <InlineAlert
                            tone={
                                preview.status === 'failed' ? 'danger' : 'info'
                            }
                            title="What the preview recorded"
                        >
                            {preview.statusDetail}
                        </InlineAlert>
                    </div>
                )}
            </Panel>

            <PreviewAccessPanel previewId={preview.id} />

            <PreviewApprovalPanel
                previewId={preview.id}
                awaitingApproval={isAwaitingApproval(preview)}
            />

            <Panel
                title="Status check"
                description="What the platform told the provider about this preview, and what the provider answered."
                padded
            >
                {check === null ? (
                    <NotChecked sources={['a status check for this commit']}>
                        No check has been published for this preview. A provider
                        that cannot post one keeps the preview running; the
                        delivery is recorded above.
                    </NotChecked>
                ) : (
                    <div className="space-y-4">
                        <KeyValueList
                            items={[
                                {
                                    label: 'State',
                                    value: (
                                        <StatusMark
                                            tone={checkStateTone(check.state)}
                                            word={checkStateLabel(check.state)}
                                        />
                                    ),
                                },
                                { label: 'Context', value: check.context },
                                {
                                    // The commit this check was published for:
                                    // one check exists per (preview, commit),
                                    // so it can lag the preview's head SHA.
                                    label: 'Commit',
                                    value: check.commitSha,
                                    mono: true,
                                },
                                {
                                    label: 'Target',
                                    value:
                                        check.targetUrl === null ? null : (
                                            <a
                                                href={check.targetUrl}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="text-xs break-all hover:underline"
                                            >
                                                {check.targetUrl}
                                            </a>
                                        ),
                                },
                                {
                                    label: 'External id',
                                    value: check.externalCheckId,
                                    mono: true,
                                },
                                {
                                    label: 'Updated',
                                    value: <Time value={check.updatedAt} />,
                                },
                            ]}
                        />
                        {refusal === null ? null : (
                            <InlineAlert tone="warn" title="Provider refusal">
                                {refusal}
                            </InlineAlert>
                        )}
                    </div>
                )}
            </Panel>

            <PreviewActionHistoryPanel previewId={preview.id} />

            <PreviewBindingsPanels serviceId={preview.serviceId} />

            <Panel title="Identifiers" padded>
                <dl className="grid gap-3 sm:grid-cols-2">
                    <div className="min-w-0">
                        <dt className="text-muted-foreground text-xs">
                            Preview
                        </dt>
                        <dd>
                            <MonoId value={preview.id} label="preview id" />
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-muted-foreground text-xs">
                            Connection
                        </dt>
                        <dd>
                            <MonoId
                                value={preview.connectionId}
                                label="connection id"
                            />
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-muted-foreground text-xs">
                            Service
                        </dt>
                        <dd>
                            <MonoId
                                value={preview.serviceId}
                                label="service id"
                            />
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-muted-foreground text-xs">
                            Project
                        </dt>
                        <dd>
                            <MonoId
                                value={preview.projectId}
                                label="project id"
                            />
                        </dd>
                    </div>
                </dl>
            </Panel>

            {extending ? (
                <PreviewExtendSheet
                    preview={preview}
                    onClose={() => {
                        setExtending(false)
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={`Delete the preview of ${preview.serviceName} #${String(preview.pullRequestNumber)}?`}
                consequence="The preview deployment, its route and DNS record are removed now. The pull request itself is untouched; a new commit can ask for a new preview."
                confirmLabel="Delete preview"
                pending={remove.pending}
                onConfirm={() =>
                    remove.mutateAsync({ id: preview.id }).then(() => {
                        pushPreviews({})
                    })
                }
            />
        </PageFrame>
    )
}
