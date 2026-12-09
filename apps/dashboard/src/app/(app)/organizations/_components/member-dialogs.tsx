'use client'

import type { OrganizationMember } from '@deployer/bff-contracts/modules/organizations'
import { ConfirmDialog } from '@deployer/ui/dashboard'

import {
    useLeaveOrganization,
    useRemoveMember,
    useTransferOwnership,
} from '@/domains/organizations/hooks'

import { MemberRoleSheet } from './member-role-sheet'

export type MemberAction = 'role' | 'remove' | 'transfer'

export interface MemberTarget {
    member: OrganizationMember
    action: MemberAction
}

function RemoveMemberDialog({
    organizationId,
    member,
    onClose,
}: {
    organizationId: string
    member: OrganizationMember
    onClose: () => void
}) {
    const remove = useRemoveMember(onClose)
    return (
        <ConfirmDialog
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={`Remove ${member.name}?`}
            consequence="They lose access to this organization's projects and services. Their account is not deleted, and they can be invited again."
            confirmLabel="Remove member"
            pending={remove.pending}
            onConfirm={() =>
                remove.mutateAsync({
                    params: { organizationId, userId: member.userId },
                })
            }
        />
    )
}

function TransferOwnershipDialog({
    organizationId,
    member,
    onClose,
}: {
    organizationId: string
    member: OrganizationMember
    onClose: () => void
}) {
    const transfer = useTransferOwnership(onClose)
    return (
        <ConfirmDialog
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={`Transfer ownership to ${member.name}?`}
            consequence="They become the owner and can manage members, transfer ownership again and delete the organization. You become an admin."
            confirmLabel="Transfer ownership"
            pending={transfer.pending}
            onConfirm={() =>
                transfer.mutateAsync({
                    params: { organizationId },
                    body: { userId: member.userId },
                })
            }
        />
    )
}

/**
 * The leave confirmation. Leaving the last owner is refused by identity, so the members screen
 * only offers this when the caller does not hold the owner-only transfer capability.
 */
export function LeaveOrganizationDialog({
    organizationId,
    open,
    onOpenChange,
    onLeft,
}: {
    organizationId: string
    open: boolean
    onOpenChange: (open: boolean) => void
    onLeft: () => void
}) {
    const leave = useLeaveOrganization(onLeft)
    return (
        <ConfirmDialog
            open={open}
            onOpenChange={onOpenChange}
            title="Leave this organization?"
            consequence="You lose access to its projects, services and databases. An owner or admin has to invite you again to bring you back."
            confirmLabel="Leave organization"
            pending={leave.pending}
            onConfirm={() =>
                leave.mutateAsync({
                    params: { organizationId },
                    query: undefined,
                    body: undefined,
                    headers: undefined,
                })
            }
        />
    )
}

/** Whichever dialog the chosen member verb opens. Mount one per page. */
export function MemberDialogs({
    organizationId,
    target,
    onClose,
}: {
    organizationId: string
    target: MemberTarget | null
    onClose: () => void
}) {
    if (target === null) return null
    switch (target.action) {
        case 'role':
            return (
                <MemberRoleSheet
                    organizationId={organizationId}
                    member={target.member}
                    onClose={onClose}
                />
            )
        case 'remove':
            return (
                <RemoveMemberDialog
                    organizationId={organizationId}
                    member={target.member}
                    onClose={onClose}
                />
            )
        case 'transfer':
            return (
                <TransferOwnershipDialog
                    organizationId={organizationId}
                    member={target.member}
                    onClose={onClose}
                />
            )
    }
}
