'use client'

import { Check, Copy } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { INVITATION_TTL_HOURS } from '@deployer/identity-contracts'

import { Form, FormField, FormSheet } from '@/components/forms'
import { useCreateInvitation } from '@/domains/invitation/hooks'
import { useManagedRoles } from '@/domains/roles/hooks'
import { sessionRoleName } from '@/lib/access/capabilities'
import { useCan } from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import {
    grantableRoles,
    platformRoles,
    roleBySlug,
} from '../_utils/roles'

interface Issued {
    email: string
    url: string
}

/**
 * Invite one person. There is no mail transport in this product, so the answer
 * is a link shown exactly once; the ledger (`?view=invitations`) never carries
 * the token.
 */
export function InviteSheet({ onClose }: { onClose: () => void }) {
    const create = useCreateInvitation()
    const canRoleRead = useCan('role:read')
    const rolesQuery = useManagedRoles({ enabled: canRoleRead })
    const { data: session } = useSession()
    const [email, setEmail] = useState('')
    const [role, setRole] = useState('')
    const [failure, setFailure] = useState<string | null>(null)
    const [issued, setIssued] = useState<Issued | null>(null)
    const [copied, setCopied] = useState(false)

    const roles = platformRoles(rolesQuery.data?.data)
    const viewerRank = roleBySlug(roles, sessionRoleName(session))?.rank
    const options = grantableRoles(roles, viewerRank)
    const effectiveRole =
        role !== ''
            ? role
            : (options.find((entry) => entry.name === 'user')?.name ??
              options.at(-1)?.name ??
              '')

    const submit = async () => {
        setFailure(null)
        const address = email.trim()
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
            setFailure('Enter an email address.')
            return
        }
        if (effectiveRole === '') {
            setFailure('Choose a role.')
            return
        }
        try {
            const result = await create.mutateAsync({
                email: address,
                role: effectiveRole,
            })
            setIssued({
                email: address,
                url: `${window.location.origin}/invite?token=${encodeURIComponent(result.token)}`,
            })
        } catch (error) {
            setFailure(getErrorMessage(error))
        }
    }

    const copy = () => {
        if (issued === null) return
        void navigator.clipboard.writeText(issued.url).then(() => {
            setCopied(true)
        })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Invite a person"
            description="Creates a pending invitation. The account exists only after the link is opened and a password set."
            pending={create.isPending}
        >
            {issued === null ? (
                <Form
                    onSubmit={() => void submit()}
                    pending={create.isPending}
                    className="space-y-4"
                >
                    <FormField
                        label="Email address"
                        required
                        hint="The invitation is bound to this address."
                        error={failure ?? undefined}
                    >
                        <Input
                            type="email"
                            autoComplete="off"
                            autoFocus
                            value={email}
                            disabled={create.isPending}
                            onChange={(event) => {
                                setEmail(event.target.value)
                            }}
                        />
                    </FormField>

                    <FormField
                        label="Role"
                        required
                        hint="Only roles below your own are offered; the server refuses the rest."
                    >
                        <Select
                            value={effectiveRole}
                            onValueChange={(value) => {
                                setRole(value)
                            }}
                            disabled={
                                create.isPending ||
                                options.length === 0 ||
                                !canRoleRead
                            }
                        >
                            <SelectTrigger aria-label="Invited role">
                                <SelectValue placeholder="Choose a role" />
                            </SelectTrigger>
                            <SelectContent>
                                {options.map((entry) => (
                                    <SelectItem
                                        key={entry.id}
                                        value={entry.name}
                                    >
                                        {entry.label} · rank {entry.rank}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </FormField>

                    {!canRoleRead ? (
                        <p className="text-muted-foreground text-sm">
                            Choosing a role needs the <code>role:read</code>{' '}
                            capability, which this account does not hold.
                        </p>
                    ) : options.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            The role catalogue has nothing below your own rank,
                            so you cannot invite anyone from this account.
                        </p>
                    ) : null}

                    <div className="flex justify-end gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={create.isPending}
                            onClick={onClose}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            loading={create.isPending}
                            disabled={
                                create.isPending ||
                                options.length === 0 ||
                                effectiveRole === ''
                            }
                        >
                            Create invitation
                        </Button>
                    </div>
                </Form>
            ) : (
                <div className="space-y-4">
                    <p className="text-sm">
                        Invitation for{' '}
                        <span className="font-medium">{issued.email}</span>.
                        Hand this link over out of band — it is shown once and
                        expires in {INVITATION_TTL_HOURS} hours.
                    </p>
                    <div className="flex items-center gap-2">
                        <Input
                            readOnly
                            aria-label="Invitation link"
                            value={issued.url}
                            className="font-mono text-xs"
                        />
                        <Button
                            type="button"
                            variant="outline"
                            onClick={copy}
                        >
                            {copied ? (
                                <Check className="mr-1.5 size-3.5" aria-hidden />
                            ) : (
                                <Copy className="mr-1.5 size-3.5" aria-hidden />
                            )}
                            {copied ? 'Copied' : 'Copy link'}
                        </Button>
                    </div>
                    <div className="flex justify-end">
                        <Button type="button" onClick={onClose}>
                            Done
                        </Button>
                    </div>
                </div>
            )}
        </FormSheet>
    )
}
