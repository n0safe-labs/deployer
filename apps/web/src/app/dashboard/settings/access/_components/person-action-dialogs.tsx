'use client'

import { useMutation } from '@tanstack/react-query'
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

import type { User } from '@deployer/identity-contracts'

import {
    ConfirmDestructive,
    Form,
    FormField,
    FormSheet,
} from '@/components/forms'
import { adminEndpoints } from '@/domains/admin/endpoints'
import {
    useAdminBanUser,
    useAdminRemoveUser,
    useAdminUnbanUser,
} from '@/domains/admin/hooks'
import { useManagedRoles } from '@/domains/roles/hooks'
import type { ManagedRole } from '@/domains/roles/hooks'
import { sessionRoleName } from '@/lib/access/capabilities'
import { useCan } from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { useInvalidateAccess } from '../_hooks/use-invalidate-access'
import { useSetPlatformRole } from '../_hooks/use-set-platform-role'
import { permissionLabel } from '../_utils/permissions'
import {
    grantableRoles,
    platformRoles,
    roleBySlug,
} from '../_utils/roles'

import type { PersonAction } from './person-action-menu'


/** The open sheet/menu target shared by the directory and the person page. */
export interface PersonTarget {
    user: User
    action: PersonAction
}

/** `a`, `b` and `c`; long lists are counted instead of printed. */
function describe(keys: readonly string[]): string {
    const labels = keys.map(permissionLabel)
    if (labels.length <= 3) return labels.join(', ')
    return `${labels.slice(0, 3).join(', ')} and ${String(labels.length - 3)} more`
}

function ChangeRoleSheet({
    user,
    roles,
    viewerRank,
    onClose,
}: {
    user: User
    roles: readonly ManagedRole[]
    viewerRank: number | undefined
    onClose: () => void
}) {
    const setRole = useSetPlatformRole()
    const invalidate = useInvalidateAccess()
    const options = grantableRoles(roles, viewerRank)
    const [selected, setSelected] = useState(user.role ?? '')
    const [failure, setFailure] = useState<string | null>(null)

    const current = roleBySlug(roles, user.role)
    const next = roleBySlug(roles, selected)
    const currentPermissions = (current?.permissions ?? []).filter(
        (permission) => permission !== ''
    )
    const nextPermissions = (next?.permissions ?? []).filter(
        (permission) => permission !== ''
    )
    const gained = nextPermissions.filter(
        (permission) => !currentPermissions.includes(permission)
    )
    const lost = currentPermissions.filter(
        (permission) => !nextPermissions.includes(permission)
    )

    const submit = async () => {
        setFailure(null)
        if (selected === '' || selected === user.role) return
        try {
            await setRole.mutateAsync({
                params: { id: user.id },
                body: { role: selected },
            })
            await invalidate(user.id)
            onClose()
        } catch (error) {
            setFailure(getErrorMessage(error))
        }
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Change platform role"
            description={`The role ${user.name} holds on this platform. The change ends their sessions and needs a passkey confirmation.`}
            pending={setRole.isPending}
        >
            <Form onSubmit={() => void submit()} pending={setRole.isPending} className="space-y-4">
                <FormField
                    label="Role"
                    required
                    hint="Only roles below your own are offered; the server refuses the rest."
                >
                    <Select
                        value={selected}
                        onValueChange={(value) => {
                            setSelected(value)
                        }}
                        disabled={setRole.isPending || options.length === 0}
                    >
                        <SelectTrigger aria-label="Platform role">
                            <SelectValue placeholder="Choose a role" />
                        </SelectTrigger>
                        <SelectContent>
                            {options.map((role) => (
                                <SelectItem key={role.id} value={role.name}>
                                    {role.label} · rank {role.rank}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </FormField>

                {options.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No role in the catalogue is below your own, so there is
                        nothing you may assign here.
                    </p>
                ) : null}

                {gained.length > 0 ? (
                    <p className="text-sm">
                        <span className="font-medium">Gains</span>{' '}
                        <span className="text-muted-foreground">
                            {describe(gained)}
                        </span>
                    </p>
                ) : null}
                {lost.length > 0 ? (
                    <p className="text-sm">
                        <span className="font-medium">Loses</span>{' '}
                        <span className="text-muted-foreground">
                            {describe(lost)}
                        </span>
                    </p>
                ) : null}

                {failure === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {failure}
                    </p>
                )}

                <div className="flex justify-end gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={setRole.isPending}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        loading={setRole.isPending}
                        disabled={
                            setRole.isPending ||
                            selected === '' ||
                            selected === user.role
                        }
                    >
                        Save role
                    </Button>
                </div>
            </Form>
        </FormSheet>
    )
}

function SuspendDialog({
    user,
    onClose,
}: {
    user: User
    onClose: () => void
}) {
    const ban = useAdminBanUser()
    const unban = useAdminUnbanUser()
    const invalidate = useInvalidateAccess()
    const suspended = user.banned === true

    return (
        <ConfirmDestructive
            open
            level="consequence"
            title={suspended ? 'Lift the suspension' : 'Suspend this person'}
            objectName={user.name}
            confirmLabel={suspended ? 'Lift suspension' : 'Suspend person'}
            consequence={
                suspended
                    ? 'They can sign in again. Sessions are not restored automatically.'
                    : 'Their sessions end and they cannot sign in. Project access and owned projects stay as they are.'
            }
            pending={ban.isPending || unban.isPending}
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            onConfirm={async () => {
                if (suspended) await unban.mutateAsync({ userId: user.id })
                else await ban.mutateAsync({ userId: user.id })
                await invalidate(user.id)
                onClose()
            }}
        />
    )
}

function RemoveDialog({
    user,
    onClose,
    onRemoved,
}: {
    user: User
    onClose: () => void
    onRemoved: () => void
}) {
    const remove = useAdminRemoveUser()
    const invalidate = useInvalidateAccess()
    return (
        <ConfirmDestructive
            open
            level="typed"
            typedValue={user.name}
            title="Delete this person"
            objectName={user.name}
            confirmLabel="Delete person"
            consequence={
                <>
                    deletes the person&apos;s account, their sessions and their
                    API keys. A project they own is not deleted with it: the
                    server refuses while one exists, naming the projects, so
                    transfer ownership first. Needs a passkey verification from
                    the last five minutes, and may wait on a colleague&apos;s
                    approval.
                </>
            }
            pending={remove.isPending}
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            onConfirm={async () => {
                await remove.mutateAsync({ userId: user.id })
                await invalidate(user.id)
                onClose()
                onRemoved()
            }}
        />
    )
}

function ImpersonateSheet({
    user,
    onClose,
}: {
    user: User
    onClose: () => void
}) {
    const [reason, setReason] = useState('')
    const [failure, setFailure] = useState<string | null>(null)
    const impersonate = useMutation(
        adminEndpoints.impersonate.mutationOptions({
            onSuccess: () => {
                window.location.assign('/dashboard')
            },
            onError: (error) => {
                setFailure(getErrorMessage(error))
            },
        })
    )

    const submit = async () => {
        setFailure(null)
        const why = reason.trim()
        if (why.length < 5) {
            setFailure('Say why — the audit log records it.')
            return
        }
        try {
            await impersonate.mutateAsync({ userId: user.id, reason: why })
        } catch (error) {
            setFailure(getErrorMessage(error))
        }
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Impersonate"
            description={`Act as ${user.name} for one hour, read-only. Starting needs a passkey tap in the last five minutes; the reason goes into the audit log.`}
            pending={impersonate.isPending}
        >
            <Form
                onSubmit={() => void submit()}
                pending={impersonate.isPending}
                className="space-y-4"
            >
                <FormField
                    label="Reason"
                    required
                    hint="At least five characters. The person is not notified."
                    error={failure ?? undefined}
                >
                    <Input
                        value={reason}
                        disabled={impersonate.isPending}
                        autoFocus
                        onChange={(event) => {
                            setReason(event.target.value)
                        }}
                    />
                </FormField>
                <div className="flex justify-end gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={impersonate.isPending}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                    <Button type="submit" loading={impersonate.isPending}>
                        Start impersonating
                    </Button>
                </div>
            </Form>
        </FormSheet>
    )
}

function SetPasswordSheet({
    user,
    onClose,
}: {
    user: User
    onClose: () => void
}) {
    const [password, setPasswordDraft] = useState('')
    const [failure, setFailure] = useState<string | null>(null)
    const invalidate = useInvalidateAccess()
    const setPassword = useMutation(
        adminEndpoints.setPassword.mutationOptions({
            onSuccess: async () => {
                await invalidate(user.id)
                onClose()
            },
            onError: (error) => {
                setFailure(getErrorMessage(error))
            },
        })
    )

    const submit = async () => {
        setFailure(null)
        if (password.length < 8) {
            setFailure('Use at least 8 characters.')
            return
        }
        try {
            await setPassword.mutateAsync({
                userId: user.id,
                password,
            })
        } catch (error) {
            setFailure(getErrorMessage(error))
        }
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Set a temporary password"
            description={`For deployments with no mail transport: hand ${user.name} the password out of band. Setting it signs them out everywhere.`}
            pending={setPassword.isPending}
        >
            <Form
                onSubmit={() => void submit()}
                pending={setPassword.isPending}
                className="space-y-4"
            >
                <FormField
                    label="Temporary password"
                    required
                    hint="At least 8 characters. It is shown once, here, and never again."
                    error={failure ?? undefined}
                >
                    <Input
                        type="password"
                        autoComplete="new-password"
                        value={password}
                        disabled={setPassword.isPending}
                        autoFocus
                        onChange={(event) => {
                            setPasswordDraft(event.target.value)
                        }}
                    />
                </FormField>
                <div className="flex justify-end gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={setPassword.isPending}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                    <Button type="submit" loading={setPassword.isPending}>
                        Set password
                    </Button>
                </div>
            </Form>
        </FormSheet>
    )
}

/**
 * Every platform-access verb for one person, in one place.
 *
 * Mount one instance per surface (`target` is the open decision) so the
 * mutations are not instantiated once per table row.
 */
export function PersonActionDialogs({
    target,
    onClose,
    onRemoved,
}: {
    target: PersonTarget | null
    onClose: () => void
    onRemoved: () => void
}) {
    const canRoleRead = useCan('role:read')
    const rolesQuery = useManagedRoles({ enabled: canRoleRead })
    const { data: session } = useSession()
    const roles = platformRoles(rolesQuery.data?.data)
    const viewerRank = roleBySlug(roles, sessionRoleName(session))?.rank

    if (target === null) return null
    const close = () => {
        onClose()
    }

    switch (target.action) {
        case 'role':
            return (
                <ChangeRoleSheet
                    user={target.user}
                    roles={roles}
                    viewerRank={viewerRank}
                    onClose={close}
                />
            )
        case 'impersonate':
            return <ImpersonateSheet user={target.user} onClose={close} />
        case 'suspend':
            return <SuspendDialog user={target.user} onClose={close} />
        case 'password':
            return <SetPasswordSheet user={target.user} onClose={close} />
        case 'remove':
            return (
                <RemoveDialog
                    user={target.user}
                    onClose={close}
                    onRemoved={onRemoved}
                />
            )
        default:
            return null
    }
}
