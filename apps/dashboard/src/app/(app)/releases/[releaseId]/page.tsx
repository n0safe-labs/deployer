'use client'

import { Download, Pause, Play, RefreshCw } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useMemo, useState } from 'react'

import type {
    ReleaseComparison,
    ReleaseDetail,
    ReleaseDiagnosis,
    ReleaseDiagnosisFinding,
    ReleaseLogs,
    ReleasePhase,
    ReleaseSecurityScan,
} from '@deployer/bff-contracts'
import {
    Badge,
    Breadcrumbs,
    Button,
    Checkbox,
    ConfirmDialog,
    DeploymentStatusMark,
    Duration,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    KeyValueList,
    LogViewer,
    MonoId,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    SkeletonCard,
    SkeletonRows,
    StatusBadge,
    StatusMark,
    Textarea,
    Time,
    listSources,
    rules,
    useFormState,
    type KeyValueItem,
    type LogLine,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { CommentPanel } from '@/domains/comments/components/comment-panel'
import { PromoteRelease } from '@/domains/insights/components/promote-release'
import { usePromotionEligibility } from '@/domains/insights/hooks'
import {
    canReplayRelease,
    releaseAuthority,
} from '@/domains/releases/core/authority'
import { ApprovalVotes } from '@/domains/releases/components/approval-votes'
import {
    useApproveRelease,
    useBreakGlassRelease,
    useCanaryRelease,
    useCancelRelease,
    useDiagnoseRelease,
    useDownloadReleaseLogs,
    useProbeRelease,
    useRejectRelease,
    useRelease,
    useReleaseActionCentre,
    useReleaseLogs,
    useReleaseLogStream,
    useReleaseQueueJob,
    useReplayRelease,
    useLiveUsage,
    useRetryRelease,
    useRollbackRelease,
} from '@/domains/releases/hooks'
import {
    approvalProgressLabel,
    diagnosisCount,
    diagnosisEvidenceSource,
    DIAGNOSIS_SEVERITY,
    releaseTitle,
    shortCommit,
    sourceLabel,
    splitLogBatch,
} from '@/domains/releases/models'
import { useServiceLogStream } from '@/domains/service-config/hooks/observability-hooks'
import { AppLink } from '@/lib/nav/app-link'
import { useSession } from '@/lib/auth'
import { useNow } from '@/lib/state/use-now'
import { AccessInvitations, Releases, ReleasesReleaseId } from '@/routes'
import { usePush } from '@/routes/hooks'

import { DeploymentActionBar } from './_components/deployment-action-bar'
import { NodeStepsPanel } from './_components/node-steps-panel'
import { PassportSheet } from './_components/passport-sheet'
import { ReplicasPanel } from './_components/replicas-panel'
import { RedeploySourceSheet } from './_components/redeploy-source-sheet'
import { ScaleControl } from './_components/scale-control'

/** The role read failed, so a project decision must wait rather than guess the answer. */
const ROLE_UNKNOWN_REASON =
    'Your role on this project could not be checked. Reload before deciding.'

const PHASE_STATE: Record<
    ReleasePhase['state'],
    { tone: 'live' | 'motion' | 'fault' | 'idle'; word: string }
> = {
    done: { tone: 'live', word: 'Done' },
    running: { tone: 'motion', word: 'Running' },
    failed: { tone: 'fault', word: 'Failed' },
    cancelled: { tone: 'idle', word: 'Cancelled' },
    waiting: { tone: 'idle', word: 'Waiting' },
}

/** The queue job's status as the shared status mark reads it. */
const QUEUE_STATUS_TONE: Record<string, 'live' | 'motion' | 'fault' | 'idle'> =
    {
        queued: 'idle',
        claimed: 'motion',
        running: 'motion',
        succeeded: 'live',
        failed: 'fault',
        cancelled: 'idle',
    }

/** When a phase happened: its start, else its end, else nothing recorded. */
function phaseTime(phase: ReleasePhase): string | null {
    return phase.startedAt ?? phase.finishedAt
}

/** The runtime answers 404 for a release it does not know; anything else is a failed read. */
function isNotFound(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const record = error as { code?: unknown; status?: unknown }
    return record.code === 'NOT_FOUND' || record.status === 404
}

export default function ReleasePage() {
    const params = useParams<{ releaseId: string }>()
    const id = params.releaseId
    const query = useRelease(id)
    const release = query.data
    const retryRead = () => void query.refetch()

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader title="Deployment" />
                <SkeletonCard lines={5} />
                <SkeletonCard lines={4} />
            </PageFrame>
        )
    }

    if (release === undefined) {
        const missing = isNotFound(query.error)
        return (
            <PageFrame>
                <PageHeader
                    title="Deployment"
                    breadcrumbs={
                        <Breadcrumbs
                            link={AppLink}
                            items={[
                                { label: 'Deployments', href: Releases() },
                                { label: 'Deployment' },
                            ]}
                        />
                    }
                />
                {missing ? (
                    <EmptyState
                        title="No deployment with this id"
                        hint="It may have been removed, or you may not have access to its project."
                        action={
                            <Button asChild variant="primary">
                                <AppLink href={Releases()}>
                                    Back to deployments
                                </AppLink>
                            </Button>
                        }
                    />
                ) : (
                    <ReadError what="this deployment" onRetry={retryRead} />
                )}
            </PageFrame>
        )
    }

    return (
        <ReleaseView
            key={release.id}
            release={release}
            refresh={retryRead}
            refreshing={query.isFetching}
            settledAt={query.settledAt}
        />
    )
}

function ReleaseView({
    release,
    refresh,
    refreshing,
    settledAt,
}: {
    release: ReleaseDetail
    refresh: () => void
    refreshing: boolean
    settledAt: string | null
}) {
    const pushRelease = usePush(ReleasesReleaseId)
    const { data: session } = useSession()
    const title = release.serviceName ?? release.name
    // Changes when the deployment settles; the replica panels re-read and re-subscribe on it.
    const revision = `${release.status}:${settledAt ?? ''}`

    const [cancelOpen, setCancelOpen] = useState(false)
    const [cancelReason, setCancelReason] = useState('')
    const [retryOpen, setRetryOpen] = useState(false)
    const [rollbackOpen, setRollbackOpen] = useState(false)
    const [rollbackReason, setRollbackReason] = useState('')
    const [replayOpen, setReplayOpen] = useState(false)
    const [replayReason, setReplayReason] = useState('')
    const [redeployOpen, setRedeployOpen] = useState(false)
    const [passportOpen, setPassportOpen] = useState(false)
    const [targetId, setTargetId] = useState('')
    const [approveOpen, setApproveOpen] = useState(false)
    const [approveComment, setApproveComment] = useState('')
    const [rejectOpen, setRejectOpen] = useState(false)
    const [breakGlassOpen, setBreakGlassOpen] = useState(false)
    const [promoteOpen, setPromoteOpen] = useState(false)
    const now = useNow()

    const open = (releaseId: string) => {
        pushRelease({ releaseId })
    }
    const cancel = useCancelRelease({
        onDone: () => {
            setCancelOpen(false)
            setCancelReason('')
        },
    })
    const retry = useRetryRelease({
        onStarted: (started) => {
            setRetryOpen(false)
            open(started)
        },
    })
    // D01 Feature 3: per-action availability and consequences, from the server.
    const actionCentreQuery = useReleaseActionCentre(release.id)
    const rollback = useRollbackRelease({
        onStarted: (started) => {
            setRollbackOpen(false)
            setRollbackReason('')
            open(started)
        },
    })
    const replay = useReplayRelease({
        onStarted: (started) => {
            setReplayOpen(false)
            setReplayReason('')
            open(started)
        },
    })
    const queue = useReleaseQueueJob(release.id, release.inFlight)
    const approve = useApproveRelease({
        onDone: () => {
            setApproveOpen(false)
            setApproveComment('')
        },
    })
    const reject = useRejectRelease({
        onDone: () => {
            setRejectOpen(false)
        },
    })
    const breakGlass = useBreakGlassRelease({
        onDone: () => {
            setBreakGlassOpen(false)
        },
    })
    const probe = useProbeRelease()
    const diagnose = useDiagnoseRelease()
    const canary = useCanaryRelease()
    // Fail-closed: the service's promotion policy decides whether the action exists at all.
    const promotion = usePromotionEligibility(release.serviceId)
    // The settings read also names the caller's project role: the authority for approve,
    // cancel, rollback and break glass. The global capability is only an extra allowance
    // for platform operators, never the gate on its own (a project owner's platform role
    // is `user` and would fail that check).
    const authority = releaseAuthority(promotion.viewerRole)
    const platformBreakGlass = useCan('deployment:break-glass')

    const rejectForm = useFormState({
        initial: { reason: '' },
        rules: {
            reason: [rules.required('Say why you are rejecting this release')],
        },
    })

    const breakGlassForm = useFormState({
        initial: { reason: '' },
        rules: {
            reason: [
                rules.required('Say why you are breaking glass'),
                rules.maxLength(2000, 'Use at most 2000 characters'),
            ],
        },
    })

    const rollbackTargets = release.rollbackTargets
    const chosenTarget =
        rollbackTargets.find((target) => target.id === targetId) ??
        rollbackTargets[0]
    const rollbackUnread = release.notChecked.includes('rollbackTargets')

    // D01 Feature 3: the caller's project role as one stated reason per
    // action (null when the role allows it). Cancel/retry keep the page's
    // long-standing courtesy of showing the control while the role read is
    // still unknown — the runtime decides on the write; rollback, as before,
    // waits for a known deploying role. An unavailable action is never
    // rendered as an unexplained disabled button: the action bar shows the
    // centre's refusal (or this reason) as visible text.
    const deployRoleBlocked =
        authority.canDeploy || !promotion.roleKnown
            ? null
            : 'Your project role does not allow deployment actions.'
    const rollbackRoleBlocked = authority.canDeploy
        ? null
        : promotion.roleKnown
          ? 'Your project role does not allow deployment actions.'
          : ROLE_UNKNOWN_REASON
    const centre = actionCentreQuery.data
    const cancelConsequence = centre?.cancel.consequence ?? null
    const retryConsequence = centre?.retry.consequence ?? null
    const rollbackConsequence = centre?.rollback.consequence ?? null

    const queueJob = queue.data?.job ?? null
    const queueReadable = queue.data?.readable ?? false
    // A queued job whose eligibility is still ahead of the clock is in a retry backoff.
    const queueBackoffUntil =
        queueJob !== null &&
        queueJob.status === 'queued' &&
        Date.parse(queueJob.availableAt) > now
            ? queueJob.availableAt
            : null

    const approval = release.approval
    const awaitingDecision = approval?.status === 'pending'
    const viewerId = session?.user.id ?? null
    const viewerHasVoted =
        approval !== null &&
        viewerId !== null &&
        approval.votes.some((vote) => vote.userId === viewerId)

    // The recorded commit, linked when the provider allows a commit page.
    // The author is named only when the BFF actually knows one: the runtime
    // stores the sha, never the person, so an unknown author stays unknown
    // with the BFF's own reason beside it.
    const commitMeta = release.commitMeta
    const commitValue =
        commitMeta === null ? (
            release.commit === null ? null : (
                <MonoId value={release.commit} short={7} />
            )
        ) : (
            <span className="space-y-0.5">
                {commitMeta.url === null ? (
                    <MonoId value={commitMeta.sha} short={7} />
                ) : (
                    <a
                        href={commitMeta.url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2"
                    >
                        <MonoId value={commitMeta.sha} short={7} />
                    </a>
                )}
                <span
                    className="text-muted-foreground block text-sm"
                    title={
                        commitMeta.authorKnown ? undefined : commitMeta.reason
                    }
                >
                    {commitMeta.authorKnown && commitMeta.authorName !== null
                        ? commitMeta.authorName
                        : 'Author not recorded'}
                </span>
                {commitMeta.authorKnown ? null : (
                    <span className="text-muted-foreground block text-sm">
                        {commitMeta.reason}
                    </span>
                )}
            </span>
        )

    const facts: KeyValueItem[] = [
        {
            label: 'Service',
            value:
                release.serviceName === null ? null : (
                    <AppLink
                        href={Releases(undefined, {
                            service: release.serviceId,
                        })}
                        className="hover:underline"
                    >
                        {release.serviceName}
                    </AppLink>
                ),
        },
        { label: 'Project', value: release.projectName },
        { label: 'Environment', value: release.environment },
        { label: 'Source', value: release.source },
        { label: 'Branch', value: release.branch },
        {
            label: 'Commit',
            value: commitValue,
        },
        {
            label: 'Pull request',
            value:
                release.pullRequestNumber === null
                    ? null
                    : `#${String(release.pullRequestNumber)}`,
            hidden: release.pullRequestNumber === null,
        },
        {
            label: 'Repository',
            value: release.repositoryUrl,
            mono: true,
            hidden: release.repositoryUrl === null,
        },
        {
            label: 'Uploaded file',
            value: release.fileName,
            hidden: release.fileName === null,
        },
        { label: 'Image', value: release.image, mono: true },
        {
            label: 'Image digest',
            value: release.imageDigest,
            mono: true,
            hidden: release.imageDigest === null,
        },
        {
            label: 'Address',
            value:
                release.domainUrl === null ? null : (
                    <a
                        href={release.domainUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-all hover:underline"
                    >
                        {release.domainUrl}
                    </a>
                ),
        },
        {
            label: 'Internal access',
            value:
                release.accessUrl === null ? null : (
                    <a
                        href={release.accessUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-all hover:underline"
                    >
                        Open this deployment
                    </a>
                ),
            hidden: release.accessUrl === null,
        },
        { label: 'Started by', value: release.triggeredBy, mono: true },
        { label: 'Started', value: <Time value={release.createdAt} /> },
        {
            label: 'Finished',
            value:
                release.finishedAt === null ? null : (
                    <Time value={release.finishedAt} />
                ),
        },
        {
            label: 'Took',
            value:
                release.durationMs === null ? null : (
                    <Duration ms={release.durationMs} />
                ),
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title={title}
                description={`${release.environment}, deployment ${release.id.slice(0, 8)}`}
                meta={
                    <div className="flex items-center gap-3">
                        <DeploymentStatusMark status={release.status} />
                        <LiveUsage
                            containerId={release.containerId}
                            live={release.inFlight}
                        />
                    </div>
                }
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[
                            { label: 'Deployments', href: Releases() },
                            { label: title },
                        ]}
                    />
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={refreshing}
                            onClick={refresh}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setPassportOpen(true)
                            }}
                        >
                            Passport
                        </Button>
                        {release.status === 'failed' ? (
                            <Button
                                variant="secondary"
                                loading={diagnose.isPending}
                                onClick={() => {
                                    diagnose.mutate({
                                        params: { id: release.id },
                                    })
                                }}
                            >
                                Diagnose failure
                            </Button>
                        ) : null}
                        {canReplayRelease(release, authority) ? (
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setReplayOpen(true)
                                }}
                            >
                                Replay this build
                            </Button>
                        ) : null}
                        {!release.inFlight && authority.canDeploy ? (
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setRedeployOpen(true)
                                }}
                            >
                                Redeploy from source
                            </Button>
                        ) : null}
                        {release.status === 'success' &&
                        release.projectId !== null &&
                        promotion.state === 'allowed' ? (
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setPromoteOpen(true)
                                }}
                            >
                                Promote to…
                            </Button>
                        ) : null}
                    </>
                }
            />

            <DeploymentActionBar
                centre={centre}
                loading={actionCentreQuery.isPending}
                error={actionCentreQuery.error}
                rollbackTargetName={chosenTarget?.name ?? null}
                roleBlocked={{
                    cancel: deployRoleBlocked,
                    retry: deployRoleBlocked,
                    rollback: rollbackRoleBlocked,
                }}
                onCancel={() => {
                    setCancelOpen(true)
                }}
                onRetry={() => {
                    setRetryOpen(true)
                }}
                onRollback={() => {
                    setRollbackOpen(true)
                }}
            />

            {release.notChecked.length > 0 ? (
                <NotChecked
                    sources={release.notChecked.map(
                        (source) =>
                            ({
                                services: 'service name',
                                projects: 'project name',
                                approval: 'approval',
                                rollbackTargets: 'rollback options',
                                rollbacks: 'rollback history',
                            })[source]
                    )}
                    onRetry={refresh}
                />
            ) : null}

            {release.status === 'failed' && release.errorMessage !== null ? (
                <InlineAlert tone="danger" title="This deployment failed">
                    {release.errorMessage}
                </InlineAlert>
            ) : null}

            {release.status === 'failed' ? (
                <DiagnosisPanel
                    diagnosis={diagnose.data}
                    pending={diagnose.isPending}
                    error={diagnose.error}
                    onDiagnose={() => {
                        diagnose.mutate({ params: { id: release.id } })
                    }}
                />
            ) : null}

            <SecurityScanPanel scan={release.securityScan} />

            {release.autoRollback !== null ? (
                <InlineAlert
                    tone={
                        release.autoRollback.status === 'completed'
                            ? 'info'
                            : release.autoRollback.status === 'failed'
                              ? 'danger'
                              : 'warn'
                    }
                    title={
                        release.autoRollback.status === 'completed'
                            ? 'Previous deployment restored automatically'
                            : release.autoRollback.status === 'failed'
                              ? 'Automatic rollback failed'
                              : 'Automatic rollback skipped'
                    }
                >
                    {release.autoRollback.status === 'completed'
                        ? 'The failed deployment was replaced without a build. '
                        : `${release.autoRollback.reason ?? 'No reason was recorded.'} `}
                    {release.autoRollback.targetDeploymentId !== null ? (
                        <AppLink
                            href={ReleasesReleaseId({
                                releaseId:
                                    release.autoRollback.targetDeploymentId,
                            })}
                        >
                            Open the restored deployment
                        </AppLink>
                    ) : null}
                </InlineAlert>
            ) : null}

            {release.comparison !== null ? (
                <ReleaseComparisonPanel comparison={release.comparison} />
            ) : null}

            {release.canary !== null ? (
                <Panel
                    title="Canary rollout"
                    description={`Step ${String(release.canary.step + 1)} of ${String(release.canary.totalSteps)} · ${String(release.canary.weight)}% to the new version`}
                >
                    <div className="space-y-3">
                        <div className="text-muted-foreground text-sm">
                            {release.canary.state === 'ramping'
                                ? 'Both versions are serving. The ramp advances on its own after each observation window, or when someone promotes it.'
                                : release.canary.state === 'aborted'
                                  ? 'The ramp was aborted; the previous version is serving.'
                                  : 'The new version is serving.'}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                size="sm"
                                variant="primary"
                                disabled={
                                    !release.canary.canPromote ||
                                    canary.isPending
                                }
                                onClick={() => {
                                    canary.mutate({
                                        id: release.id,
                                        action: 'promote',
                                    })
                                }}
                            >
                                Promote now
                            </Button>
                            <Button
                                size="sm"
                                variant="danger"
                                disabled={
                                    !release.canary.canAbort || canary.isPending
                                }
                                onClick={() => {
                                    canary.mutate({
                                        id: release.id,
                                        action: 'abort',
                                    })
                                }}
                            >
                                Abort and keep the old version
                            </Button>
                        </div>
                        {canary.error ? (
                            <InlineAlert
                                tone="warn"
                                title="Canary control failed"
                            >
                                {errorMessage(canary.error)}
                            </InlineAlert>
                        ) : null}
                    </div>
                </Panel>
            ) : null}
            {approval !== null ? (
                <Panel
                    title="Approval"
                    padded
                    actions={
                        awaitingDecision ? (
                            <>
                                {!viewerHasVoted &&
                                (approval.canApprove ||
                                    authority.canApprove ||
                                    !promotion.roleKnown) ? (
                                    <Button
                                        variant="primary"
                                        disabled={!approval.canApprove}
                                        title={
                                            approval.canApprove
                                                ? undefined
                                                : approval.requestedByYou
                                                  ? 'You asked for this deployment, so a different approver has to decide it.'
                                                  : !promotion.roleKnown
                                                    ? ROLE_UNKNOWN_REASON
                                                    : 'Your project role does not allow approving this deployment.'
                                        }
                                        onClick={() => {
                                            setApproveOpen(true)
                                        }}
                                    >
                                        Approve deployment
                                    </Button>
                                ) : null}
                                {authority.canApprove ||
                                !promotion.roleKnown ? (
                                    <Button
                                        variant="danger"
                                        disabled={!promotion.roleKnown}
                                        title={
                                            promotion.roleKnown
                                                ? undefined
                                                : ROLE_UNKNOWN_REASON
                                        }
                                        onClick={() => {
                                            setRejectOpen(true)
                                        }}
                                    >
                                        Reject deployment
                                    </Button>
                                ) : null}
                                {approval.canBreakGlass ||
                                platformBreakGlass ? (
                                    <Button
                                        variant="quiet"
                                        onClick={() => {
                                            setBreakGlassOpen(true)
                                        }}
                                    >
                                        Break glass
                                    </Button>
                                ) : null}
                            </>
                        ) : undefined
                    }
                >
                    <div className="space-y-3">
                        <KeyValueList
                            items={[
                                {
                                    label: 'State',
                                    value: (
                                        <StatusMark
                                            tone={
                                                approval.status === 'approved'
                                                    ? 'live'
                                                    : approval.status ===
                                                        'pending'
                                                      ? 'motion'
                                                      : approval.status ===
                                                          'rejected'
                                                        ? 'fault'
                                                        : 'idle'
                                            }
                                            word={
                                                approval.status === 'pending'
                                                    ? 'Waiting for a decision'
                                                    : approval.status ===
                                                        'approved'
                                                      ? 'Approved'
                                                      : approval.status ===
                                                          'rejected'
                                                        ? 'Rejected'
                                                        : 'Expired'
                                            }
                                        />
                                    ),
                                },
                                {
                                    label: 'Asked by',
                                    value: approval.requestedByYou
                                        ? 'You'
                                        : approval.requestedByName,
                                },
                                {
                                    label: 'Needs the role',
                                    value: approval.requiredRole,
                                },
                                {
                                    label: 'Approvals',
                                    value: approvalProgressLabel(approval),
                                },
                                {
                                    label: 'Asked',
                                    value: <Time value={approval.createdAt} />,
                                },
                                {
                                    label: 'Expires',
                                    value: <Time value={approval.expiresAt} />,
                                },
                                {
                                    label: 'Decided by',
                                    value:
                                        approval.decidedByName ??
                                        approval.decidedBy,
                                    hidden: approval.decidedAt === null,
                                },
                                {
                                    label: 'Decided',
                                    value:
                                        approval.decidedAt === null ? null : (
                                            <Time value={approval.decidedAt} />
                                        ),
                                    hidden: approval.decidedAt === null,
                                },
                                {
                                    label: 'Comment',
                                    value: approval.comment,
                                    hidden: approval.comment === null,
                                },
                            ]}
                        />
                        {approval.votes.length > 0 ? (
                            <ApprovalVotes
                                votes={approval.votes}
                                viewerId={viewerId}
                            />
                        ) : null}
                        {approval.status === 'pending' &&
                        approval.approvals > 0 ? (
                            <p className="text-muted-foreground text-sm">
                                {approvalProgressLabel(approval)} recorded; the
                                deployment starts when the last one approves.
                            </p>
                        ) : null}
                        {awaitingDecision && !promotion.roleKnown ? (
                            <p className="text-muted-foreground text-sm">
                                {ROLE_UNKNOWN_REASON}
                            </p>
                        ) : null}
                        {awaitingDecision &&
                        approval.requestedByYou &&
                        !approval.canApprove ? (
                            <div className="border-border rounded-lg border border-dashed px-3 py-2 text-sm">
                                <p>
                                    You asked for this deployment, so a
                                    different person with the{' '}
                                    {approval.requiredRole} role (or a platform
                                    operator) has to approve it. You can still
                                    reject it yourself.
                                </p>
                                <p className="text-muted-foreground mt-1">
                                    Nobody else on the project?{' '}
                                    <AppLink
                                        href={AccessInvitations()}
                                        className="font-medium underline underline-offset-2"
                                    >
                                        Invite a second approver
                                    </AppLink>
                                    . A sole project member can approve their
                                    own deployment.
                                </p>
                            </div>
                        ) : null}
                        {awaitingDecision &&
                        approval.requestedByYou &&
                        approval.canApprove ? (
                            <p className="text-muted-foreground text-sm">
                                You are the only member of this project, so you
                                can approve your own deployment. You can still
                                reject it.
                            </p>
                        ) : null}
                    </div>
                </Panel>
            ) : null}

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <Panel title="Details" padded>
                    <div className="space-y-4">
                        {release.inFlight &&
                        release.progressPercent !== null ? (
                            <ProgressBar
                                value={release.progressPercent}
                                label="Deployment progress"
                                showValue
                            />
                        ) : null}
                        {release.inFlight && release.etaSeconds !== null ? (
                            <p className="text-muted-foreground text-sm">
                                {`About ${String(Math.max(0, Math.round(release.etaSeconds)))} s remaining`}
                            </p>
                        ) : null}
                        <KeyValueList items={facts} />
                    </div>
                </Panel>

                <div className="space-y-6">
                    {release.inFlight ? (
                        <Panel
                            title="Queue"
                            description="The runtime's queue job for this deployment."
                            padded
                        >
                            {queue.data === undefined ? (
                                <p className="text-muted-foreground text-sm">
                                    {queue.isError
                                        ? 'The queue could not be read.'
                                        : 'Reading the queue…'}
                                </p>
                            ) : queueJob === null ? (
                                <p className="text-muted-foreground text-sm">
                                    {queueReadable
                                        ? 'Not in the queue snapshot'
                                        : 'The queue snapshot is not readable for this caller.'}
                                </p>
                            ) : (
                                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
                                    <span className="flex items-center gap-3">
                                        <StatusMark
                                            tone={
                                                QUEUE_STATUS_TONE[
                                                    queueJob.status
                                                ] ?? 'idle'
                                            }
                                            word={queueJob.status}
                                        />
                                        <span className="text-muted-foreground tabular-nums">
                                            Attempt {queueJob.attempts} of{' '}
                                            {queueJob.maxAttempts}
                                        </span>
                                    </span>
                                    <span className="text-muted-foreground">
                                        {queueJob.workerId ??
                                            'Waiting for a worker'}
                                    </span>
                                    {queueBackoffUntil === null ? null : (
                                        <span className="text-muted-foreground w-full">
                                            Retry backoff · eligible{' '}
                                            <Time value={queueBackoffUntil} />
                                        </span>
                                    )}
                                </div>
                            )}
                        </Panel>
                    ) : null}

                    <Panel title="Timeline">
                        <ol className="divide-border divide-y">
                            {release.phases.map((phase) => (
                                <li
                                    key={phase.id}
                                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3"
                                >
                                    <div className="min-w-0">
                                        <p className="font-medium">
                                            {phase.label}
                                        </p>
                                        {phase.detail === null ? null : (
                                            <p className="text-muted-foreground text-sm">
                                                {phase.detail}
                                            </p>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-4 text-sm">
                                        {phase.durationMs === null ? null : (
                                            <span className="text-muted-foreground">
                                                took{' '}
                                                <Duration
                                                    ms={phase.durationMs}
                                                />
                                            </span>
                                        )}
                                        {phaseTime(phase) === null ? null : (
                                            <span className="text-muted-foreground">
                                                <Time
                                                    value={phaseTime(phase)}
                                                />
                                            </span>
                                        )}
                                        <StatusMark
                                            tone={PHASE_STATE[phase.state].tone}
                                            word={PHASE_STATE[phase.state].word}
                                        />
                                    </div>
                                </li>
                            ))}
                        </ol>
                    </Panel>

                    <NodeStepsPanel release={release} />

                    <Panel
                        title="Health"
                        padded
                        actions={
                            release.healthCheckUrl === null ? undefined : (
                                <Button
                                    variant="secondary"
                                    loading={probe.pending}
                                    onClick={() => {
                                        probe.mutate({ id: release.id })
                                    }}
                                >
                                    Check health
                                </Button>
                            )
                        }
                    >
                        {release.verification === null ? (
                            <p className="text-muted-foreground text-sm">
                                {release.healthCheckUrl === null
                                    ? 'This deployment recorded no health address, so nothing can be checked.'
                                    : 'The health address has not been checked yet. A successful deployment is not proof that it answers.'}
                            </p>
                        ) : (
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Last check',
                                        value: (
                                            <StatusMark
                                                tone={
                                                    release.verification.ok
                                                        ? 'live'
                                                        : 'fault'
                                                }
                                                word={
                                                    release.verification.ok
                                                        ? 'Answered'
                                                        : 'Did not answer'
                                                }
                                            />
                                        ),
                                    },
                                    {
                                        label: 'Checked',
                                        value: (
                                            <Time
                                                value={
                                                    release.verification
                                                        .checkedAt
                                                }
                                            />
                                        ),
                                    },
                                    {
                                        label: 'Status code',
                                        value:
                                            release.verification.statusCode ===
                                            null
                                                ? null
                                                : String(
                                                      release.verification
                                                          .statusCode
                                                  ),
                                    },
                                    {
                                        label: 'Address',
                                        value: release.verification.url,
                                        mono: true,
                                    },
                                    {
                                        label: 'Problem',
                                        value: release.verification.error,
                                        hidden:
                                            release.verification.error === null,
                                    },
                                ]}
                            />
                        )}
                    </Panel>
                </div>
            </div>

            <ReplicasPanel
                key={`replicas-${release.id}`}
                serviceId={release.serviceId}
                deploymentId={release.id}
                inFlight={release.inFlight}
                revision={revision}
            />

            <ScaleControl
                serviceId={release.serviceId}
                serviceName={release.serviceName}
            />

            <LogsPanel
                key={`logs-${release.id}`}
                releaseId={release.id}
                serviceId={release.serviceId}
                inFlight={release.inFlight}
                revision={revision}
            />

            <div id="comments" className="scroll-mt-4">
                <CommentPanel
                    projectId={release.projectId}
                    resourceKind="release"
                    resourceId={release.id}
                />
            </div>

            <div id="rollbacks" className="scroll-mt-4">
                <Panel
                    title="Rollbacks"
                    meta={
                        release.notChecked.includes('rollbacks')
                            ? undefined
                            : String(release.rollbacks.length)
                    }
                >
                    {release.notChecked.includes('rollbacks') ? (
                        <div className="p-4">
                            <NotChecked
                                sources={['rollback history']}
                                onRetry={refresh}
                            />
                        </div>
                    ) : release.rollbacks.length === 0 ? (
                        <EmptyState
                            title="No rollbacks involve this deployment"
                            hint={
                                rollbackUnread
                                    ? 'Rollback options could not be read, so none is offered above.'
                                    : chosenTarget === undefined
                                      ? 'There is no earlier live deployment of this service in this environment to restore.'
                                      : 'Roll back from the actions above if this deployment should not stay live.'
                            }
                        />
                    ) : (
                        <ul className="divide-border divide-y">
                            {release.rollbacks.map((entry) => (
                                <li
                                    key={entry.id}
                                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <p className="text-sm">
                                            From{' '}
                                            <AppLink
                                                href={ReleasesReleaseId({
                                                    releaseId:
                                                        entry.fromReleaseId,
                                                })}
                                                className="font-medium hover:underline"
                                            >
                                                {entry.fromReleaseId.slice(
                                                    0,
                                                    8
                                                )}
                                            </AppLink>{' '}
                                            to{' '}
                                            <AppLink
                                                href={ReleasesReleaseId({
                                                    releaseId:
                                                        entry.toReleaseId,
                                                })}
                                                className="font-medium hover:underline"
                                            >
                                                {entry.toReleaseId.slice(0, 8)}
                                            </AppLink>
                                        </p>
                                        {entry.reason === null ? null : (
                                            <p className="text-muted-foreground text-sm">
                                                {entry.reason}
                                            </p>
                                        )}
                                        {entry.errorMessage === null ? null : (
                                            <p className="text-sm">
                                                {entry.errorMessage}
                                            </p>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <span className="text-muted-foreground text-sm">
                                            <Time value={entry.createdAt} />
                                        </span>
                                        <StatusMark
                                            tone={
                                                entry.status === 'completed'
                                                    ? 'live'
                                                    : entry.status === 'failed'
                                                      ? 'fault'
                                                      : entry.status ===
                                                          'cancelled'
                                                        ? 'idle'
                                                        : 'motion'
                                            }
                                            word={
                                                entry.status === 'completed'
                                                    ? 'Completed'
                                                    : entry.status === 'failed'
                                                      ? 'Failed'
                                                      : entry.status ===
                                                          'cancelled'
                                                        ? 'Cancelled'
                                                        : entry.status ===
                                                            'in_progress'
                                                          ? 'In progress'
                                                          : 'Pending'
                                            }
                                        />
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
            </div>

            <ConfirmDialog
                open={cancelOpen}
                onOpenChange={(next) => {
                    setCancelOpen(next)
                    if (!next) setCancelReason('')
                }}
                title={`Cancel the deployment of ${releaseTitle(release)}?`}
                consequence={
                    cancelConsequence?.summary ??
                    'The deployment stops where it is and is recorded as cancelled. A build or rollout already under way is interrupted.'
                }
                confirmLabel="Cancel deployment"
                onConfirm={() =>
                    cancel.mutateAsync({
                        id: release.id,
                        ...(cancelReason.trim() === ''
                            ? {}
                            : { reason: cancelReason.trim() }),
                    })
                }
                pending={cancel.pending}
            >
                {cancelConsequence?.stays !== undefined ? (
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        {cancelConsequence.stays.map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                ) : null}
                {cancel.error !== null ? (
                    <InlineAlert tone="danger" title="Cancel failed">
                        {errorMessage(cancel.error)}
                    </InlineAlert>
                ) : null}
                <Field
                    label="Reason"
                    optional
                    hint="Stored with the cancellation, so the record says why it stopped."
                >
                    <Textarea
                        rows={3}
                        value={cancelReason}
                        onChange={(event) => {
                            setCancelReason(event.target.value)
                        }}
                    />
                </Field>
            </ConfirmDialog>

            <ConfirmDialog
                open={rollbackOpen && chosenTarget !== undefined}
                onOpenChange={(next) => {
                    setRollbackOpen(next)
                    if (!next) setRollbackReason('')
                }}
                title={`Roll back ${releaseTitle(release)}?`}
                consequence={
                    chosenTarget === undefined
                        ? ''
                        : `This deployment is replaced by ${chosenTarget.name}${
                              shortCommit(chosenTarget.commit) === null
                                  ? ''
                                  : ` (commit ${shortCommit(chosenTarget.commit) ?? ''})`
                          }, which was started ${new Date(chosenTarget.createdAt).toUTCString()}. Rolling forward again means deploying again.`
                }
                confirmLabel={
                    chosenTarget === undefined
                        ? 'Roll back'
                        : `Roll back to ${chosenTarget.name}`
                }
                destructive={false}
                onConfirm={() =>
                    chosenTarget === undefined
                        ? undefined
                        : rollback.mutateAsync({
                              id: release.id,
                              targetId: chosenTarget.id,
                              ...(rollbackReason.trim() === ''
                                  ? {}
                                  : { reason: rollbackReason.trim() }),
                          })
                }
                pending={rollback.pending}
            >
                {rollbackConsequence?.neverRestores !== undefined ? (
                    <div className="space-y-1">
                        <p className="text-sm font-medium">
                            This rollback never restores:
                        </p>
                        <ul className="list-disc space-y-1 pl-5 text-sm">
                            {rollbackConsequence.neverRestores.map((line) => (
                                <li key={line}>{line}</li>
                            ))}
                        </ul>
                    </div>
                ) : null}
                {rollback.error !== null ? (
                    <InlineAlert tone="danger" title="Rollback failed">
                        {errorMessage(rollback.error)}
                    </InlineAlert>
                ) : null}
                {rollbackTargets.length > 1 ? (
                    <Field label="Restore">
                        <Select
                            value={chosenTarget?.id}
                            onValueChange={setTargetId}
                            options={rollbackTargets.map((target) => {
                                const description = sourceLabel(
                                    null,
                                    target.commit
                                )
                                return {
                                    value: target.id,
                                    label: target.name,
                                    ...(description === null
                                        ? {}
                                        : { description }),
                                }
                            })}
                        />
                    </Field>
                ) : null}
                <Field
                    label="Reason"
                    optional
                    hint="Stored with the rollback, so the record says why it happened."
                >
                    <Textarea
                        rows={3}
                        value={rollbackReason}
                        onChange={(event) => {
                            setRollbackReason(event.target.value)
                        }}
                    />
                </Field>
            </ConfirmDialog>

            <ConfirmDialog
                open={retryOpen}
                onOpenChange={setRetryOpen}
                title={`Retry the deployment of ${releaseTitle(release)}?`}
                consequence={
                    retryConsequence?.summary ??
                    'A new deployment is started from this deployment. This deployment keeps its own record and outcome.'
                }
                confirmLabel="Retry deployment"
                destructive={false}
                onConfirm={() => retry.mutateAsync({ id: release.id })}
                pending={retry.pending}
            >
                {retryConsequence?.reuses !== undefined ? (
                    <p className="text-sm">Reuses {retryConsequence.reuses}.</p>
                ) : null}
                {retryConsequence?.stays !== undefined ? (
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        {retryConsequence.stays.map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                ) : null}
                {retry.error !== null ? (
                    <InlineAlert tone="danger" title="Retry failed">
                        {errorMessage(retry.error)}
                    </InlineAlert>
                ) : null}
            </ConfirmDialog>

            <FormSheet
                open={replayOpen}
                onOpenChange={(next) => {
                    setReplayOpen(next)
                    if (!next) setReplayReason('')
                }}
                title={`Replay ${releaseTitle(release)}`}
                description="The runtime copies this deployment's sealed manifest and queues it again. Nothing is rebuilt."
                submitLabel="Replay this build"
                pending={replay.pending}
                error={
                    replay.error === null
                        ? undefined
                        : errorMessage(replay.error)
                }
                onSubmit={(event) => {
                    event.preventDefault()
                    replay.mutate({
                        id: release.id,
                        ...(replayReason.trim() === ''
                            ? {}
                            : { reason: replayReason.trim() }),
                    })
                }}
            >
                <Field
                    label="Reason"
                    optional
                    hint="Stored with the replay, so the record says why."
                >
                    <Textarea
                        rows={3}
                        maxLength={500}
                        value={replayReason}
                        onChange={(event) => {
                            setReplayReason(event.target.value)
                        }}
                    />
                </Field>
            </FormSheet>

            <RedeploySourceSheet
                release={release}
                open={redeployOpen}
                onOpenChange={setRedeployOpen}
            />

            <PassportSheet
                release={release}
                open={passportOpen}
                onOpenChange={setPassportOpen}
            />

            <ConfirmDialog
                open={approveOpen}
                onOpenChange={(next) => {
                    setApproveOpen(next)
                    if (!next) setApproveComment('')
                }}
                title={`Approve the deployment of ${releaseTitle(release)}?`}
                consequence={
                    approval !== null && approval.requiredApprovals > 1
                        ? `This records your approval (${approvalProgressLabel({
                              approvals: approval.approvals + 1,
                              requiredApprovals: approval.requiredApprovals,
                          })}). The deployment starts when the remaining distinct approvers approve; until then it stays in the approval queue.`
                        : 'The deployment leaves the approval queue and starts building.'
                }
                confirmLabel="Approve deployment"
                destructive={false}
                onConfirm={() =>
                    approve.mutateAsync({
                        id: release.id,
                        ...(approveComment.trim() === ''
                            ? {}
                            : { comment: approveComment.trim() }),
                    })
                }
                pending={approve.pending}
            >
                <Field
                    label="Comment"
                    optional
                    hint="Stored with your approval, so the record says why."
                >
                    <Textarea
                        rows={3}
                        maxLength={2000}
                        value={approveComment}
                        onChange={(event) => {
                            setApproveComment(event.target.value)
                        }}
                    />
                </Field>
            </ConfirmDialog>

            {promotion.state === 'allowed' ? (
                <PromoteRelease
                    release={release}
                    title={releaseTitle(release)}
                    open={promoteOpen}
                    onOpenChange={setPromoteOpen}
                    onStarted={open}
                />
            ) : null}

            <FormSheet
                open={rejectOpen}
                onOpenChange={(next) => {
                    setRejectOpen(next)
                    if (!next) rejectForm.reset()
                }}
                title={`Reject the deployment of ${releaseTitle(release)}`}
                description="The deployment is stopped and recorded as rejected, with your reason."
                submitLabel="Reject deployment"
                pending={reject.pending}
                error={
                    reject.error === null
                        ? undefined
                        : errorMessage(reject.error)
                }
                onSubmit={rejectForm.submit((values) => {
                    reject.mutate({
                        id: release.id,
                        reason: values.reason.trim(),
                    })
                })}
            >
                <Field
                    label="Reason"
                    error={rejectForm.error('reason')}
                    required
                >
                    <Textarea rows={4} {...rejectForm.bind('reason')} />
                </Field>
            </FormSheet>

            <FormSheet
                open={breakGlassOpen}
                onOpenChange={(next) => {
                    setBreakGlassOpen(next)
                    if (!next) breakGlassForm.reset()
                }}
                title={`Break glass for ${releaseTitle(release)}`}
                description="This releases the deployment without the remaining approvals. It is recorded in the audit trail, and it needs a reason."
                submitLabel="Break glass"
                pending={breakGlass.pending}
                error={
                    breakGlass.error === null
                        ? undefined
                        : errorMessage(breakGlass.error)
                }
                onSubmit={breakGlassForm.submit((values) => {
                    breakGlass.mutate({
                        id: release.id,
                        reason: values.reason.trim(),
                    })
                })}
            >
                <InlineAlert tone="danger" title="This skips the approval gate">
                    The deployment starts without every approval the policy asks
                    for. The reason below is written to the audit trail with
                    your name.
                </InlineAlert>
                <Field
                    label="Reason"
                    error={breakGlassForm.error('reason')}
                    hint="Stored with the decision, so the record says why the gate was skipped."
                    required
                >
                    <Textarea rows={4} {...breakGlassForm.bind('reason')} />
                </Field>
            </FormSheet>
        </PageFrame>
    )
}

/** A running release's usage, streamed while it rolls out (never polled). */
function LiveUsage({
    containerId,
    live,
}: {
    containerId: string | null
    live: boolean
}) {
    const usage = useLiveUsage(containerId, live)
    if (!live || containerId === null) return null
    const tone = usage.streaming ? 'bg-emerald-500' : 'bg-muted-foreground/40'
    return (
        <span className="text-muted-foreground inline-flex items-center gap-2 text-xs">
            <span aria-hidden className={`size-1.5 rounded-full ${tone}`} />
            {usage.cpu === null
                ? 'Usage…'
                : `CPU ${usage.cpu.toFixed(0)}% · MEM ${(usage.memory ?? 0).toFixed(0)}%`}
        </span>
    )
}

const LEVEL_OPTIONS = [
    { value: 'all', label: 'Every level' },
    { value: 'error', label: 'Errors' },
    { value: 'warn', label: 'Warnings' },
    { value: 'info', label: 'Info' },
] as const

const SOURCE_OPTIONS = [
    { value: 'deployment', label: 'Deployment' },
    { value: 'replicas', label: 'Replicas' },
] as const

type LogSource = (typeof SOURCE_OPTIONS)[number]['value']
type LogLevelFilter = (typeof LEVEL_OPTIONS)[number]['value']

/** A local wall-clock time with milliseconds: log rows need the sub-second part. */
function clock(at: string): string {
    const date = new Date(at)
    if (Number.isNaN(date.getTime())) return at
    const pad = (value: number, size = 2) => String(value).padStart(size, '0')
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

/** The visible replica lines as a text file; the panel already holds them, so no API. */
function replicaLogText(
    lines: readonly {
        at: string
        level: string
        containerName: string
        text: string
    }[]
): string {
    return `${lines
        .map(
            (line) =>
                `${line.at} ${line.level.toUpperCase().padEnd(5)} ${line.containerName} ${line.text}`
        )
        .join('\n')}\n`
}

function downloadText(filename: string, text: string) {
    const url = URL.createObjectURL(
        new Blob([text], { type: 'text/plain;charset=utf-8' })
    )
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.append(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
}

/**
 * The release's output, in two modes: its lifecycle log (the record the runtime writes while
 * it builds and rolls out) and the replicas' container output, read through the observability
 * procedures for this deployment only. An in-flight deployment is followed on its stream; a
 * settled one is read once. Pausing never hides what is already on screen.
 */
function LogsPanel({
    releaseId,
    serviceId,
    inFlight,
    revision,
}: {
    releaseId: string
    serviceId: string
    inFlight: boolean
    /** Changes when the deployment settles: re-read and re-subscribe the replicas. */
    revision: string
}) {
    const [source, setSource] = useState<LogSource>('deployment')
    const [level, setLevel] = useState<LogLevelFilter>('all')
    const [phase, setPhase] = useState('all')
    const [search, setSearch] = useState('')
    const [paused, setPaused] = useState(false)
    const [frozen, setFrozen] = useState<ReleaseLogs['lines'] | null>(null)
    const [replicaSelection, setReplicaSelection] = useState<
        readonly string[] | null
    >(null)

    const filter = {
        ...(level === 'all' ? {} : { level }),
        ...(phase === 'all' ? {} : { phase }),
    }
    // A live release is a stream, not a poll: the connection stays open and appends.
    // A settled one is read once — its log will not grow.
    const stream = useReleaseLogStream(releaseId, filter, inFlight)
    const history = useReleaseLogs(releaseId, filter, !inFlight)
    const download = useDownloadReleaseLogs()

    // Replica output is a per-container stream; an explicit empty selection means "none",
    // which is different from "all" and must not tail every container of the service.
    const replicas = useServiceLogStream(serviceId, {
        deploymentId: releaseId,
        enabled: source === 'replicas',
        pauseBehavior: 'freeze',
        revision,
        ...(replicaSelection === null ? {} : { containers: replicaSelection }),
    })
    const available = replicas.containers
    const allSelected = replicaSelection === null
    const explicitSelection = replicaSelection ?? []
    const selectedIds = allSelected
        ? available.map((container) => container.id)
        : available
              .filter((container) => explicitSelection.includes(container.id))
              .map((container) => container.id)
    const noneSelected =
        replicaSelection !== null && replicaSelection.length === 0
    const shownSources = allSelected ? available.length : selectedIds.length
    const allState =
        allSelected ||
        (available.length > 0 && selectedIds.length === available.length)
            ? true
            : selectedIds.length === 0
              ? false
              : 'indeterminate'

    const toggleReplica = (id: string, checked: boolean) => {
        const base =
            replicaSelection ?? available.map((container) => container.id)
        const next = checked
            ? [...new Set([...base, id])]
            : base.filter((value) => value !== id)
        const coversAll =
            available.length > 0 &&
            available.every((container) => next.includes(container.id))
        setReplicaSelection(coversAll ? null : next)
    }

    const deploymentLines = useMemo<LogLine[]>(() => {
        const entries = inFlight
            ? paused && frozen !== null
                ? frozen
                : stream.lines
            : (history.data?.lines ?? [])
        const needle = search.trim().toLowerCase()
        return entries
            .flatMap((line) => splitLogBatch(line))
            .filter(
                (line) =>
                    needle === '' || line.text.toLowerCase().includes(needle)
            )
            .map((line) => ({
                id: line.id,
                at: clock(line.at),
                level: line.level,
                text: line.text,
            }))
    }, [inFlight, paused, frozen, stream.lines, history.data, search])

    const replicaEntries = useMemo(() => {
        const needle = search.trim().toLowerCase()
        return replicas.lines
            .filter((line) => level === 'all' || line.level === level)
            .flatMap((line) => splitLogBatch(line))
            .filter(
                (line) =>
                    needle === '' || line.text.toLowerCase().includes(needle)
            )
    }, [replicas.lines, level, search])

    const labelReplicas = shownSources > 1
    const replicaLines = useMemo<LogLine[]>(
        () =>
            replicaEntries.map((line) => ({
                id: line.id,
                at: clock(line.at),
                level: line.level,
                text: labelReplicas
                    ? `[${line.containerName}] ${line.text}`
                    : line.text,
            })),
        [replicaEntries, labelReplicas]
    )

    const deploymentFiltering =
        search.trim() !== '' || level !== 'all' || phase !== 'all'
    const replicaFiltering = search.trim() !== '' || level !== 'all'
    const isPaused = source === 'replicas' ? replicas.paused : paused
    const canPause = source === 'replicas' || inFlight

    const togglePause = () => {
        if (source === 'replicas') {
            replicas.setPaused(!replicas.paused)
            return
        }
        if (paused) {
            setPaused(false)
            setFrozen(null)
            return
        }
        setFrozen(stream.lines)
        setPaused(true)
    }

    const status =
        source === 'replicas'
            ? replicas.error !== null
                ? {
                      tone: replicas.retrying
                          ? ('motion' as const)
                          : ('fault' as const),
                      word: replicas.retrying ? 'Reconnecting…' : 'Stream lost',
                  }
                : replicas.paused
                  ? { tone: 'idle' as const, word: 'Paused' }
                  : replicas.streaming
                    ? { tone: 'live' as const, word: 'Streaming' }
                    : { tone: 'idle' as const, word: 'Not streaming' }
            : !inFlight
              ? { tone: 'idle' as const, word: 'Finished' }
              : stream.failed
                ? { tone: 'motion' as const, word: 'Reconnecting…' }
                : stream.streaming
                  ? { tone: 'live' as const, word: 'Streaming' }
                  : { tone: 'motion' as const, word: 'Following live' }

    const phaseOptions = [
        { value: 'all', label: 'Every phase' },
        ...(history.data?.phases ?? []).map((name) => ({
            value: name,
            label: name,
        })),
        ...(phase !== 'all' && !(history.data?.phases ?? []).includes(phase)
            ? [{ value: phase, label: phase }]
            : []),
    ]

    const meta =
        source === 'replicas'
            ? `${String(replicaLines.length)} rows${
                  shownSources === 0
                      ? ''
                      : ` · ${String(shownSources)} replica${shownSources === 1 ? '' : 's'}`
              }`
            : `${String(deploymentLines.length)} rows${
                  !inFlight && history.data?.hasOlder === true
                      ? ` · newest of ${String(history.data.total)}`
                      : ''
              }`

    const emptyLabel =
        source === 'replicas'
            ? noneSelected
                ? 'No replicas selected. Tick at least one replica to follow its output.'
                : replicas.loading
                  ? 'Reading the replicas’ recent output…'
                  : available.length === 0
                    ? inFlight
                        ? 'No replicas yet. Lines appear here once the deployment starts them.'
                        : 'No replicas are linked to this deployment. Its lifecycle log may explain why.'
                    : replicaFiltering
                      ? 'No replica line matches this search and level.'
                      : 'No replica output yet. Lines appear here as the replicas write them.'
            : deploymentFiltering
              ? 'No log line matches this search, level and phase.'
              : 'This deployment has not written any log lines yet.'

    return (
        <Panel
            title="Logs"
            meta={meta}
            actions={
                source === 'replicas' ? (
                    <Button
                        variant="secondary"
                        size="sm"
                        iconStart={<Download aria-hidden />}
                        disabled={replicaLines.length === 0}
                        onClick={() => {
                            downloadText(
                                `deployment-${releaseId}-replicas.log`,
                                replicaLogText(replicaEntries)
                            )
                        }}
                    >
                        Download logs
                    </Button>
                ) : (
                    <Button
                        variant="secondary"
                        size="sm"
                        iconStart={<Download aria-hidden />}
                        loading={download.pending}
                        onClick={() => {
                            download.mutate({ id: releaseId })
                        }}
                    >
                        Download logs
                    </Button>
                )
            }
        >
            <div className="border-border flex flex-wrap items-center gap-3 border-b px-4 py-3">
                <SegmentedControl
                    aria-label="Log source"
                    size="sm"
                    value={source}
                    onValueChange={(value) => {
                        setSource(value as LogSource)
                    }}
                    options={SOURCE_OPTIONS}
                />
                <SearchInput
                    className="max-w-xs"
                    aria-label="Search the logs"
                    placeholder="Search the logs"
                    value={search}
                    onValueChange={setSearch}
                    debounceMs={200}
                />
                <Select
                    aria-label="Log level"
                    className="w-40"
                    value={level}
                    onValueChange={(value) => {
                        setLevel(value as LogLevelFilter)
                    }}
                    options={LEVEL_OPTIONS}
                />
                {source === 'deployment' ? (
                    <Select
                        aria-label="Phase"
                        className="w-44"
                        value={phase}
                        onValueChange={setPhase}
                        options={phaseOptions}
                    />
                ) : null}
                <Button
                    variant="secondary"
                    size="sm"
                    disabled={!canPause}
                    iconStart={
                        isPaused ? <Play aria-hidden /> : <Pause aria-hidden />
                    }
                    onClick={togglePause}
                >
                    {isPaused ? 'Resume' : 'Pause'}
                </Button>
                <StatusMark tone={status.tone} word={status.word} />
            </div>

            {source === 'replicas' ? (
                <div
                    role="group"
                    aria-label="Replicas to follow"
                    className="border-border flex flex-wrap items-start gap-x-5 gap-y-2 border-b px-4 py-3"
                >
                    <Checkbox
                        checked={allState}
                        onCheckedChange={(checked) => {
                            setReplicaSelection(checked ? null : [])
                        }}
                        label="All replicas"
                    />
                    {available.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {replicas.loading
                                ? 'Reading the replicas…'
                                : 'No replica is linked yet.'}
                        </p>
                    ) : (
                        available.map((container) => (
                            <Checkbox
                                key={container.id}
                                checked={selectedIds.includes(container.id)}
                                onCheckedChange={(checked) => {
                                    toggleReplica(container.id, checked)
                                }}
                                label={
                                    <span className="font-mono">
                                        {container.name}
                                    </span>
                                }
                            />
                        ))
                    )}
                </div>
            ) : null}

            {source === 'replicas' && replicas.readError !== null ? (
                <ReadError
                    what="this deployment’s replicas"
                    onRetry={replicas.refresh}
                />
            ) : null}

            {source === 'replicas' && replicas.notChecked.length > 0 ? (
                <div className="border-border border-b px-4 py-3">
                    <NotChecked
                        sources={replicas.notChecked}
                        onRetry={replicas.refresh}
                    />
                </div>
            ) : null}

            {source === 'replicas' && replicas.denied.length > 0 ? (
                <div className="border-border border-b px-4 py-3">
                    <InlineAlert
                        tone="warn"
                        title={`Not allowed to read: ${listSources(replicas.denied)}`}
                    >
                        Output from these sources is missing, which is not the
                        same as no output.
                    </InlineAlert>
                </div>
            ) : null}

            {source === 'replicas' && replicas.error !== null ? (
                <div className="border-border border-b px-4 py-3">
                    <InlineAlert
                        tone="warn"
                        title={
                            replicas.retrying
                                ? 'Reconnecting to the replica log stream'
                                : 'The replica log stream stopped'
                        }
                        action={
                            <Button
                                size="sm"
                                onClick={() => {
                                    replicas.reconnect()
                                }}
                            >
                                Reconnect
                            </Button>
                        }
                    >
                        {replicas.error}
                        {replicas.retrying
                            ? ' Retrying with backoff…'
                            : ' Automatic retries stopped.'}
                    </InlineAlert>
                </div>
            ) : null}

            {source === 'replicas' && replicas.paused ? (
                <p className="text-muted-foreground border-border border-b px-4 py-2 text-xs">
                    Paused. The live stream stays connected and buffers new
                    lines; they appear when you resume.
                </p>
            ) : null}

            {source === 'deployment' && paused ? (
                <p className="text-muted-foreground border-border border-b px-4 py-2 text-xs">
                    Paused. The stream kept running; lines written while paused
                    appear when you resume.
                </p>
            ) : null}

            {source === 'deployment' && !inFlight && history.isPending ? (
                <SkeletonRows rows={6} />
            ) : source === 'deployment' &&
              !inFlight &&
              history.isError &&
              history.data === undefined ? (
                <ReadError
                    what="the logs"
                    onRetry={() => void history.refetch()}
                />
            ) : (
                <LogViewer
                    label={
                        source === 'replicas'
                            ? 'Replica logs'
                            : 'Deployment logs'
                    }
                    lines={
                        source === 'replicas' ? replicaLines : deploymentLines
                    }
                    query={search}
                    lineNumbers
                    defaultFollow={source === 'replicas' || inFlight}
                    emptyLabel={emptyLabel}
                    className="rounded-none border-0"
                />
            )}
        </Panel>
    )
}

/**
 * The failure diagnosis: deterministic advice from the release's own error, a
 * bounded window of its log and its recorded metadata. It never starts a retry
 * or a rollback; the only controls are the ones elsewhere on the page.
 */
function DiagnosisPanel({
    diagnosis,
    pending,
    error,
    onDiagnose,
}: {
    diagnosis: ReleaseDiagnosis | undefined
    pending: boolean
    error: Error | null
    onDiagnose: () => void
}) {
    // Before the person asks, there is no panel: the header button is the action.
    if (diagnosis === undefined && !pending && error === null) return null

    return (
        <Panel
            title="Failure diagnosis"
            description="Advice from the recorded error, a bounded window of the log and the deployment metadata. Nothing here retries or rolls back the deployment."
            meta={
                diagnosis === undefined
                    ? undefined
                    : diagnosisCount(diagnosis.findings)
            }
            padded
        >
            {pending ? (
                <SkeletonRows rows={4} />
            ) : error !== null ? (
                <ReadError what="the failure diagnosis" onRetry={onDiagnose} />
            ) : diagnosis === undefined ? null : (
                <div className="space-y-4">
                    {diagnosis.findings.length === 0 ? (
                        <InlineAlert
                            tone="info"
                            title="No specific pattern matched"
                        >
                            {diagnosis.note ??
                                'The recorded evidence does not support a specific cause.'}
                        </InlineAlert>
                    ) : (
                        <ol className="divide-border divide-y">
                            {diagnosis.findings.map((finding) => (
                                <DiagnosisFinding
                                    key={finding.code}
                                    finding={finding}
                                />
                            ))}
                        </ol>
                    )}
                    <p className="text-muted-foreground max-w-prose text-sm">
                        Inspected {diagnosis.scannedLines} recent log{' '}
                        {diagnosis.scannedLines === 1 ? 'line' : 'lines'}
                        {diagnosis.logsTruncated
                            ? '; this is the newest window and the deployment has more log'
                            : ''}
                        . Diagnosis is advice: no retry or rollback was started.
                    </p>
                </div>
            )}
        </Panel>
    )
}

function DiagnosisFinding({ finding }: { finding: ReleaseDiagnosisFinding }) {
    const severity = DIAGNOSIS_SEVERITY[finding.severity]
    return (
        <li className="space-y-3 py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-3">
                <StatusBadge tone={severity.tone} word={severity.word} />
                <h3 className="font-medium">{finding.title}</h3>
            </div>
            <p className="max-w-prose text-sm">{finding.cause}</p>
            <div className="space-y-1">
                <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    Evidence
                </p>
                <ul className="space-y-1">
                    {finding.evidence.map((evidence, index) => (
                        <li
                            key={`${finding.code}-${String(index)}`}
                            className="border-border rounded-lg border border-dashed px-3 py-2"
                        >
                            <p className="text-muted-foreground text-xs">
                                {diagnosisEvidenceSource(evidence)}
                            </p>
                            <p className="mt-1 font-mono text-xs break-words">
                                {evidence.text}
                            </p>
                        </li>
                    ))}
                </ul>
            </div>
            <div className="space-y-1">
                <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    Next actions
                </p>
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                    {finding.nextActions.map((action) => (
                        <li key={action}>{action}</li>
                    ))}
                </ol>
            </div>
        </li>
    )
}

const SECURITY_SCAN_VERDICT: Record<
    ReleaseSecurityScan['status'],
    {
        tone: 'live' | 'motion' | 'fault' | 'idle'
        word: string
        description: string
    }
> = {
    blocked: {
        tone: 'fault',
        word: 'Blocked',
        description:
            'The image reached the severity threshold, so the deployment was stopped before the runtime started.',
    },
    warning: {
        tone: 'motion',
        word: 'Warning',
        description:
            'A scanner failed and the policy allowed the deployment to continue; its findings may be incomplete.',
    },
    passed: {
        tone: 'live',
        word: 'Passed',
        description:
            'The image was scanned and nothing reached the severity threshold.',
    },
    disabled: {
        tone: 'idle',
        word: 'Disabled',
        description:
            'The sealed policy had the scan gate off, so no scan ran for this deployment.',
    },
}

const SECURITY_SEVERITY_ORDER = [
    'critical',
    'high',
    'medium',
    'low',
    'negligible',
    'unknown',
] as const

function SecurityScanPanel({ scan }: { scan: ReleaseSecurityScan | null }) {
    if (scan === null) {
        return (
            <Panel title="Image security scan" padded>
                <p className="text-muted-foreground max-w-prose text-sm">
                    No image-scan verdict was recorded for this deployment. A
                    deployment built before the scan gate, or one whose build
                    did not run, has none; nothing is assumed.
                </p>
            </Panel>
        )
    }

    const verdict = SECURITY_SCAN_VERDICT[scan.status]
    const findings = SECURITY_SEVERITY_ORDER.filter(
        (severity) => scan.counts[severity] > 0
    )
        .map((severity) => `${severity} ${String(scan.counts[severity])}`)
        .join(', ')

    return (
        <Panel
            title="Image security scan"
            description={verdict.description}
            padded
        >
            <KeyValueList
                items={[
                    {
                        label: 'Verdict',
                        value: (
                            <StatusMark
                                tone={verdict.tone}
                                word={verdict.word}
                            />
                        ),
                    },
                    {
                        label: 'Threshold',
                        value: `${scan.threshold} and above`,
                    },
                    {
                        label: 'Findings',
                        value:
                            scan.totalFindings === 0
                                ? 'None found'
                                : `${String(scan.totalFindings)} total${
                                      findings === '' ? '' : ` (${findings})`
                                  }`,
                    },
                    {
                        label: 'Scanners',
                        value:
                            scan.scanners.length === 0
                                ? 'None reported'
                                : scan.scanners.join(', '),
                    },
                    {
                        label: 'Scanned',
                        value:
                            scan.scannedAt === null ? (
                                'No scan ran'
                            ) : (
                                <Time value={scan.scannedAt} />
                            ),
                    },
                    {
                        label: 'On scanner error',
                        value: scan.failOnScannerError
                            ? 'Blocks the deployment'
                            : 'Continues with a warning',
                    },
                    ...(scan.skipReason === undefined ||
                    scan.skipReason === null
                        ? []
                        : [
                              {
                                  label: 'Why no scan ran',
                                  value: scan.skipReason,
                              },
                          ]),
                ]}
            />
            {scan.status === 'blocked' ? (
                <p className="text-muted-foreground mt-4 max-w-prose text-sm">
                    Counts and scanner names are recorded on the deployment; the
                    individual findings are on the image&apos;s security scan,
                    not copied here.
                </p>
            ) : null}
        </Panel>
    )
}

function ReleaseComparisonPanel({
    comparison,
}: {
    comparison: ReleaseComparison
}) {
    const environmentRows = [
        {
            label: 'Added',
            keys: comparison.environment.added,
            className: 'border-live/40 text-live',
        },
        {
            label: 'Removed',
            keys: comparison.environment.removed,
            className: 'border-fault/40 text-fault',
        },
        {
            label: 'Changed',
            keys: comparison.environment.changed,
            className: 'border-motion/40 text-motion',
        },
    ].filter((row) => row.keys.length > 0)

    return (
        <Panel
            title="Changes since the previous deployment"
            description="What this deployment changed against the last successful deployment in the same environment."
            padded
            actions={
                <AppLink
                    href={ReleasesReleaseId({
                        releaseId: comparison.previousReleaseId,
                    })}
                    className="text-sm font-medium underline underline-offset-2"
                >
                    Open previous
                </AppLink>
            }
        >
            <div className="grid gap-6 lg:grid-cols-2">
                <KeyValueList
                    items={[
                        {
                            label: 'Commit',
                            value:
                                comparison.commit === null ? (
                                    'No commit recorded'
                                ) : (
                                    <span className="inline-flex flex-wrap items-center gap-2">
                                        {comparison.commit.from === null ? (
                                            <span className="text-muted-foreground">
                                                unknown
                                            </span>
                                        ) : (
                                            <MonoId
                                                value={comparison.commit.from}
                                                short={7}
                                            />
                                        )}
                                        <span className="text-muted-foreground">
                                            →
                                        </span>
                                        {comparison.commit.to === null ? (
                                            <span className="text-muted-foreground">
                                                unknown
                                            </span>
                                        ) : (
                                            <MonoId
                                                value={comparison.commit.to}
                                                short={7}
                                            />
                                        )}
                                    </span>
                                ),
                        },
                        {
                            label: 'Branch',
                            value: comparison.branch.changed
                                ? `${comparison.branch.from ?? 'unknown'} → ${comparison.branch.to ?? 'unknown'}`
                                : (comparison.branch.to ?? 'Same branch'),
                        },
                        {
                            label: 'Image',
                            value: comparison.image.changed
                                ? 'Changed'
                                : 'Unchanged',
                        },
                        {
                            label: 'Sealed plan',
                            value: comparison.planHash.changed
                                ? 'Plan hash changed'
                                : 'Plan hash unchanged',
                        },
                    ]}
                />
                <div>
                    <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
                        Environment keys
                    </p>
                    {environmentRows.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No environment key changes.
                        </p>
                    ) : (
                        <div className="space-y-3">
                            {environmentRows.map((row) => (
                                <div
                                    key={row.label}
                                    className="flex flex-wrap items-center gap-2"
                                >
                                    <span className="text-muted-foreground w-16 text-xs">
                                        {row.label}
                                    </span>
                                    {row.keys.map((key) => (
                                        <Badge
                                            key={`${row.label}-${key}`}
                                            className={row.className}
                                        >
                                            {key}
                                        </Badge>
                                    ))}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </Panel>
    )
}
