'use client'

import { useRef, type ReactNode, type RefObject } from 'react'

import type { ReleaseApproval } from '@deployer/bff-contracts'
import {
    Button,
    InlineAlert,
    Sheet,
    SheetClose,
    SheetContent,
    StatusMark,
    Textarea,
    Time,
} from '@deployer/ui/dashboard'

import { approvalProgressLabel } from '@/domains/releases/models'
import { OFFLINE_READ_ONLY_MESSAGE } from '@/lib/offline/policy'

import { approvalStateMark } from './approval-model'

const REASON_MAX = 500
const COMMENT_MAX = 2000

export interface ApprovalDecisionSheetProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    /** The deployment's name in a sentence: "api in production". */
    title: string
    approval: ReleaseApproval
    /** The caller's project role came back; a failed read is not "known". */
    roleKnown: boolean
    canApprove: boolean
    canBreakGlass: boolean
    viewerHasVoted: boolean
    pending: boolean
    /** The tab is offline: every decision is refused with the typed message. */
    offline?: boolean
    /** The mutation's typed failure, shown in words and never as a success. */
    error?: string | undefined
    comment: string
    onCommentChange: (comment: string) => void
    onApprove: () => void
    onReject: () => void
    onBreakGlass: () => void
    /** The two reason forms that own the reject and break-glass paths. */
    children?: ReactNode
    /**
     * The control that opened the sheet. A controlled Radix sheet with no
     * `Trigger` cannot return focus to an external opener on close, so the
     * route hands its opener here and the sheet restores it explicitly.
     */
    openerRef?: RefObject<HTMLElement | null>
}

/**
 * One deployment's decision, presented from data the route already read.
 *
 * ── GATES ──────────────────────────────────────────────────────────────────
 * The route passes the same authority the release page uses: `releaseAuthority`
 * from the viewer's project role, the platform break-glass allowance, and the
 * server's own `requestedByYou` / `canBreakGlass` answers. This component never
 * derives a rule of its own; it only words a disabled control.
 *
 * ── WHAT IT DOES NOT OFFER ─────────────────────────────────────────────────
 * There is no deploy, rollback or secret action here. Approve, reject and
 * break-glass are the release gate's existing mutations, and the confirm button
 * names the deployment.
 */
export function ApprovalDecisionSheet({
    open,
    onOpenChange,
    title,
    approval,
    roleKnown,
    canApprove,
    canBreakGlass,
    viewerHasVoted,
    pending,
    offline = false,
    error,
    comment,
    onCommentChange,
    onApprove,
    onReject,
    onBreakGlass,
    children,
    openerRef,
}: ApprovalDecisionSheetProps) {
    const cancelRef = useRef<HTMLButtonElement>(null)
    const state = approvalStateMark(approval.status)
    const awaitingDecision = approval.status === 'pending'
    const serverCanApprove = approval.canApprove
    const approveShown =
        awaitingDecision &&
        !viewerHasVoted &&
        (serverCanApprove || canApprove || !roleKnown)
    const rejectShown = awaitingDecision && (canApprove || !roleKnown)
    const breakGlassShown =
        awaitingDecision && (approval.canBreakGlass || canBreakGlass)

    const disabledReason = !roleKnown
        ? 'Your role on this project could not be checked. Reload before deciding.'
        : approval.requestedByYou
          ? 'You asked for this deployment, so a different approver has to decide it.'
          : 'Only a project owner or maintainer can decide a deployment approval.'

    return (
        <Sheet
            open={open}
            onOpenChange={(next) => {
                // `pending` blocks every close path, including Esc and the X.
                if (!next && pending) return
                onOpenChange(next)
            }}
        >
            <SheetContent
                title={`Approve deployment of ${title}`}
                description="The decision is recorded against this deployment. Approving is consent to exactly this release; rejecting stops it."
                onOpenAutoFocus={(event) => {
                    event.preventDefault()
                    cancelRef.current?.focus()
                }}
                onCloseAutoFocus={(event) => {
                    const opener = openerRef?.current
                    if (opener instanceof HTMLElement && opener.isConnected) {
                        event.preventDefault()
                        opener.focus()
                    }
                }}
                footer={
                    <>
                        <SheetClose asChild>
                            <Button
                                ref={cancelRef}
                                autoFocus
                                variant="secondary"
                                disabled={pending}
                            >
                                Cancel
                            </Button>
                        </SheetClose>
                        {rejectShown ? (
                            <Button
                                variant="danger"
                                disabled={pending || offline || !roleKnown}
                                title={
                                    !roleKnown
                                        ? 'Your role on this project could not be checked. Reload before deciding.'
                                        : undefined
                                }
                                onClick={onReject}
                            >
                                Reject deployment
                            </Button>
                        ) : null}
                        {breakGlassShown ? (
                            <Button
                                variant="quiet"
                                disabled={pending || offline}
                                onClick={onBreakGlass}
                            >
                                Break glass
                            </Button>
                        ) : null}
                        {approveShown ? (
                            <Button
                                variant="primary"
                                loading={pending}
                                disabled={
                                    pending || offline || !serverCanApprove
                                }
                                title={
                                    serverCanApprove
                                        ? undefined
                                        : (disabledReason ?? undefined)
                                }
                                onClick={onApprove}
                            >
                                {`Approve ${title}`}
                            </Button>
                        ) : null}
                    </>
                }
            >
                <div className="space-y-4">
                    {offline ? (
                        <InlineAlert
                            tone="warn"
                            title="Offline — decisions are refused"
                        >
                            The console is read-only without a network. A
                            decision would be refused with{' '}
                            <code className="font-mono">offline_read_only</code>
                            ; nothing is queued and nothing is reported as
                            saved. Reconnect, then decide.
                        </InlineAlert>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-3">
                        <StatusMark tone={state.tone} word={state.word} />
                        <span className="text-muted-foreground text-sm">
                            {approvalProgressLabel(approval)}
                        </span>
                    </div>

                    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                        <div>
                            <dt className="text-muted-foreground">Asked by</dt>
                            <dd>
                                {approval.requestedByYou
                                    ? 'You'
                                    : (approval.requestedByName ?? 'Someone')}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground">
                                Needs the role
                            </dt>
                            <dd>{approval.requiredRole}</dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground">Asked</dt>
                            <dd>
                                <Time value={approval.createdAt} />
                            </dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground">Expires</dt>
                            <dd>
                                <Time value={approval.expiresAt} />
                            </dd>
                        </div>
                    </dl>

                    {awaitingDecision && !roleKnown && !serverCanApprove ? (
                        <InlineAlert
                            tone="warn"
                            title="Your role could not be checked"
                        >
                            {disabledReason}
                        </InlineAlert>
                    ) : null}

                    {awaitingDecision &&
                    approval.requestedByYou &&
                    !serverCanApprove ? (
                        <InlineAlert
                            tone="info"
                            title="This is your own request"
                        >
                            {disabledReason} You can still reject it. Nobody
                            else can approve your own deployment unless you are
                            the project's only member.
                        </InlineAlert>
                    ) : null}

                    {awaitingDecision &&
                    approval.requestedByYou &&
                    serverCanApprove ? (
                        <InlineAlert
                            tone="info"
                            title="This is your own request"
                        >
                            You are the only member of this project, so the
                            platform lets you approve your own deployment. You
                            can still reject it.
                        </InlineAlert>
                    ) : null}

                    {awaitingDecision && viewerHasVoted ? (
                        <InlineAlert
                            tone="info"
                            title="Your decision is already recorded"
                        >
                            The deployment stays parked until the remaining
                            distinct approvers decide.
                        </InlineAlert>
                    ) : null}

                    {!awaitingDecision ? (
                        <InlineAlert
                            tone="info"
                            title={`This approval is ${state.word.toLowerCase()}`}
                        >
                            No decision is possible here. Open the deployment to
                            read its record.
                        </InlineAlert>
                    ) : null}

                    {awaitingDecision && serverCanApprove && !viewerHasVoted ? (
                        <label className="block space-y-1">
                            <span className="text-sm font-medium">
                                Comment (optional)
                            </span>
                            <Textarea
                                rows={3}
                                maxLength={COMMENT_MAX}
                                value={comment}
                                disabled={pending}
                                onChange={(event) => {
                                    onCommentChange(event.target.value)
                                }}
                            />
                            <span className="text-muted-foreground block text-sm">
                                Stored with your approval, so the record says
                                why.
                            </span>
                        </label>
                    ) : null}

                    {error === undefined ? null : (
                        <InlineAlert
                            tone="danger"
                            title="The decision was not recorded"
                        >
                            {error}
                            {error.toLowerCase().includes('offline') &&
                            !error.includes(OFFLINE_READ_ONLY_MESSAGE)
                                ? ' Reconnect before deciding; the action was not queued.'
                                : ''}
                        </InlineAlert>
                    )}
                </div>
                {children}
            </SheetContent>
        </Sheet>
    )
}

/** The reject form's hard limit, exported so the route and a test agree. */
export const APPROVAL_REASON_MAX = REASON_MAX
