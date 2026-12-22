'use client'

import { useMemo, useState } from 'react'

import type {
    AccessReviewDecision,
    AccessReviewItem,
    AccessReviewRecurrence,
    AccessReviewScope,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    Dialog,
    DialogClose,
    DialogContent,
    EmptyState,
    errorMessage,
    Field,
    InlineAlert,
    MonoId,
    ProgressBar,
    ReadError,
    SegmentedControl,
    Select,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { useAccessCapabilities, useRoleCatalogue } from '@/domains/access/hooks'
import { REVIEW_CAMPAIGN_COPY } from '@/domains/access/models/review-campaign-copy'
import { flattenReviewCampaigns } from '@/domains/access/models/review-campaign-paging'
import { roleScopeLabel } from '@/domains/access/models/role-model'
import {
    useAccessReview,
    useAccessReviews,
    useCancelAccessReview,
    useCompleteAccessReview,
    useCreateAccessReview,
    useDecideReviewItem,
    useExportAccessReview,
    useRemindReview,
    useReviewerDirectory,
    useReviewReminders,
    useRetryAccessReview,
    useReviewProjects,
    useStartAccessReview,
} from '@/domains/access-extras/hooks'
import {
    blockedReviewersOf,
    canAssignReviewer,
    isRealSubjectUserId,
    recurrenceLabel,
    reminderDependencyNote,
    reminderRefusalReason,
    reminderStatusLabel,
    reviewerBlockedReason,
    reviewersLabel,
    reviewersOf,
    reviewCampaignScope,
    reviewGrantLabel,
    reviewLastUsedLabel,
    reviewProgress,
    reviewStatusLabel,
} from '@/domains/access-extras/model'
import { REVIEW_COPY } from '@/domains/access-extras/review-copy'
import { ReminderSettingsPanel } from '@/domains/access-review/components/reminder-settings-panel'
import { ReviewerAssignmentsPanel } from '@/domains/access-review/components/reviewer-assignments-panel'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { AccessUsersUserId } from '@/routes'

const STATE = {
    review: param.string(),
    scope: param.string(),
    roleId: param.string(),
}

const RECURRENCE_OPTIONS: readonly {
    value: AccessReviewRecurrence
    label: string
}[] = [
    { value: 'none', label: 'One-off' },
    { value: 'monthly', label: 'Every month' },
    { value: 'quarterly', label: 'Every quarter' },
    { value: 'annual', label: 'Every year' },
]

/** A deadline date input is a calendar day; send the end of that day so the day is included. */
function dueAtOf(day: string): string | undefined {
    return day === '' ? undefined : `${day}T23:59:59.000Z`
}

function DecisionButtons({
    item,
    isYou,
    disabled,
    onDecide,
    onRevoke,
}: {
    item: AccessReviewItem
    isYou: boolean
    disabled: boolean
    onDecide: (decision: AccessReviewDecision) => void
    onRevoke: () => void
}) {
    // A platform role is held via `user.role`; there is no revocable grant row.
    const revokeBlocked =
        item.grantKind === 'platform_role' ||
        item.grantSnapshot.kind === 'platform_role' ||
        !item.grantSnapshot.revocable
    const revokeBlockedReason = revokeBlocked
        ? (item.grantSnapshot.revokeBlockedReason ??
          'This platform role cannot be revoked in a review.')
        : null
    return (
        <span className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
                <Button
                    size="sm"
                    variant={item.decision === 'keep' ? 'primary' : 'quiet'}
                    aria-pressed={item.decision === 'keep'}
                    disabled={disabled}
                    onClick={() => {
                        onDecide('keep')
                    }}
                >
                    Keep
                </Button>
                <Button
                    size="sm"
                    variant={item.decision === 'revoke' ? 'danger' : 'quiet'}
                    aria-pressed={item.decision === 'revoke'}
                    disabled={disabled || isYou || revokeBlocked}
                    title={
                        revokeBlockedReason ??
                        (isYou
                            ? 'You cannot revoke your own access in a review'
                            : undefined)
                    }
                    onClick={onRevoke}
                >
                    Revoke
                </Button>
                <Button
                    size="sm"
                    variant={item.decision === 'flag' ? 'primary' : 'quiet'}
                    aria-pressed={item.decision === 'flag'}
                    disabled={disabled}
                    onClick={() => {
                        onDecide('flag')
                    }}
                >
                    Flag
                </Button>
            </span>
            {revokeBlockedReason === null ? null : (
                <span className="text-muted-foreground block text-xs">
                    {revokeBlockedReason}
                </span>
            )}
        </span>
    )
}

/**
 * The create form.
 *
 * It asks only for what the server can honestly use: a name, the scope, the recurrence and an
 * optional deadline. The snapshot itself is taken by Start, so a review composed today never
 * reviews grants it never saw.
 */
function CreateReviewForm({
    viewerId,
    initialScope = 'organization',
    initialRoleId = '',
    onCreated,
    onCancel,
}: {
    viewerId: string
    initialScope?: AccessReviewScope
    initialRoleId?: string
    onCreated: (campaignId: string) => void
    onCancel: () => void
}) {
    const directory = useReviewerDirectory()
    const directoryReviewers = directory.data?.reviewers ?? []
    const [pickedReviewers, setPickedReviewers] = useState<string[] | null>(
        null
    )
    const viewerIsReviewer =
        viewerId !== '' &&
        directoryReviewers.some(
            (entry) => entry.id === viewerId && canAssignReviewer(entry)
        )
    const defaultReviewers = viewerIsReviewer ? [viewerId] : []
    const reviewers = pickedReviewers ?? defaultReviewers
    const [name, setName] = useState('')
    const [scope, setScope] = useState<AccessReviewScope>(initialScope)
    const [projectId, setProjectId] = useState('')
    const [roleId, setRoleId] = useState(initialRoleId)
    const [recurrence, setRecurrence] = useState<AccessReviewRecurrence>('none')
    const [dueDay, setDueDay] = useState('')
    const projects = useReviewProjects()
    const roles = useRoleCatalogue()
    const create = useCreateAccessReview((campaign) => {
        onCreated(campaign.id)
    })
    const projectOptions = (projects.data?.items ?? []).map((project) => ({
        value: project.id,
        label: project.name,
    }))
    const roleOptions = (roles.data?.roles ?? []).map((role) => ({
        value: role.id,
        label: role.label,
        description: `${roleScopeLabel(role.scope)}${role.holders === null ? '' : ` · ${String(role.holders)} ${role.holders === 1 ? 'holder' : 'holders'}`}`,
    }))
    const selectedReviewerNames = reviewersOf(
        reviewers,
        directoryReviewers
    ).map((entry) => (entry.known ? entry.name : `${entry.id} (unknown)`))
    const problem =
        name.trim() === ''
            ? 'Name the review'
            : reviewers.length === 0
              ? 'Select at least one reviewer'
              : scope === 'project' && projectId === ''
                ? 'Choose the project this review covers'
                : scope === 'role' && roleId.trim() === ''
                  ? 'Choose the role this review covers'
                  : undefined

    return (
        <div className="border-border space-y-4 rounded-lg border p-4">
            <div>
                <p className="font-medium">Start a review</p>
                <p className="text-muted-foreground text-sm">
                    The grants are frozen when you start the review. Undecided
                    grants block completion; a revoke that identity refuses
                    leaves the campaign open.
                </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Name"
                    required
                    hint="Shown in the list and export."
                >
                    <TextInput
                        value={name}
                        maxLength={120}
                        autoComplete="off"
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Scope" required>
                    <SegmentedControl
                        aria-label="Review scope"
                        value={scope}
                        onValueChange={(next) => {
                            setScope(
                                next === 'project' || next === 'role'
                                    ? next
                                    : 'organization'
                            )
                        }}
                        options={[
                            { value: 'organization', label: 'Organization' },
                            { value: 'project', label: 'Project' },
                            { value: 'role', label: 'Role' },
                        ]}
                    />
                </Field>
                {scope === 'project' ? (
                    <Field
                        label="Project"
                        required
                        hint="Project collaborators, group grants and role grants scoped to this project are reviewed."
                    >
                        <Select
                            value={projectId}
                            onValueChange={setProjectId}
                            options={projectOptions}
                            placeholder="Choose a project"
                        />
                    </Field>
                ) : null}
                {scope === 'role' ? (
                    <Field
                        label="Role"
                        required
                        hint="Only holders of this role are reviewed."
                    >
                        <Select
                            value={roleId}
                            onValueChange={setRoleId}
                            options={roleOptions}
                            placeholder="Choose a role"
                        />
                    </Field>
                ) : null}
                <Field label="Recurrence">
                    <Select
                        value={recurrence}
                        onValueChange={(next) => {
                            setRecurrence(next as AccessReviewRecurrence)
                        }}
                        options={[...RECURRENCE_OPTIONS]}
                    />
                </Field>
                <Field
                    label="Due date"
                    optional
                    hint="A recurring review without a due date uses the next period from today."
                >
                    <TextInput
                        type="date"
                        value={dueDay}
                        onChange={(event) => {
                            setDueDay(event.target.value)
                        }}
                    />
                </Field>
                <Field
                    label="Reviewers"
                    required
                    hint="Accounts asked to review. Reviewer ids are recorded on the campaign and carried to the next cycle."
                >
                    {directory.isError && directory.data === undefined ? (
                        <InlineAlert
                            tone="danger"
                            title="Reviewer directory could not be read"
                        >
                            Only organization members can be assigned as
                            reviewers. The review cannot be created until the
                            directory is read.
                        </InlineAlert>
                    ) : directory.isPending ? (
                        <p className="text-muted-foreground text-sm">
                            Reading the reviewer directory…
                        </p>
                    ) : directoryReviewers.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No organization members are available to review this
                            campaign.
                        </p>
                    ) : (
                        <div className="border-border max-h-40 space-y-1 overflow-y-auto rounded-lg border p-2">
                            {directoryReviewers.map((entry) => {
                                const blockedReason =
                                    reviewerBlockedReason(entry)
                                return (
                                    <label
                                        key={entry.id}
                                        className="flex flex-wrap items-center gap-2 text-sm"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={reviewers.includes(
                                                entry.id
                                            )}
                                            disabled={!canAssignReviewer(entry)}
                                            onChange={(event) => {
                                                const checked =
                                                    event.target.checked
                                                if (
                                                    checked &&
                                                    !canAssignReviewer(entry)
                                                ) {
                                                    return
                                                }
                                                setPickedReviewers(
                                                    (current) => {
                                                        const base =
                                                            current ??
                                                            defaultReviewers
                                                        if (checked) {
                                                            return base.includes(
                                                                entry.id
                                                            )
                                                                ? base
                                                                : [
                                                                      ...base,
                                                                      entry.id,
                                                                  ]
                                                        }
                                                        return base.filter(
                                                            (id) =>
                                                                id !== entry.id
                                                        )
                                                    }
                                                )
                                            }}
                                        />
                                        <span>{entry.name}</span>
                                        <span className="text-muted-foreground text-xs">
                                            {entry.email}
                                        </span>
                                        <span className="text-muted-foreground text-xs">
                                            {entry.roleLabel ?? entry.role}
                                        </span>
                                        {blockedReason === null ? null : (
                                            <span className="text-muted-foreground text-xs">
                                                {blockedReason}
                                            </span>
                                        )}
                                    </label>
                                )
                            })}
                        </div>
                    )}
                    <p className="text-muted-foreground text-xs">
                        {selectedReviewerNames.length === 0
                            ? 'Select at least one reviewer'
                            : `Selected: ${selectedReviewerNames.join(', ')}`}
                    </p>
                </Field>
            </div>
            {projects.isError ? (
                <InlineAlert tone="warn" title="Projects could not be read">
                    A project-scoped review needs the project list. The
                    organization scope still works.
                </InlineAlert>
            ) : null}
            {roles.isError ? (
                <InlineAlert tone="warn" title="Roles could not be read">
                    A role-scoped review needs the role list. The organization
                    scope still works.
                </InlineAlert>
            ) : null}
            {create.error ? (
                <InlineAlert tone="danger" title="The review was not created">
                    {errorMessage(create.error)}
                </InlineAlert>
            ) : null}
            <div className="flex items-center gap-2">
                <Button
                    variant="primary"
                    loading={create.pending}
                    disabled={problem !== undefined}
                    onClick={() => {
                        if (problem !== undefined) return
                        create.mutate({
                            name: name.trim(),
                            scope,
                            ...(scope === 'project' ? { projectId } : {}),
                            ...(scope === 'role' ? { roleId } : {}),
                            recurrence,
                            ...(dueAtOf(dueDay) === undefined
                                ? {}
                                : { dueAt: dueAtOf(dueDay) }),
                            reviewerUserIds: reviewers,
                        })
                    }}
                >
                    Create review
                </Button>
                <Button variant="quiet" onClick={onCancel}>
                    Cancel
                </Button>
                {problem === undefined ? null : (
                    <span className="text-muted-foreground text-sm">
                        {problem}
                    </span>
                )}
            </div>
        </div>
    )
}

export default function AccessReviewPage() {
    const { state, set } = useUrlState(STATE)
    const caps = useAccessCapabilities()
    const reviewerDirectory = useReviewerDirectory()
    const campaignsQuery = useAccessReviews()
    const campaigns = useMemo(
        () => flattenReviewCampaigns(campaignsQuery.data?.pages),
        [campaignsQuery.data]
    )
    const selectedId =
        state.review !== '' ? state.review : (campaigns[0]?.id ?? '')
    const detailQuery = useAccessReview(selectedId === '' ? null : selectedId)
    const detail = detailQuery.data
    const start = useStartAccessReview()
    const decide = useDecideReviewItem()
    const complete = useCompleteAccessReview()
    const retry = useRetryAccessReview()
    const cancel = useCancelAccessReview()
    const exportReview = useExportAccessReview()
    const remindersQuery = useReviewReminders(
        selectedId === '' ? null : selectedId
    )
    const remind = useRemindReview()
    const [creating, setCreating] = useState(false)
    const [completing, setCompleting] = useState(false)
    const [cancelling, setCancelling] = useState(false)
    const [revoking, setRevoking] = useState<AccessReviewItem | null>(null)
    const [revokeNote, setRevokeNote] = useState('')

    const canRead = caps.known && caps.can('audit:read')
    const canWrite =
        caps.known &&
        caps.can('audit:export') &&
        (caps.viewer?.role === 'superAdmin' || caps.viewer?.role === 'admin')
    const viewerId = caps.viewer?.userId ?? ''

    const campaign = detail?.campaign
    const items = detail?.items ?? []
    const progress = reviewProgress(items)
    const isReviewer =
        viewerId !== '' &&
        (campaign?.reviewerUserIds.includes(viewerId) ?? false)
    const directoryReviewers = reviewerDirectory.data?.reviewers ?? []
    const viewerEntry = directoryReviewers.find(
        (entry) => entry.id === viewerId
    )
    const viewerCanReview =
        viewerEntry === undefined || canAssignReviewer(viewerEntry)
    const campaignReviewersLabel =
        campaign === undefined
            ? ''
            : reviewersLabel(campaign.reviewerUserIds, directoryReviewers)
    const blockedCampaignReviewers =
        campaign === undefined
            ? []
            : blockedReviewersOf(campaign.reviewerUserIds, directoryReviewers)
    const reminders = remindersQuery.data?.items ?? []
    const actionError =
        remind.error ??
        start.error ??
        decide.error ??
        complete.error ??
        retry.error ??
        cancel.error ??
        exportReview.error
    // The latest action wins: a successful retry must clear the failure panel even while the
    // earlier complete response is still in mutation state.
    const retryForCampaign =
        retry.data !== undefined && retry.data.campaign.id === campaign?.id
            ? retry.data
            : null
    const completeForCampaign =
        complete.data !== undefined &&
        complete.data.campaign.id === campaign?.id
            ? complete.data
            : null
    const currentPartial =
        retryForCampaign !== null
            ? retryForCampaign.outcome === 'partial'
                ? retryForCampaign
                : null
            : completeForCampaign?.outcome === 'partial'
              ? completeForCampaign
              : null
    const failed =
        currentPartial?.failed ??
        items
            .filter(
                (item) =>
                    item.decision === 'revoke' &&
                    item.appliedAt === null &&
                    item.applyError !== null
            )
            .map((item) => ({
                itemId: item.id,
                subjectLabel: item.subjectLabel,
                error: item.applyError ?? 'The revocation did not apply.',
            }))

    if (caps.known && !canRead) {
        return (
            <EmptyState
                title="You can’t see the access reviews"
                hint="Reading a review needs the audit:read capability."
            />
        )
    }

    if (campaignsQuery.isError && !campaignsQuery.data) {
        return (
            <ReadError
                what="the access reviews"
                onRetry={() => void campaignsQuery.refetch()}
            />
        )
    }

    const pickerOptions = campaigns.map((row) => ({
        value: row.id,
        label: `${row.name} — ${reviewCampaignScope(row.scope, row.projectId, row.roleName)} — ${reviewStatusLabel(row.status)}`,
        description: row.overdue
            ? 'Overdue'
            : row.dueAt === null
              ? 'No deadline'
              : `Due ${row.dueAt.slice(0, 10)}`,
    }))

    return (
        <>
            {creating ? (
                <CreateReviewForm
                    viewerId={viewerId}
                    initialScope={
                        state.scope === 'role' ||
                        state.scope === 'project' ||
                        state.scope === 'organization'
                            ? state.scope
                            : undefined
                    }
                    initialRoleId={state.roleId}
                    onCreated={(campaignId) => {
                        setCreating(false)
                        set({ review: campaignId })
                    }}
                    onCancel={() => {
                        setCreating(false)
                    }}
                />
            ) : null}

            {campaigns.length === 0 && !creating ? (
                <EmptyState
                    title="No access reviews yet"
                    hint="A review freezes the organization’s real grants, records a keep, revoke or flag for each, and revokes the ones you choose through the identity service."
                    action={
                        canWrite ? (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setCreating(true)
                                }}
                            >
                                Start a review
                            </Button>
                        ) : undefined
                    }
                />
            ) : (
                <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-64 flex-1">
                        <Field label="Review">
                            <Select
                                aria-label="Access review campaign"
                                value={selectedId}
                                onValueChange={(id) => {
                                    set({ review: id })
                                }}
                                options={pickerOptions}
                                placeholder="Choose a review"
                            />
                        </Field>
                    </div>
                    {canWrite ? (
                        <Button
                            onClick={() => {
                                setCreating(true)
                            }}
                        >
                            Start a review
                        </Button>
                    ) : null}
                </div>
            )}

            {campaigns.length > 0 ? (
                <div className="flex flex-wrap items-center gap-3">
                    {campaignsQuery.hasNextPage ? (
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={campaignsQuery.isFetchingNextPage}
                            disabled={campaignsQuery.isFetchingNextPage}
                            onClick={() => {
                                void campaignsQuery.fetchNextPage()
                            }}
                        >
                            {REVIEW_CAMPAIGN_COPY.loadOlder}
                        </Button>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            {REVIEW_CAMPAIGN_COPY.allLoaded}
                        </p>
                    )}
                    {campaignsQuery.isFetchNextPageError ? (
                        <p className="text-fault text-sm">
                            {REVIEW_CAMPAIGN_COPY.olderFailed}
                        </p>
                    ) : null}
                </div>
            ) : null}

            <ReminderSettingsPanel canWrite={canWrite} />
            <ReviewerAssignmentsPanel
                campaignId={selectedId === '' ? null : selectedId}
                reviewerUserIds={campaign?.reviewerUserIds ?? []}
                reviewers={directoryReviewers}
                canWrite={canWrite}
            />

            {detailQuery.isError && !detail ? (
                <ReadError
                    what="this access review"
                    onRetry={() => void detailQuery.refetch()}
                />
            ) : null}

            {campaign === undefined ? null : (
                <>
                    <div className="border-border space-y-3 rounded-lg border p-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <p className="text-lg font-medium">
                                {campaign.name}
                            </p>
                            <Badge>{reviewStatusLabel(campaign.status)}</Badge>
                            {campaign.overdue ? (
                                <Badge className="border-fault/40 bg-fault-soft text-fault">
                                    Overdue
                                </Badge>
                            ) : null}
                            <Badge>
                                {reviewCampaignScope(
                                    campaign.scope,
                                    campaign.projectId,
                                    campaign.roleName
                                )}
                            </Badge>
                            <Badge>
                                {recurrenceLabel(campaign.recurrence)}
                            </Badge>
                        </div>
                        <div className="text-muted-foreground flex flex-wrap gap-x-6 gap-y-1 text-sm">
                            <span>
                                Due <Time value={campaign.dueAt} />
                            </span>
                            <span>
                                Started <Time value={campaign.startedAt} />
                            </span>
                            <span>
                                Completed <Time value={campaign.completedAt} />
                            </span>
                            {campaign.nextDueAt === null ? null : (
                                <span>
                                    Next cycle{' '}
                                    <Time value={campaign.nextDueAt} />
                                </span>
                            )}
                        </div>
                        <p className="text-sm">
                            <span className="text-muted-foreground">
                                Reviewers:{' '}
                            </span>
                            {campaignReviewersLabel}
                        </p>
                        {blockedCampaignReviewers.length === 0 ? null : (
                            <InlineAlert
                                tone="warn"
                                title={REVIEW_COPY.blockedReviewersTitle}
                            >
                                <ul className="list-disc space-y-1 pl-5">
                                    {blockedCampaignReviewers.map((entry) => (
                                        <li key={entry.id}>
                                            <span>{entry.name}</span>
                                            {': '}
                                            {entry.reason}
                                        </li>
                                    ))}
                                </ul>
                            </InlineAlert>
                        )}
                        <ProgressBar
                            value={progress.percent}
                            label="Grants decided"
                            showValue
                        />
                        <p className="text-sm">
                            {`${String(progress.decided)} of ${String(progress.total)} decided. Keep ${String(progress.keep)} · Revoke ${String(progress.revoke)} · Flag ${String(progress.flag)} · Applied ${String(progress.applied)} · Failed ${String(progress.failed)}.`}
                        </p>
                        {caps.known && !isReviewer ? (
                            <InlineAlert
                                tone="warn"
                                title="You are not assigned as a reviewer"
                            >
                                Only assigned reviewers can record decisions or
                                complete, retry or cancel this review. You can
                                still read it and export its evidence.
                            </InlineAlert>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-2">
                            {campaign.status === 'draft' && canWrite ? (
                                <Button
                                    variant="primary"
                                    loading={start.pending}
                                    onClick={() => {
                                        start.mutate({
                                            params: { id: campaign.id },
                                        })
                                    }}
                                >
                                    Start review
                                </Button>
                            ) : null}
                            {campaign.status === 'active' &&
                            canWrite &&
                            isReviewer ? (
                                <Button
                                    variant="primary"
                                    disabled={
                                        progress.undecided > 0 ||
                                        complete.pending
                                    }
                                    loading={complete.pending}
                                    onClick={() => {
                                        setCompleting(true)
                                    }}
                                >
                                    Complete review
                                </Button>
                            ) : null}
                            {failed.length > 0 && canWrite && isReviewer ? (
                                <Button
                                    loading={retry.pending}
                                    onClick={() => {
                                        retry.mutate({
                                            params: { id: campaign.id },
                                        })
                                    }}
                                >
                                    Retry failed revokes
                                </Button>
                            ) : null}
                            {campaign.status === 'active' &&
                            canWrite &&
                            isReviewer &&
                            viewerCanReview ? (
                                <Button
                                    variant="quiet"
                                    loading={remind.pending}
                                    onClick={() => {
                                        remind.mutate({
                                            params: { id: campaign.id },
                                            body: {},
                                        })
                                    }}
                                >
                                    {REVIEW_COPY.sendReminder}
                                </Button>
                            ) : null}
                            {canWrite &&
                            isReviewer &&
                            (campaign.status === 'draft' ||
                                campaign.status === 'active') ? (
                                <Button
                                    variant="quiet"
                                    onClick={() => {
                                        setCancelling(true)
                                    }}
                                >
                                    Cancel review
                                </Button>
                            ) : null}
                            {canWrite ? (
                                <>
                                    <Button
                                        variant="quiet"
                                        loading={exportReview.pending}
                                        onClick={() => {
                                            exportReview.mutate({
                                                params: { id: campaign.id },
                                                query: { format: 'csv' },
                                            })
                                        }}
                                    >
                                        Export CSV
                                    </Button>
                                    <Button
                                        variant="quiet"
                                        loading={exportReview.pending}
                                        onClick={() => {
                                            exportReview.mutate({
                                                params: { id: campaign.id },
                                                query: { format: 'json' },
                                            })
                                        }}
                                    >
                                        Export JSON
                                    </Button>
                                </>
                            ) : null}
                        </div>
                        {actionError ? (
                            <InlineAlert
                                tone="danger"
                                title={REVIEW_COPY.actionFailedTitle}
                            >
                                {errorMessage(actionError)}
                            </InlineAlert>
                        ) : null}
                        {campaign.status === 'active' &&
                        progress.undecided > 0 ? (
                            <InlineAlert
                                tone="warn"
                                title="Decisions are missing"
                            >
                                {`${String(progress.undecided)} ${progress.undecided === 1 ? 'grant has' : 'grants have'} no decision. Completion is refused until every item is decided.`}
                            </InlineAlert>
                        ) : null}
                        {campaign.status === 'draft' ? (
                            <InlineAlert
                                tone="info"
                                title="Draft — no snapshot yet"
                            >
                                Starting the review freezes the current grants
                                into items. Nothing has been reviewed or changed
                                yet.
                            </InlineAlert>
                        ) : null}
                        <section
                            className="space-y-2"
                            aria-labelledby="review-reminder-attempts"
                        >
                            <h3
                                id="review-reminder-attempts"
                                className="font-medium"
                            >
                                {REVIEW_COPY.remindersTitle}
                            </h3>
                            {remindersQuery.isError &&
                            remindersQuery.data === undefined ? (
                                <ReadError
                                    what={REVIEW_COPY.remindersErrorWhat}
                                    onRetry={() => {
                                        void remindersQuery.refetch()
                                    }}
                                />
                            ) : remindersQuery.isPending ? (
                                <p className="text-muted-foreground text-sm">
                                    {REVIEW_COPY.remindersLoading}
                                </p>
                            ) : reminders.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    {REVIEW_COPY.remindersEmpty}
                                </p>
                            ) : (
                                <ul className="space-y-2">
                                    {reminders.map((reminder) => {
                                        const reason =
                                            reminderRefusalReason(reminder) ??
                                            reminder.reason
                                        return (
                                            <li
                                                key={reminder.id}
                                                className="border-border space-y-1 rounded-lg border p-3 text-sm"
                                            >
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <Badge>
                                                        {reminderStatusLabel(
                                                            reminder.status
                                                        )}
                                                    </Badge>
                                                    <span className="text-muted-foreground text-xs">
                                                        {
                                                            REVIEW_COPY.reminderRequestedBy
                                                        }
                                                    </span>
                                                    <MonoId
                                                        value={
                                                            reminder.requestedBy
                                                        }
                                                        short
                                                    />
                                                    <Time
                                                        value={
                                                            reminder.createdAt
                                                        }
                                                    />
                                                </div>
                                                <p className="font-mono text-xs">
                                                    {reminderDependencyNote(
                                                        reminder
                                                    )}
                                                </p>
                                                {reason === '' ? null : (
                                                    <p>{reason}</p>
                                                )}
                                            </li>
                                        )
                                    })}
                                </ul>
                            )}
                        </section>
                    </div>

                    {failed.length > 0 ? (
                        <InlineAlert
                            tone="danger"
                            title="Some revokes did not apply"
                        >
                            <p className="mb-2">
                                The campaign stays active so no one claims it
                                completed. Retry re-attempts only these grants.
                            </p>
                            <ul className="list-disc space-y-1 pl-5">
                                {failed.map((item) => (
                                    <li key={item.itemId}>
                                        {`${item.subjectLabel}: ${item.error}`}
                                    </li>
                                ))}
                            </ul>
                        </InlineAlert>
                    ) : null}

                    {items.length === 0 ? (
                        <EmptyState
                            title="This scope has no grants"
                            hint={
                                campaign.scope === 'project'
                                    ? campaign.status === 'draft'
                                        ? 'Start the review to snapshot this project’s collaborators, group grants and role grants.'
                                        : 'No project collaborators, group grants or role grants were found for this project. Collaborators and group grants are reviewed by this campaign.'
                                    : campaign.scope === 'role'
                                      ? campaign.status === 'draft'
                                          ? "Start the review to freeze this role's holders."
                                          : 'No grants are held for this role.'
                                      : campaign.status === 'draft'
                                        ? 'Start the review to snapshot the organization’s members and platform role grants.'
                                        : 'No organization members or platform role grants were found.'
                            }
                        />
                    ) : (
                        <DataTable
                            caption="Grants in this review"
                            rows={items}
                            getRowId={(item) => item.id}
                            minWidth={1080}
                            maxHeight="none"
                            columns={[
                                {
                                    id: 'person',
                                    header: 'Person',
                                    primary: true,
                                    cell: (item) => {
                                        const isRealUser = isRealSubjectUserId(
                                            item.subjectUserId
                                        )
                                        return (
                                            <span className="flex flex-col">
                                                {isRealUser ? (
                                                    <AppLink
                                                        href={AccessUsersUserId(
                                                            {
                                                                userId: item.subjectUserId,
                                                            }
                                                        )}
                                                        className="hover:underline"
                                                    >
                                                        {item.subjectLabel}
                                                    </AppLink>
                                                ) : (
                                                    <span>
                                                        {item.subjectLabel}
                                                    </span>
                                                )}
                                                {item.grantSnapshot.email ===
                                                    null &&
                                                !isRealUser ? null : (
                                                    <span className="text-muted-foreground text-xs">
                                                        {item.grantSnapshot
                                                            .email ??
                                                            item.subjectUserId}
                                                    </span>
                                                )}
                                            </span>
                                        )
                                    },
                                },
                                {
                                    id: 'grant',
                                    header: 'Grant',
                                    hideBelow: 'sm',
                                    cell: (item) => (
                                        <span className="flex flex-col">
                                            <span>
                                                {item.grantSnapshot.roleLabel ??
                                                    item.grantSnapshot.role}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {reviewGrantLabel(item)}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'lastUsed',
                                    header: 'Last used',
                                    hideBelow: 'md',
                                    cell: (item) =>
                                        item.grantSnapshot.lastUsedAt ===
                                        null ? (
                                            <span className="text-muted-foreground">
                                                {reviewLastUsedLabel(null)}
                                            </span>
                                        ) : (
                                            <Time
                                                value={
                                                    item.grantSnapshot
                                                        .lastUsedAt
                                                }
                                            />
                                        ),
                                },
                                {
                                    id: 'decision',
                                    header: 'Decision',
                                    cell: (item) => (
                                        <DecisionButtons
                                            item={item}
                                            isYou={
                                                viewerId !== '' &&
                                                item.subjectUserId === viewerId
                                            }
                                            disabled={
                                                !canWrite ||
                                                !isReviewer ||
                                                campaign.status !== 'active' ||
                                                item.appliedAt !== null
                                            }
                                            onDecide={(decision) => {
                                                decide.mutate({
                                                    params: {
                                                        id: campaign.id,
                                                        itemId: item.id,
                                                    },
                                                    body: { decision },
                                                })
                                            }}
                                            onRevoke={() => {
                                                setRevokeNote('')
                                                setRevoking(item)
                                            }}
                                        />
                                    ),
                                },
                                {
                                    id: 'result',
                                    header: 'Result',
                                    hideBelow: 'md',
                                    cell: (item) => {
                                        if (item.appliedAt !== null) {
                                            return (
                                                <span className="text-live flex flex-col text-sm">
                                                    Revoked{' '}
                                                    <Time
                                                        value={item.appliedAt}
                                                    />
                                                </span>
                                            )
                                        }
                                        if (item.applyError !== null) {
                                            return (
                                                <span className="text-fault text-sm">
                                                    {item.applyError}
                                                </span>
                                            )
                                        }
                                        return (
                                            <span className="text-muted-foreground">
                                                Not applied
                                            </span>
                                        )
                                    },
                                },
                            ]}
                            loading={detailQuery.isPending}
                            empty={
                                <EmptyState
                                    title="No grants in this review"
                                    hint="The scope was empty when the snapshot was taken."
                                />
                            }
                            link={AppLink}
                        />
                    )}
                </>
            )}

            <ConfirmDialog
                open={completing}
                onOpenChange={setCompleting}
                title="Complete this access review?"
                consequence={`${String(progress.revoke)} grants will be revoked through the identity service. ${String(progress.keep)} stay as they are and ${String(progress.flag)} are flagged for follow-up. If any revoke fails, the review stays open and the failure is listed.`}
                confirmLabel="Complete review"
                onConfirm={() => {
                    if (campaign !== undefined) {
                        complete.mutate({ params: { id: campaign.id } })
                    }
                    setCompleting(false)
                }}
            />
            <ConfirmDialog
                open={cancelling}
                onOpenChange={setCancelling}
                title="Cancel this access review?"
                consequence="The campaign stops accepting decisions. Revokes that already applied stay applied; nothing is rolled back."
                confirmLabel="Cancel review"
                onConfirm={() => {
                    if (campaign !== undefined) {
                        cancel.mutate({ params: { id: campaign.id } })
                    }
                    setCancelling(false)
                }}
            />
            <Dialog
                open={revoking !== null}
                onOpenChange={(open) => {
                    if (!open) setRevoking(null)
                }}
            >
                <DialogContent
                    title={
                        revoking === null
                            ? 'Revoke this grant?'
                            : `Revoke ${revoking.grantSnapshot.roleLabel ?? revoking.grantSnapshot.role} from ${revoking.subjectLabel}?`
                    }
                    description="Recording a revoke. It is applied through the identity service when the review completes."
                    footer={
                        <>
                            <DialogClose asChild>
                                <Button>Cancel</Button>
                            </DialogClose>
                            <Button
                                variant="danger"
                                loading={decide.pending}
                                disabled={
                                    campaign?.scope === 'role' &&
                                    revokeNote.trim() === ''
                                }
                                onClick={() => {
                                    if (
                                        campaign === undefined ||
                                        revoking === null
                                    ) {
                                        return
                                    }
                                    const note = revokeNote.trim()
                                    if (
                                        campaign.scope === 'role' &&
                                        note === ''
                                    ) {
                                        return
                                    }
                                    decide.mutate({
                                        params: {
                                            id: campaign.id,
                                            itemId: revoking.id,
                                        },
                                        body: {
                                            decision: 'revoke',
                                            ...(note === '' ? {} : { note }),
                                        },
                                    })
                                    setRevoking(null)
                                }}
                            >
                                Revoke grant
                            </Button>
                        </>
                    }
                >
                    <Field
                        label="Reason"
                        required={campaign?.scope === 'role'}
                        optional={campaign?.scope !== 'role'}
                        hint={
                            campaign?.scope === 'role'
                                ? 'A reason is required for a role review. It is recorded with the decision.'
                                : 'Why this grant should be revoked. It is recorded with the decision.'
                        }
                    >
                        <TextInput
                            value={revokeNote}
                            maxLength={500}
                            autoComplete="off"
                            onChange={(event) => {
                                setRevokeNote(event.target.value)
                            }}
                        />
                    </Field>
                </DialogContent>
            </Dialog>
        </>
    )
}
