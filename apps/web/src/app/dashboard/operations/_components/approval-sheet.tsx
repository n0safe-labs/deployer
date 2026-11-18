'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { Time } from '@/components/dashboard/relative-time'
import { FormField, FormSheet } from '@/components/forms'
import { approvalEndpoints } from '@/domains/approvals/endpoints'
import {
    useDecideApproval,
    usePendingApprovals,
} from '@/domains/approvals/hooks'
import {
    approvalAction,
    approvalFacts,
} from '@/domains/approvals/summary'
import { attentionEndpoints } from '@/domains/attention/endpoints'
import { useCan } from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

const REASON_MAX = 500

/**
 * Decide one approval without leaving the queue — addressed by `?approval=<id>`
 * so the decision view is linkable and Back closes it (wave-4/03 D5, AC 6).
 *
 * ── WHY A SHEET AND NOT A DIALOG ───────────────────────────────────────────
 * It carries a field (the optional reason the contract accepts and the audit row
 * records), so it is a form, and forms live in a sheet (AUDIT §4.4). Cancel and
 * both decisions block every close path while the write settles.
 *
 * The requester's own request shows no buttons: the API refuses self-approval,
 * so the UI never offers it.
 */
export function ApprovalSheet({
    approvalId,
    onClose,
}: {
    approvalId: string | null
    onClose: () => void
}) {
    const canApprove = useCan('approval:approve')
    const { data: session } = useSession()
    const query = usePendingApprovals({ enabled: approvalId !== null })
    const decide = useDecideApproval()
    const queryClient = useQueryClient()
    const [reason, setReason] = useState('')

    const request = useMemo(
        () =>
            approvalId === null
                ? undefined
                : query.data?.data.find((row) => row.id === approvalId),
        [approvalId, query.data]
    )

    const isSelf = request?.requesterId === session?.user.id
    const canDecide = canApprove && !isSelf && request !== undefined

    const close = () => {
        if (decide.isPending) return
        setReason('')
        onClose()
    }

    const act = (id: string, decision: 'approve' | 'deny') => {
        decide.mutate(
            {
                params: { id },
                // `reason` is `min(1)` on the wire: an empty string is a refusal,
                // so an untouched field is omitted rather than sent blank.
                body: reason === '' ? { decision } : { decision, reason },
            },
            {
                onSuccess: () => {
                    notify.done(
                        decision === 'approve'
                            ? 'Approval granted'
                            : 'Approval denied'
                    )
                    void queryClient.invalidateQueries({
                        queryKey: attentionEndpoints.list.key(),
                    })
                    void queryClient.invalidateQueries({
                        queryKey: approvalEndpoints.list.key(),
                    })
                    setReason('')
                    onClose()
                },
                onError: (error) => {
                    notify.failed(
                        'Could not record the decision',
                        getErrorMessage(error)
                    )
                },
            }
        )
    }

    const facts = approvalFacts(request?.scope ?? {})

    return (
        <FormSheet
            open={approvalId !== null}
            onOpenChange={(open) => {
                if (!open) close()
            }}
            title="Review approval"
            description="An approval is consent to exactly this action, once. Deciding it needs the approval capability and a fresh passkey proof."
            pending={decide.isPending}
            footer={
                <div className="flex w-full flex-wrap items-center justify-end gap-2">
                    <Button
                        variant="outline"
                        autoFocus
                        disabled={decide.isPending}
                        onClick={close}
                    >
                        Cancel
                    </Button>
                    <Button
                        variant="outline"
                        disabled={!canDecide || decide.isPending}
                        onClick={() => {
                            if (request !== undefined) act(request.id, 'deny')
                        }}
                    >
                        {decide.isPending ? 'Working…' : 'Deny'}
                    </Button>
                    <Button
                        disabled={!canDecide || decide.isPending}
                        onClick={() => {
                            if (request !== undefined) act(request.id, 'approve')
                        }}
                    >
                        Approve
                    </Button>
                </div>
            }
        >
            {query.isLoading ? (
                <p className="text-muted-foreground text-sm">Reading the request…</p>
            ) : query.isError ? (
                <p className="text-destructive text-sm">
                    {getErrorMessage(query.error)}
                </p>
            ) : request === undefined ? (
                <p className="text-muted-foreground text-sm">
                    This request is no longer pending — it may have been decided
                    or expired. The queue refreshes on its own.
                </p>
            ) : (
                <div className="space-y-4">
                    <div className="space-y-1">
                        <p className="text-sm font-medium">
                            {approvalAction(request.permission)}{' '}
                            <span className="font-mono text-xs">
                                {request.permission}
                            </span>
                        </p>
                        <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
                            <span>
                                {String(request.approvals)} of{' '}
                                {String(request.requiredApprovals)} approvals
                            </span>
                            <span aria-hidden>·</span>
                            <span>
                                expires <Time iso={request.expiresAt} />
                            </span>
                        </p>
                    </div>

                    {facts.length > 0 ? (
                        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                            {facts.map((fact) => (
                                <div key={fact.label} className="flex gap-1">
                                    <dt className="text-muted-foreground">
                                        {fact.label}:
                                    </dt>
                                    <dd className="font-mono break-all">
                                        {fact.value}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    ) : null}

                    <div className="space-y-1">
                        <p className="text-xs font-medium">Why</p>
                        <p className="text-muted-foreground text-sm">
                            {request.reason}
                        </p>
                        <p className="text-muted-foreground font-mono text-xs break-all">
                            {request.actionHash}
                        </p>
                    </div>

                    {isSelf ? (
                        <p className="text-muted-foreground text-sm">
                            This is your own request: another approver has to
                            decide it.
                        </p>
                    ) : (
                        <FormField
                            label="Reason for the decision"
                            hint="Optional. Recorded on the audit row for this decision."
                            error={
                                reason.length > REASON_MAX
                                    ? `Keep it under ${String(REASON_MAX)} characters.`
                                    : undefined
                            }
                        >
                            <Textarea
                                value={reason}
                                disabled={decide.isPending}
                                onChange={(event) => {
                                    setReason(event.target.value)
                                }}
                            />
                        </FormField>
                    )}
                </div>
            )}
        </FormSheet>
    )
}
