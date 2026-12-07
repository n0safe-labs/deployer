'use client'

import { useState } from 'react'

import {
    Button,
    errorMessage,
    Field,
    InlineAlert,
    KeyValueList,
    MonoId,
    NotChecked,
    ReadError,
    Sheet,
    SheetClose,
    SheetContent,
    SkeletonCard,
    Textarea,
    Time,
} from '@deployer/ui/dashboard'

import {
    useApprovals,
    useApproveRequest,
    useDenyRequest,
} from '@/domains/inbox/hooks'

import { approvalAction, approvalFacts } from './inbox-model'

const REASON_MAX = 500

/**
 * Decide one approval without leaving the inbox. Addressed by `?approval=<id>`, so the decision is
 * linkable and Back closes it.
 *
 * ── WHAT THE SERVER DECIDES, AND WHAT THIS SHEET DOES NOT CLAIM ─────────────
 * Identity refuses a missing `approval:approve` capability, a stale proof of presence, an expired
 * request and a decided one. This screen cannot know the first two in advance, so it offers the
 * buttons and shows the refusal in words. The one thing it does know, the request is the
 * caller's own, hides the buttons with the reason.
 */
export function ApprovalSheet({
    approvalId,
    onClose,
}: {
    approvalId: string | null
    onClose: () => void
}) {
    const open = approvalId !== null
    const query = useApprovals(open)
    const approve = useApproveRequest()
    const deny = useDenyRequest()
    const [reason, setReason] = useState('')

    const request =
        approvalId === null
            ? undefined
            : query.data?.items.find((item) => item.id === approvalId)
    const pending = approve.pending || deny.pending
    const failure = approve.error ?? deny.error
    const reasonTooLong = reason.length > REASON_MAX

    const close = () => {
        if (pending) return
        setReason('')
        approve.reset()
        deny.reset()
        onClose()
    }

    const decide = (decision: 'approve' | 'deny') => {
        if (request === undefined) return
        const variables = {
            params: { id: request.id },
            // `reason` must be at least one character on the wire: an untouched field is omitted.
            body:
                reason.trim() === ''
                    ? { decision }
                    : { decision, reason: reason.trim() },
        }
        const options = {
            onSuccess: () => {
                setReason('')
                onClose()
            },
        }
        if (decision === 'approve') approve.mutate(variables, options)
        else deny.mutate(variables, options)
    }

    return (
        <Sheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
        >
            <SheetContent
                title="Review approval request"
                description="An approval is consent to exactly this action, once. Deciding needs the approval permission and a recent proof of presence; if the server asks for one, confirm it and decide again."
                footer={
                    <>
                        <SheetClose asChild>
                            <Button variant="secondary" disabled={pending}>
                                Cancel
                            </Button>
                        </SheetClose>
                        {request !== undefined && !request.isOwn ? (
                            <>
                                <Button
                                    variant="secondary"
                                    loading={deny.pending}
                                    disabled={pending || reasonTooLong}
                                    onClick={() => {
                                        decide('deny')
                                    }}
                                >
                                    Deny request
                                </Button>
                                <Button
                                    variant="primary"
                                    loading={approve.pending}
                                    disabled={pending || reasonTooLong}
                                    onClick={() => {
                                        decide('approve')
                                    }}
                                >
                                    Approve request
                                </Button>
                            </>
                        ) : null}
                    </>
                }
            >
                {query.isPending && open ? (
                    <SkeletonCard lines={4} />
                ) : query.isError && !query.data ? (
                    <ReadError
                        what="the approval requests"
                        onRetry={() => void query.refetch()}
                    />
                ) : query.data?.notChecked.includes('approvals') ? (
                    <NotChecked
                        sources={['approval requests']}
                        onRetry={() => void query.refetch()}
                    >
                        Without the list, this request cannot be shown or
                        decided.
                    </NotChecked>
                ) : request === undefined ? (
                    <InlineAlert
                        tone="info"
                        title="This request is no longer pending"
                    >
                        It was decided or it expired. The inbox refreshes on its
                        own; close this panel to go back to the list.
                    </InlineAlert>
                ) : (
                    <div className="space-y-4">
                        <div className="space-y-1">
                            <p className="font-medium">
                                {approvalAction(request.permission)}{' '}
                                <span className="font-mono text-sm">
                                    {request.permission}
                                </span>
                            </p>
                            <p className="text-muted-foreground text-sm">
                                Asked by{' '}
                                {request.requesterName ??
                                    'an unknown requester'}
                                , {String(request.approvals)} of{' '}
                                {String(request.requiredApprovals)} approvals so
                                far
                            </p>
                        </div>

                        <KeyValueList
                            items={[
                                ...approvalFacts(request.scope).map((fact) => ({
                                    label: fact.label,
                                    value: fact.value,
                                    mono: true,
                                })),
                                {
                                    label: 'Asked',
                                    value: <Time value={request.createdAt} />,
                                },
                                {
                                    label: 'Expires',
                                    value: <Time value={request.expiresAt} />,
                                },
                                { label: 'Why', value: request.reason },
                                {
                                    label: 'Action hash',
                                    value: (
                                        <MonoId
                                            value={request.actionHash}
                                            short={12}
                                        />
                                    ),
                                },
                            ]}
                        />

                        {request.isOwn ? (
                            <InlineAlert
                                tone="info"
                                title="This is your own request"
                            >
                                Another approver has to decide it. Nobody
                                approves their own request.
                            </InlineAlert>
                        ) : (
                            <Field
                                label="Reason for the decision"
                                optional
                                hint="Recorded on the audit entry for this decision."
                                error={
                                    reasonTooLong
                                        ? `Keep it under ${String(REASON_MAX)} characters`
                                        : undefined
                                }
                            >
                                <Textarea
                                    value={reason}
                                    disabled={pending}
                                    onChange={(event) => {
                                        setReason(event.target.value)
                                    }}
                                />
                            </Field>
                        )}

                        {failure ? (
                            <InlineAlert
                                tone="danger"
                                title="The decision was not recorded"
                            >
                                {errorMessage(failure)}
                            </InlineAlert>
                        ) : null}
                    </div>
                )}
            </SheetContent>
        </Sheet>
    )
}
