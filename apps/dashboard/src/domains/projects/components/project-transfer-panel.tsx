'use client'

import { ArrowRightLeft, X } from 'lucide-react'
import { useState } from 'react'

import type { ProjectTransferPreview } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    Panel,
    Select,
    SkeletonRows,
    Textarea,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useAcceptTransfer,
    useCancelTransfer,
    useDeclineTransfer,
    useOfferOwnership,
    usePendingTransfer,
    useProjectMembers,
    useTransferPreview,
} from '../hooks'
import { capabilityChangeLines, projectRoleLabel } from '../model'

function TransferPreviewView({ preview }: { preview: ProjectTransferPreview }) {
    const fromLines = capabilityChangeLines(preview.from.capabilities)
    const toLines = capabilityChangeLines(preview.to.capabilities)
    return (
        <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                    <h4 className="font-medium">Current owner</h4>
                    <p className="text-sm break-all">
                        {preview.from.userId}:{' '}
                        {projectRoleLabel(preview.from.role)} →{' '}
                        {projectRoleLabel(preview.from.becomes)}
                    </p>
                    {fromLines.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No capability changes listed.
                        </p>
                    ) : (
                        <ul className="text-muted-foreground list-disc ps-5 text-sm">
                            {fromLines.map((line) => (
                                <li key={line}>{line}</li>
                            ))}
                        </ul>
                    )}
                </div>
                <div className="space-y-1">
                    <h4 className="font-medium">New owner</h4>
                    <p className="text-sm break-all">
                        {preview.to.userId}:{' '}
                        {preview.to.role === null
                            ? 'Not a member yet'
                            : projectRoleLabel(preview.to.role)}{' '}
                        → {projectRoleLabel(preview.to.becomes)}
                    </p>
                    <p className="text-muted-foreground text-sm">
                        Requires the maintainer role first.
                    </p>
                    {toLines.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No capability changes listed.
                        </p>
                    ) : (
                        <ul className="text-muted-foreground list-disc ps-5 text-sm">
                            {toLines.map((line) => (
                                <li key={line}>{line}</li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>

            <div className="space-y-1">
                <h4 className="font-medium">Seats and plan</h4>
                <p className="text-sm">
                    {preview.quota.seatsUsed} of {preview.quota.seatsLimit}{' '}
                    seats used on plan {preview.quota.planId}.
                </p>
                <p className="text-muted-foreground text-sm">
                    {preview.quota.note}
                </p>
            </div>

            <div className="space-y-1">
                <h4 className="font-medium">Billing and metering</h4>
                <p className="text-sm break-all">
                    Attribution moves from {preview.billing.attributionFrom} to{' '}
                    {preview.billing.attributionTo}.
                </p>
                <p className="text-muted-foreground text-sm">
                    {preview.billing.note}
                </p>
            </div>

            {preview.warnings.length > 0 ? (
                <InlineAlert tone="warn" title="Check before you offer">
                    <ul className="list-disc ps-5">
                        {preview.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}

            {preview.refusal === null ? null : (
                <InlineAlert
                    tone="danger"
                    title="This transfer can’t be offered yet"
                >
                    {preview.refusal.message}
                </InlineAlert>
            )}
        </div>
    )
}

/**
 * Ownership transfer as an offer (E02).
 *
 * The owner picks a maintainer, reviews what the hand-over would do
 * (role and capability changes for both people, seat usage, billing
 * attribution), and offers. Ownership does NOT move on the offer — it
 * moves only when the target accepts the pending offer. The owner can
 * cancel a live offer; the target can accept or decline it.
 */
export function ProjectTransferPanel({
    projectId,
    projectName,
    viewerId,
    ownerId,
    archived = false,
}: {
    projectId: string
    projectName?: string
    viewerId: string | undefined
    ownerId: string | undefined
    archived?: boolean
}) {
    const members = useProjectMembers(projectId)
    const pendingTransfer = usePendingTransfer(projectId)
    const [targetUserId, setTargetUserId] = useState('')
    const [note, setNote] = useState('')
    const [confirmingAccept, setConfirmingAccept] = useState(false)
    const [confirmingDecline, setConfirmingDecline] = useState(false)
    const [confirmingCancel, setConfirmingCancel] = useState(false)

    const preview = useTransferPreview(projectId, targetUserId)
    const offerOwnership = useOfferOwnership()
    const acceptTransfer = useAcceptTransfer()
    const declineTransfer = useDeclineTransfer()
    const cancelTransfer = useCancelTransfer()

    const isOwner =
        viewerId !== undefined && ownerId !== undefined && viewerId === ownerId
    const offer = pendingTransfer.data?.offer ?? null
    const viewerIsTarget =
        offer !== null && viewerId !== undefined && offer.toUserId === viewerId
    const viewerIsOfferOwner =
        offer !== null &&
        viewerId !== undefined &&
        offer.fromUserId === viewerId
    const maintainers = (members.data?.members ?? []).filter(
        (member) => member.role === 'maintainer' && member.userId !== viewerId
    )
    const previewData = preview.data
    const canOffer =
        isOwner &&
        !archived &&
        targetUserId !== '' &&
        previewData !== undefined &&
        previewData.canTransfer

    return (
        <Panel
            title="Ownership"
            description="Ownership moves only when the new owner accepts an offer. Offering alone changes nothing."
            padded
        >
            <div className="space-y-6">
                {archived ? (
                    <InlineAlert tone="warn" title="This project is archived">
                        Ownership cannot be transferred while the project is
                        archived. Restore the project first.
                    </InlineAlert>
                ) : null}

                {offer === null ? null : (
                    <section
                        aria-label="Pending ownership offer"
                        className="space-y-3"
                    >
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-medium">
                                Pending ownership offer
                            </h3>
                            <Badge>{offer.status}</Badge>
                        </div>
                        <p className="text-sm">
                            Offered to{' '}
                            <span className="font-medium break-all">
                                {offer.toUserId}
                            </span>{' '}
                            by{' '}
                            <span className="break-all">
                                {offer.fromUserId}
                            </span>
                            . Expires <Time value={offer.expiresAt} />.
                        </p>
                        <TransferPreviewView preview={offer.preview} />
                        <div className="flex flex-wrap gap-2">
                            {viewerIsOfferOwner ? (
                                <Button
                                    iconStart={<X aria-hidden />}
                                    loading={cancelTransfer.pending}
                                    onClick={() => {
                                        setConfirmingCancel(true)
                                    }}
                                >
                                    Cancel offer
                                </Button>
                            ) : null}
                            {viewerIsTarget ? (
                                <>
                                    <Button
                                        variant="primary"
                                        disabled={archived}
                                        loading={acceptTransfer.pending}
                                        onClick={() => {
                                            setConfirmingAccept(true)
                                        }}
                                    >
                                        Accept ownership
                                    </Button>
                                    <Button
                                        loading={declineTransfer.pending}
                                        onClick={() => {
                                            setConfirmingDecline(true)
                                        }}
                                    >
                                        Decline
                                    </Button>
                                </>
                            ) : null}
                        </div>
                        {viewerIsTarget ? (
                            <p className="text-muted-foreground text-sm">
                                Accepting makes you the owner; the current owner
                                becomes a maintainer. Declining leaves ownership
                                where it is.
                            </p>
                        ) : null}
                    </section>
                )}

                {isOwner ? (
                    <section aria-label="Offer ownership" className="space-y-4">
                        <h3 className="font-medium">Offer ownership</h3>
                        {members.isPending ? (
                            <SkeletonRows rows={2} />
                        ) : members.isError ? (
                            <InlineAlert
                                tone="danger"
                                title="Couldn’t read members"
                                action={
                                    <Button
                                        size="sm"
                                        onClick={() => void members.refetch()}
                                    >
                                        Try again
                                    </Button>
                                }
                            >
                                {errorMessage(members.error)}
                            </InlineAlert>
                        ) : maintainers.length === 0 ? (
                            <InlineAlert
                                tone="info"
                                title="No maintainer to transfer to"
                            >
                                Promote a member to maintainer first — ownership
                                can only be offered to a member whose role is
                                maintainer.
                            </InlineAlert>
                        ) : (
                            <>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <Field
                                        label="Transfer ownership to"
                                        hint="Only maintainers can receive ownership."
                                    >
                                        <Select
                                            value={targetUserId}
                                            disabled={archived}
                                            onValueChange={setTargetUserId}
                                            options={maintainers.map(
                                                (member) => ({
                                                    value: member.userId,
                                                    label: member.userId,
                                                    description:
                                                        projectRoleLabel(
                                                            member.role
                                                        ),
                                                })
                                            )}
                                        />
                                    </Field>
                                    <Field
                                        label="Note for the new owner"
                                        optional
                                        hint="Shown with the offer. 500 characters at most."
                                    >
                                        <Textarea
                                            rows={2}
                                            maxLength={500}
                                            value={note}
                                            disabled={archived}
                                            onChange={(event) => {
                                                setNote(event.target.value)
                                            }}
                                        />
                                    </Field>
                                </div>

                                {targetUserId ===
                                '' ? null : preview.isPending ? (
                                    <SkeletonRows rows={3} />
                                ) : preview.isError ? (
                                    <InlineAlert
                                        tone="danger"
                                        title="Couldn’t preview the transfer"
                                        action={
                                            <Button
                                                size="sm"
                                                onClick={() =>
                                                    void preview.refetch()
                                                }
                                            >
                                                Try again
                                            </Button>
                                        }
                                    >
                                        {errorMessage(preview.error)}
                                    </InlineAlert>
                                ) : previewData === undefined ? null : (
                                    <TransferPreviewView
                                        preview={previewData}
                                    />
                                )}

                                <div className="flex flex-wrap items-center gap-3">
                                    <Button
                                        variant="primary"
                                        iconStart={
                                            <ArrowRightLeft aria-hidden />
                                        }
                                        loading={offerOwnership.pending}
                                        disabled={!canOffer}
                                        onClick={() => {
                                            offerOwnership.mutate({
                                                projectId,
                                                userId: targetUserId,
                                                ...(note.trim() === ''
                                                    ? {}
                                                    : { note: note.trim() }),
                                            })
                                        }}
                                    >
                                        Offer ownership
                                    </Button>
                                    <span className="text-muted-foreground text-sm">
                                        The new owner still has to accept before
                                        anything changes.
                                    </span>
                                </div>
                            </>
                        )}
                    </section>
                ) : viewerIsTarget ? null : (
                    <p className="text-muted-foreground text-sm">
                        Only the project owner can offer ownership of this
                        project.
                    </p>
                )}
            </div>

            <ConfirmDialog
                open={confirmingAccept && offer !== null}
                onOpenChange={setConfirmingAccept}
                title={`Accept ownership of ${projectName ?? 'this project'}?`}
                consequence="You become the owner of this project and the current owner becomes a maintainer. Billing and metering attribution move to you as the preview showed."
                confirmLabel="Accept ownership"
                destructive={false}
                pending={acceptTransfer.pending}
                onConfirm={async () => {
                    if (offer === null) return
                    await acceptTransfer.mutateAsync({
                        transferId: offer.id,
                    })
                }}
            />
            <ConfirmDialog
                open={confirmingDecline && offer !== null}
                onOpenChange={setConfirmingDecline}
                title="Decline this ownership offer?"
                consequence="The offer is marked declined and ownership stays with the current owner. The project owner can offer ownership again later."
                confirmLabel="Decline offer"
                destructive={false}
                pending={declineTransfer.pending}
                onConfirm={async () => {
                    if (offer === null) return
                    await declineTransfer.mutateAsync({
                        transferId: offer.id,
                    })
                }}
            />
            <ConfirmDialog
                open={confirmingCancel && offer !== null}
                onOpenChange={setConfirmingCancel}
                title="Cancel this ownership offer?"
                consequence="The pending offer is cancelled and ownership stays with you. You can offer ownership to a maintainer again later."
                confirmLabel="Cancel offer"
                pending={cancelTransfer.pending}
                onConfirm={async () => {
                    await cancelTransfer.mutateAsync({ projectId })
                }}
            />
        </Panel>
    )
}
