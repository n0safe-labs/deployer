'use client'

import { useState } from 'react'

import type {
    AccessReviewExtensionReviewerItem,
    AccessReviewExtensionReviewerSession,
} from '@deployer/bff-contracts/modules/access-review/access-review'
import {
    Badge,
    Button,
    Field,
    InlineAlert,
    Panel,
    SkeletonRows,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { ACCESS_REVIEW_EXTENSION_COPY } from '../copy'
import { useReviewerDecision, useReviewerSession } from '../hooks'
import {
    normalizeReviewerTokenInput,
    reviewerCanSubmitDecision,
    reviewerDecisionBlockReason,
    reviewerDecisionLabel,
    reviewerGrantSummary,
    reviewerProgressText,
    reviewerRevokeBlockedReason,
    reviewerSessionLockText,
} from '../model'

function messageOf(error: unknown, fallback: string): string {
    return error instanceof Error && error.message.trim() !== ''
        ? error.message
        : fallback
}

/**
 * Token-credential reviewer screen. Standalone component: the primary wires
 * it to a public route (see integration notes); it never stores the token in
 * browser storage.
 */
export function ReviewerTokenPanel() {
    const copy = ACCESS_REVIEW_EXTENSION_COPY.reviewer
    const [tokenInput, setTokenInput] = useState('')
    const [token, setToken] = useState<string | null>(null)
    const [formError, setFormError] = useState<string | null>(null)
    const [notes, setNotes] = useState<Readonly<Record<string, string>>>({})
    const sessionQuery = useReviewerSession(token)
    const session = sessionQuery.data
    const decision = useReviewerDecision(session?.campaign.id ?? null, token)

    const open = () => {
        const normalized = normalizeReviewerTokenInput(tokenInput)
        if (normalized === null) {
            setFormError(copy.tokenHint)
            return
        }
        setFormError(null)
        setToken(normalized)
    }

    const decide = (
        item: AccessReviewExtensionReviewerItem,
        choice: 'keep' | 'revoke' | 'flag'
    ) => {
        if (session === undefined) return
        const note = (notes[item.id] ?? '').trim()
        if (
            !reviewerCanSubmitDecision(
                session,
                item,
                choice,
                note,
                session.campaign.scope
            )
        ) {
            return
        }
        decision.mutate({
            itemId: item.id,
            body: {
                decision: choice,
                ...(note === '' ? {} : { note }),
            },
        })
    }

    const lockText =
        session === undefined
            ? null
            : reviewerSessionLockText(session.lockReason)

    return (
        <Panel title={copy.title} description={copy.description} padded>
            <div className="space-y-4">
                {token === null ? (
                    <>
                        <Field
                            label={copy.tokenLabel}
                            hint={copy.tokenHint}
                            error={formError ?? undefined}
                        >
                            <TextInput
                                value={tokenInput}
                                autoComplete="off"
                                placeholder={copy.tokenPlaceholder}
                                onChange={(event) => {
                                    setTokenInput(event.target.value)
                                }}
                            />
                        </Field>
                        <Button variant="primary" onClick={open}>
                            {copy.load}
                        </Button>
                    </>
                ) : sessionQuery.isPending ? (
                    <>
                        <p className="text-muted-foreground text-sm">
                            {copy.loading}
                        </p>
                        <SkeletonRows rows={4} />
                    </>
                ) : sessionQuery.isError && session === undefined ? (
                    <>
                        <InlineAlert tone="danger" title={copy.readWhat}>
                            {messageOf(sessionQuery.error, copy.readWhat)}
                        </InlineAlert>
                        <Button
                            variant="quiet"
                            onClick={() => {
                                setToken(null)
                                setTokenInput('')
                            }}
                        >
                            {copy.logout}
                        </Button>
                    </>
                ) : session === undefined ? (
                    <Button
                        variant="quiet"
                        onClick={() => {
                            setToken(null)
                            setTokenInput('')
                        }}
                    >
                        {copy.logout}
                    </Button>
                ) : (
                    <ReviewerSessionBody
                        session={session}
                        notes={notes}
                        setNote={(itemId, value) => {
                            setNotes({ ...notes, [itemId]: value })
                        }}
                        pending={decision.isPending}
                        error={decision.error}
                        onDecide={decide}
                        lockText={lockText}
                        onLogout={() => {
                            setToken(null)
                            setTokenInput('')
                            setNotes({})
                        }}
                    />
                )}
            </div>
        </Panel>
    )
}

function ReviewerSessionBody({
    session,
    notes,
    setNote,
    pending,
    error,
    onDecide,
    lockText,
    onLogout,
}: {
    readonly session: AccessReviewExtensionReviewerSession
    readonly notes: Readonly<Record<string, string>>
    readonly setNote: (itemId: string, value: string) => void
    readonly pending: boolean
    readonly error: unknown
    readonly onDecide: (
        item: AccessReviewExtensionReviewerItem,
        choice: 'keep' | 'revoke' | 'flag'
    ) => void
    readonly lockText: string | null
    readonly onLogout: () => void
}) {
    const copy = ACCESS_REVIEW_EXTENSION_COPY.reviewer
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-medium">
                    {session.campaign.name}
                </span>
                <Badge>{session.campaign.status}</Badge>
                <span className="text-muted-foreground text-sm">
                    {session.campaign.dueAt === null
                        ? copy.noDeadline
                        : `${copy.due} ${session.campaign.dueAt.slice(0, 10)}`}
                </span>
                <Button size="sm" variant="quiet" onClick={onLogout}>
                    {copy.logout}
                </Button>
            </div>
            <p className="text-sm">{reviewerProgressText(session)}</p>
            <p className="text-muted-foreground text-sm">
                {`${session.reviewer.name} · ${session.reviewer.email} · ${reviewerAssignmentExpiryLabelFor(session.expiresAt)}`}
            </p>
            {lockText === null ? null : (
                <InlineAlert tone="warn" title={copy.reasonLabel}>
                    {lockText}
                </InlineAlert>
            )}
            {error ? (
                <InlineAlert tone="danger" title={copy.decideRefused}>
                    {messageOf(error, copy.decideRefused)}
                </InlineAlert>
            ) : null}
            <ul className="space-y-2">
                {session.items.map((item) => {
                    const blocked = reviewerDecisionBlockReason(session, item)
                    const note = notes[item.id] ?? ''
                    const revokeBlocked = reviewerRevokeBlockedReason(
                        item,
                        session,
                        note
                    )
                    const disabled = pending
                    return (
                        <li
                            key={item.id}
                            className="border-border space-y-2 rounded-lg border p-3 text-sm"
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium">
                                    {item.subjectLabel}
                                </span>
                                {item.selfReviewBlocked ? (
                                    <Badge>{copy.selfLabel}</Badge>
                                ) : null}
                                <Badge>
                                    {reviewerDecisionLabel(item.decision)}
                                </Badge>
                                <span className="text-muted-foreground text-xs">
                                    {reviewerGrantSummary(item)}
                                </span>
                            </div>
                            {item.decision === null ? null : (
                                <p className="text-muted-foreground text-xs">
                                    {`${reviewerDecisionLabel(item.decision)} · ${item.decidedBy ?? ''}`}
                                </p>
                            )}
                            {blocked === null ? (
                                <div className="flex flex-wrap items-end gap-2">
                                    <div className="min-w-56 flex-1">
                                        <Field
                                            label={copy.noteLabel}
                                            hint={copy.noteHint}
                                        >
                                            <TextInput
                                                value={note}
                                                maxLength={500}
                                                autoComplete="off"
                                                placeholder={
                                                    copy.notePlaceholder
                                                }
                                                disabled={disabled}
                                                onChange={(event) => {
                                                    setNote(
                                                        item.id,
                                                        event.target.value
                                                    )
                                                }}
                                            />
                                        </Field>
                                    </div>
                                    <Button
                                        size="sm"
                                        variant={
                                            item.decision === 'keep'
                                                ? 'primary'
                                                : 'quiet'
                                        }
                                        disabled={disabled}
                                        onClick={() => {
                                            onDecide(item, 'keep')
                                        }}
                                    >
                                        {copy.keep}
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant={
                                            item.decision === 'revoke'
                                                ? 'danger'
                                                : 'quiet'
                                        }
                                        disabled={
                                            disabled || revokeBlocked !== null
                                        }
                                        title={revokeBlocked ?? undefined}
                                        onClick={() => {
                                            onDecide(item, 'revoke')
                                        }}
                                    >
                                        {copy.revoke}
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant={
                                            item.decision === 'flag'
                                                ? 'primary'
                                                : 'quiet'
                                        }
                                        disabled={disabled}
                                        onClick={() => {
                                            onDecide(item, 'flag')
                                        }}
                                    >
                                        {copy.flag}
                                    </Button>
                                </div>
                            ) : (
                                <p className="text-muted-foreground text-xs">
                                    {blocked}
                                </p>
                            )}
                            {item.decision === null &&
                            item.decidedAt !== null ? (
                                <Time value={item.decidedAt} />
                            ) : null}
                        </li>
                    )
                })}
            </ul>
        </div>
    )
}

function reviewerAssignmentExpiryLabelFor(expiresAt: string): string {
    return `${ACCESS_REVIEW_EXTENSION_COPY.assignments.expires} ${expiresAt}`
}
