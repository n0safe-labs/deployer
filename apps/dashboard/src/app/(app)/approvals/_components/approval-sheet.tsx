'use client'

import { useRef, useState, type ReactNode, type RefObject } from 'react'

import type { ReleaseDetail } from '@deployer/bff-contracts'
import {
    Button,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    NotChecked,
    ReadError,
    rules,
    Sheet,
    SheetClose,
    SheetContent,
    SkeletonCard,
    Textarea,
    useFormState,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { usePromotionEligibility } from '@/domains/insights/hooks'
import { releaseAuthority } from '@/domains/releases/core/authority'
import {
    useApproveRelease,
    useBreakGlassRelease,
    useRejectRelease,
    useRelease,
} from '@/domains/releases/hooks'
import { releaseTitle } from '@/domains/releases/models'
import { useSession } from '@/lib/auth'
import {
    offlineRefusalFromError,
    OFFLINE_READ_ONLY_MESSAGE,
} from '@/lib/offline/policy'
import { useOnline } from '@/lib/offline/use-online'

import {
    APPROVAL_REASON_MAX,
    ApprovalDecisionSheet,
} from './approval-decision-sheet'

/** A mutation failure in words: the typed offline refusal verbatim, never a success. */
function decisionErrorMessage(error: unknown): string {
    return offlineRefusalFromError(error)
        ? OFFLINE_READ_ONLY_MESSAGE
        : errorMessage(error)
}

/**
 * The `?release=<id>` sheet. The route owns the URL; this component owns the typed
 * decision and reuses the release page's exact gates and mutations.
 */
export function ApprovalSheet({
    releaseId,
    onClose,
    openerRef,
}: {
    releaseId: string | null
    onClose: () => void
    openerRef?: RefObject<HTMLElement | null>
}) {
    if (releaseId === null) return null
    return (
        <ApprovalSheetBody
            releaseId={releaseId}
            onClose={onClose}
            openerRef={openerRef}
        />
    )
}

function StatusSheet({
    title,
    onClose,
    openerRef,
    children,
}: {
    title: string
    onClose: () => void
    openerRef?: RefObject<HTMLElement | null>
    children: ReactNode
}) {
    const closeRef = useRef<HTMLButtonElement>(null)
    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <SheetContent
                title={title}
                onOpenAutoFocus={(event) => {
                    event.preventDefault()
                    closeRef.current?.focus()
                }}
                onCloseAutoFocus={(event) => {
                    const opener = openerRef?.current
                    if (opener instanceof HTMLElement && opener.isConnected) {
                        event.preventDefault()
                        opener.focus()
                    }
                }}
                footer={
                    <SheetClose asChild>
                        <Button ref={closeRef}>Close</Button>
                    </SheetClose>
                }
            >
                {children}
            </SheetContent>
        </Sheet>
    )
}

function ApprovalSheetBody({
    releaseId,
    onClose,
    openerRef,
}: {
    releaseId: string
    onClose: () => void
    openerRef?: RefObject<HTMLElement | null>
}) {
    const query = useRelease(releaseId)

    if (query.isPending) {
        return (
            <StatusSheet
                title="Approval"
                onClose={onClose}
                openerRef={openerRef}
            >
                <SkeletonCard lines={4} />
            </StatusSheet>
        )
    }
    if (query.isError) {
        return (
            <StatusSheet
                title="Approval"
                onClose={onClose}
                openerRef={openerRef}
            >
                <ReadError
                    what="this deployment"
                    onRetry={() => void query.refetch()}
                />
            </StatusSheet>
        )
    }
    return (
        <ApprovalDecision
            release={query.data}
            onClose={onClose}
            onRetry={() => void query.refetch()}
            openerRef={openerRef}
        />
    )
}

function ApprovalDecision({
    release,
    onClose,
    onRetry,
    openerRef,
}: {
    release: ReleaseDetail
    onClose: () => void
    onRetry: () => void
    openerRef?: RefObject<HTMLElement | null>
}) {
    const online = useOnline()
    const { data: session } = useSession()
    const promotion = usePromotionEligibility(release.serviceId)
    const authority = releaseAuthority(promotion.viewerRole)
    const platformBreakGlass = useCan('deployment:break-glass')

    const [comment, setComment] = useState('')
    const [rejectOpen, setRejectOpen] = useState(false)
    const [breakGlassOpen, setBreakGlassOpen] = useState(false)

    const approve = useApproveRelease({
        onDone: () => {
            setComment('')
            onClose()
        },
    })
    const reject = useRejectRelease({
        onDone: () => {
            setRejectOpen(false)
            onClose()
        },
    })
    const breakGlass = useBreakGlassRelease({
        onDone: () => {
            setBreakGlassOpen(false)
            onClose()
        },
    })

    const rejectForm = useFormState({
        initial: { reason: '' },
        rules: {
            reason: [
                rules.required('Say why you are rejecting this deployment'),
                rules.maxLength(
                    APPROVAL_REASON_MAX,
                    `Use at most ${String(APPROVAL_REASON_MAX)} characters`
                ),
            ],
        },
    })
    const breakGlassForm = useFormState({
        initial: { reason: '' },
        rules: {
            reason: [
                rules.required('Say why you are breaking glass'),
                rules.maxLength(
                    APPROVAL_REASON_MAX,
                    `Use at most ${String(APPROVAL_REASON_MAX)} characters`
                ),
            ],
        },
    })

    const approval = release.approval
    const title = releaseTitle(release)
    const viewerId = session?.user.id ?? null
    const viewerHasVoted =
        approval !== null &&
        viewerId !== null &&
        approval.votes.some((vote) => vote.userId === viewerId)
    const pending = approve.pending || reject.pending || breakGlass.pending
    const failure = approve.error ?? reject.error ?? breakGlass.error

    if (release.notChecked.includes('approval')) {
        return (
            <StatusSheet
                title={`Approval of ${title}`}
                onClose={onClose}
                openerRef={openerRef}
            >
                <NotChecked sources={['the approval record']} onRetry={onRetry}>
                    Without the approval record this decision cannot be shown or
                    made.
                </NotChecked>
            </StatusSheet>
        )
    }

    if (approval === null) {
        return (
            <StatusSheet
                title={`Approval of ${title}`}
                onClose={onClose}
                openerRef={openerRef}
            >
                <InlineAlert
                    tone="info"
                    title="This deployment has no approval gate"
                >
                    It did not wait for a decision, so there is nothing to
                    approve or reject here.
                </InlineAlert>
            </StatusSheet>
        )
    }

    const guardOffline = () => {
        // Every button is disabled offline; this is defence in depth, not a second gate.
        if (!online) return true
        return false
    }

    return (
        <>
            <ApprovalDecisionSheet
                open
                onOpenChange={(next) => {
                    if (!next) onClose()
                }}
                title={title}
                approval={approval}
                roleKnown={promotion.roleKnown}
                canApprove={authority.canApprove}
                canBreakGlass={platformBreakGlass}
                viewerHasVoted={viewerHasVoted}
                pending={pending}
                offline={!online}
                openerRef={openerRef}
                error={
                    failure === null ? undefined : decisionErrorMessage(failure)
                }
                comment={comment}
                onCommentChange={setComment}
                onApprove={() => {
                    if (guardOffline()) return
                    approve.mutate({
                        id: release.id,
                        ...(comment.trim() === ''
                            ? {}
                            : { comment: comment.trim() }),
                    })
                }}
                onReject={() => {
                    if (guardOffline()) return
                    setRejectOpen(true)
                }}
                onBreakGlass={() => {
                    if (guardOffline()) return
                    setBreakGlassOpen(true)
                }}
            >
                <FormSheet
                    open={rejectOpen}
                    onOpenChange={(next) => {
                        setRejectOpen(next)
                        if (!next) rejectForm.reset()
                    }}
                    title={`Reject the deployment of ${title}`}
                    description="The deployment is stopped and recorded as rejected, with your reason."
                    submitLabel="Reject deployment"
                    pending={reject.pending}
                    submitDisabled={!online}
                    error={
                        reject.error === null
                            ? undefined
                            : decisionErrorMessage(reject.error)
                    }
                    onSubmit={rejectForm.submit((values) => {
                        if (!online) return
                        reject.mutate({
                            id: release.id,
                            reason: values.reason.trim(),
                        })
                    })}
                >
                    {online ? null : (
                        <InlineAlert
                            tone="warn"
                            title="Offline — decisions are refused"
                        >
                            This console is read-only without a network (
                            <code className="font-mono">offline_read_only</code>
                            ). Nothing is queued; reconnect, then decide.
                        </InlineAlert>
                    )}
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
                    title={`Break glass for ${title}`}
                    description="This releases the deployment without the remaining approvals. It is recorded in the audit trail, and it needs a reason."
                    submitLabel="Break glass"
                    pending={breakGlass.pending}
                    submitDisabled={!online}
                    error={
                        breakGlass.error === null
                            ? undefined
                            : decisionErrorMessage(breakGlass.error)
                    }
                    onSubmit={breakGlassForm.submit((values) => {
                        if (!online) return
                        breakGlass.mutate({
                            id: release.id,
                            reason: values.reason.trim(),
                        })
                    })}
                >
                    {online ? null : (
                        <InlineAlert
                            tone="warn"
                            title="Offline — decisions are refused"
                        >
                            This console is read-only without a network (
                            <code className="font-mono">offline_read_only</code>
                            ). Nothing is queued; reconnect, then decide.
                        </InlineAlert>
                    )}
                    <InlineAlert
                        tone="danger"
                        title="This skips the approval gate"
                    >
                        The deployment starts without every approval the policy
                        asks for. The reason below is written to the audit trail
                        with your name.
                    </InlineAlert>
                    <Field
                        label="Reason"
                        error={breakGlassForm.error('reason')}
                        required
                    >
                        <Textarea rows={4} {...breakGlassForm.bind('reason')} />
                    </Field>
                </FormSheet>
            </ApprovalDecisionSheet>
        </>
    )
}
