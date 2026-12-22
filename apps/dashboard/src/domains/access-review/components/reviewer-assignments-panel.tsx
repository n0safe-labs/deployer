'use client'

import { useState } from 'react'

import type { AccessReviewReviewer } from '@deployer/bff-contracts'
import type { AccessReviewExtensionAssignmentCreated } from '@deployer/bff-contracts/modules/access-review/access-review'
import {
    Badge,
    Button,
    Field,
    InlineAlert,
    MonoId,
    Panel,
    Select,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import { ACCESS_REVIEW_EXTENSION_COPY } from '../copy'
import {
    useCreateReviewerAssignment,
    useReviewerAssignments,
    useRevokeReviewerAssignment,
} from '../hooks'
import {
    assignmentIsRevocable,
    REVIEWER_TTL_OPTIONS,
    reviewerAssignmentCreateFromForm,
    reviewerAssignmentExpiryLabel,
    reviewerAssignmentStatusLabel,
} from '../model'

function messageOf(error: unknown, fallback: string): string {
    return error instanceof Error && error.message.trim() !== ''
        ? error.message
        : fallback
}

/** Create/list/revoke scoped reviewer links for one campaign. Token returned once. */
export function ReviewerAssignmentsPanel({
    campaignId,
    reviewerUserIds,
    reviewers,
    canWrite,
}: {
    readonly campaignId: string | null
    readonly reviewerUserIds: readonly string[]
    readonly reviewers: readonly AccessReviewReviewer[]
    readonly canWrite: boolean
}) {
    const copy = ACCESS_REVIEW_EXTENSION_COPY.assignments
    const query = useReviewerAssignments(campaignId)
    const create = useCreateReviewerAssignment(campaignId ?? '')
    const revoke = useRevokeReviewerAssignment(campaignId ?? '')
    const [reviewerUserId, setReviewerUserId] = useState('')
    const [expiresInHours, setExpiresInHours] = useState('48')
    const [created, setCreated] =
        useState<AccessReviewExtensionAssignmentCreated | null>(null)
    const [formError, setFormError] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)

    if (campaignId === null || campaignId === '') return null

    const named = new Set(reviewerUserIds)
    const options = reviewers
        .filter((entry) => named.has(entry.id) && entry.canReview)
        .map((entry) => ({
            value: entry.id,
            label: `${entry.name} — ${entry.email}`,
        }))
    const assignments = query.data?.items ?? []
    const visibleCreated =
        created !== null && created.assignment.campaignId === campaignId
            ? created
            : null
    const reviewerLabelOf = (id: string): string => {
        const entry = reviewers.find((candidate) => candidate.id === id)
        return entry === undefined ? id : entry.name
    }

    const submit = () => {
        const parsed = reviewerAssignmentCreateFromForm({
            reviewerUserId,
            expiresInHours,
        })
        if (!parsed.ok) {
            setFormError(parsed.reason)
            return
        }
        setFormError(null)
        create.mutate(parsed.value, {
            onSuccess: (result) => {
                setCreated(result)
                setCopied(false)
            },
        })
    }

    const copyToken = () => {
        if (visibleCreated === null) return
        void navigator.clipboard
            .writeText(visibleCreated.token)
            .then(() => {
                setCopied(true)
            })
            .catch(() => {
                setCopied(false)
            })
    }

    return (
        <Panel title={copy.title} description={copy.description} padded>
            <div className="space-y-4">
                {query.isError && query.data === undefined ? (
                    <InlineAlert tone="danger" title={copy.readRefused}>
                        {messageOf(query.error, copy.readRefused)}
                    </InlineAlert>
                ) : query.isPending ? (
                    <SkeletonRows rows={3} />
                ) : (
                    <>
                        {visibleCreated === null ? null : (
                            <InlineAlert
                                tone="warn"
                                title={copy.tokenOnceTitle}
                            >
                                <div className="space-y-2">
                                    <p>
                                        {copy.tokenOnceDescription(
                                            reviewerLabelOf(
                                                visibleCreated.assignment
                                                    .reviewerUserId
                                            ),
                                            visibleCreated.assignment.expiresAt
                                        )}
                                    </p>
                                    <p className="font-medium">
                                        {copy.tokenLabel}
                                    </p>
                                    <code className="block break-all rounded bg-muted p-2 font-mono text-xs">
                                        {visibleCreated.token}
                                    </code>
                                    <Button size="sm" onClick={copyToken}>
                                        {copied
                                            ? copy.copiedToken
                                            : copy.copyToken}
                                    </Button>
                                </div>
                            </InlineAlert>
                        )}
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field
                                label={copy.reviewerLabel}
                                hint={copy.reviewerHint}
                                error={
                                    formError === copy.errors.reviewer
                                        ? formError
                                        : undefined
                                }
                            >
                                <Select
                                    value={reviewerUserId}
                                    onValueChange={setReviewerUserId}
                                    options={options}
                                    placeholder={copy.reviewerPlaceholder}
                                    disabled={!canWrite}
                                />
                            </Field>
                            <Field
                                label={copy.expiresLabel}
                                hint={copy.expiresHint}
                                error={
                                    formError === copy.errors.ttl
                                        ? formError
                                        : undefined
                                }
                            >
                                <Select
                                    value={expiresInHours}
                                    onValueChange={setExpiresInHours}
                                    options={[...REVIEWER_TTL_OPTIONS]}
                                    disabled={!canWrite}
                                />
                            </Field>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                variant="primary"
                                loading={create.isPending}
                                disabled={
                                    !canWrite ||
                                    create.isPending ||
                                    options.length === 0
                                }
                                onClick={submit}
                            >
                                {copy.create}
                            </Button>
                            {options.length === 0 ? (
                                <span className="text-muted-foreground text-sm">
                                    {copy.noEligibleReviewers}
                                </span>
                            ) : null}
                        </div>
                        {create.error ? (
                            <InlineAlert
                                tone="danger"
                                title={copy.createRefused}
                            >
                                {messageOf(create.error, copy.createRefused)}
                            </InlineAlert>
                        ) : null}
                        {revoke.error ? (
                            <InlineAlert
                                tone="danger"
                                title={copy.revokeRefused}
                            >
                                {messageOf(revoke.error, copy.revokeRefused)}
                            </InlineAlert>
                        ) : null}
                        {assignments.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                {copy.empty}
                            </p>
                        ) : (
                            <ul className="space-y-2">
                                {assignments.map((assignment) => (
                                    <li
                                        key={assignment.id}
                                        className="border-border space-y-1 rounded-lg border p-3 text-sm"
                                    >
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-medium">
                                                {reviewerLabelOf(
                                                    assignment.reviewerUserId
                                                )}
                                            </span>
                                            <Badge>
                                                {reviewerAssignmentStatusLabel(
                                                    assignment.status
                                                )}
                                            </Badge>
                                            <MonoId
                                                value={
                                                    assignment.reviewerUserId
                                                }
                                                short
                                            />
                                            <span className="text-muted-foreground text-xs">
                                                {copy.expires}
                                            </span>
                                            <span className="text-xs">
                                                {reviewerAssignmentExpiryLabel(
                                                    assignment.expiresAt
                                                )}
                                            </span>
                                            {assignmentIsRevocable(
                                                assignment,
                                                canWrite
                                            ) ? (
                                                <Button
                                                    size="sm"
                                                    variant="quiet"
                                                    loading={revoke.isPending}
                                                    onClick={() => {
                                                        revoke.mutate(
                                                            assignment.id
                                                        )
                                                    }}
                                                >
                                                    {copy.revoke}
                                                </Button>
                                            ) : null}
                                        </div>
                                        <p className="text-muted-foreground text-xs">
                                            {`${copy.createdBy} ${assignment.createdBy}`}
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </>
                )}
            </div>
        </Panel>
    )
}
