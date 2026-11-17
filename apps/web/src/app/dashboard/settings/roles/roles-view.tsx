'use client'

import { Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { PERMISSIONS, isPermission } from '@deployer/auth/authz'

import { PageErrorState, PageHeader } from '@/components/dashboard'
import { ConfirmDestructive } from '@/components/forms'
import {
    useDeleteRole,
    useManagedRoles,
    type ManagedRole,
} from '@/domains/roles/hooks'
import { useRoleHolderCounts } from '@/domains/role/hooks'
import { useCan } from '@/lib/access/permissions'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { RoleDialog, type PermissionGroup } from './_components/role-dialog'

/** The granted capabilities with the catalog's own description. A key the catalog does not define is dropped, never
 * rendered as if it granted something. */
function grantedCapabilities(
    role: ManagedRole
): { key: string; description: string }[] {
    return role.permissions
        .filter(isPermission)
        .map((key) => ({ key, description: PERMISSIONS[key].description }))
}

/**
 * Settings → Roles (`SEC-054`).
 *
 * The catalogue is data: the API seeds the built-ins and the web renders whatever the deployment reports. Custom roles
 * are editable here, capped by the server (rank below yours, permissions you already hold), so a role editor cannot
 * escalate through this page.
 */
export function SettingsRolesView() {
    // One page-level gate, the same capability the settings tab strip uses; `role:write` narrows the actions below.
    const canManageSettings = useCan('settings:manage')
    const canWrite = useCan('role:write')
    const query = useManagedRoles()
    const remove = useDeleteRole()
    const [creating, setCreating] = useState(false)
    const [editing, setEditing] = useState<ManagedRole | null>(null)
    const [deleting, setDeleting] = useState<ManagedRole | null>(null)
    const [deleteError, setDeleteError] = useState<string | null>(null)

    // This page is the platform catalogue: project roles live on the project team page, and `user.role` (the column
    // every count here reads) only ever holds a platform role.
    const roles = (query.data?.data ?? []).filter(
        (role) => role.scope === 'platform'
    )
    const canListUsers = useCan('user:list')
    // One server count per role: the catalogue row carries no holder count, and a derived number would be a guess.
    const { counts: holderCounts } = useRoleHolderCounts(
        roles.map((role) => role.name),
        { enabled: canListUsers }
    )

    /** The catalog grouped by resource, with the action's own description as the hint. */
    const groups = useMemo<PermissionGroup[]>(() => {
        const byResource = new Map<
            string,
            { key: string; description: string }[]
        >()
        for (const [key, definition] of Object.entries(PERMISSIONS)) {
            const resource = key.slice(0, key.indexOf(':'))
            const list = byResource.get(resource) ?? []
            list.push({ key, description: definition.description })
            byResource.set(resource, list)
        }
        return [...byResource.entries()]
            .map(([resource, permissions]) => ({ resource, permissions }))
            .sort((a, b) => a.resource.localeCompare(b.resource))
    }, [])

    /** Throws so the confirm dialog keeps itself open and shows the server's refusal (a held role is refused there). */
    const confirmDelete = async () => {
        if (deleting === null) return
        setDeleteError(null)
        try {
            await remove.mutateAsync({ params: { id: deleting.id } })
            toast.success(`Deleted ${deleting.label}`)
            setDeleting(null)
            void query.refetch()
        } catch (cause) {
            setDeleteError(getErrorMessage(cause))
        }
    }

    if (!canManageSettings) {
        return (
            <PageErrorState
                title="Not for this account"
                message="Managing roles needs the settings:manage capability. Ask a platform administrator."
            />
        )
    }

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings"
                title="Roles"
                description="What each platform role can do. Built-in roles come from the code and change by re-seeding; custom roles are editable here and can only be narrower than the editor."
                badge={<Badge variant="secondary">{roles.length} roles</Badge>}
                actions={
                    canWrite ? (
                        <Button
                            onClick={() => {
                                setCreating(true)
                            }}
                        >
                            New role
                        </Button>
                    ) : undefined
                }
            />

            {query.isError ? (
                <PageErrorState
                    title="Could not read the role catalogue"
                    message={getErrorMessage(query.error)}
                    onRetry={() => void query.refetch()}
                />
            ) : (
                <Card>
                    <CardHeader>
                        <CardTitle>Catalogue</CardTitle>
                        <CardDescription>
                            Ordered strongest first. Expand a role to read what
                            it grants, with the catalog&apos;s own description.
                            Accounts is the blast radius: how many people would
                            gain or lose access if this role changed.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="p-0">
                        {query.isLoading ? (
                            <div className="space-y-2 p-6">
                                {Array.from({ length: 4 }, (_, index) => (
                                    <Skeleton
                                        key={index}
                                        className="h-10 w-full"
                                    />
                                ))}
                            </div>
                        ) : (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Role</TableHead>
                                        <TableHead>Slug</TableHead>
                                        <TableHead>Accounts</TableHead>
                                        <TableHead>Capabilities</TableHead>
                                        <TableHead className="text-right">
                                            Actions
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {roles.map((role) => {
                                        const capabilities =
                                            grantedCapabilities(role)
                                        const holders = holderCounts[role.name]
                                        return (
                                        <TableRow key={role.id}>
                                            <TableCell>
                                                <span className="font-medium">
                                                    {role.label}
                                                </span>
                                                {role.isSystem ? (
                                                    <Badge
                                                        variant="outline"
                                                        className="ml-2"
                                                    >
                                                        built-in
                                                    </Badge>
                                                ) : null}
                                                {role.description ===
                                                null ? null : (
                                                    <span className="text-muted-foreground block text-xs">
                                                        {role.description}
                                                    </span>
                                                )}
                                            </TableCell>
                                            <TableCell className="font-mono text-xs">
                                                {role.name}
                                            </TableCell>
                                            <TableCell
                                                title={
                                                    canListUsers
                                                        ? undefined
                                                        : 'Needs user:list to count the accounts holding a role.'
                                                }
                                            >
                                                {holderCounts[role.name] ??
                                                    '—'}
                                            </TableCell>
                                            <TableCell className="text-muted-foreground max-w-72 text-xs">
                                                {capabilities.length === 0 ? (
                                                    <span>none</span>
                                                ) : (
                                                    <details>
                                                        <summary className="cursor-pointer">
                                                            {capabilities.length}{' '}
                                                            granted
                                                        </summary>
                                                        <ul className="mt-1 space-y-0.5">
                                                            {capabilities.map(
                                                                ({
                                                                    key,
                                                                    description,
                                                                }) => (
                                                                    <li key={key}>
                                                                        <span className="font-mono">
                                                                            {key}
                                                                        </span>{' '}
                                                                        —{' '}
                                                                        {
                                                                            description
                                                                        }
                                                                    </li>
                                                                )
                                                            )}
                                                        </ul>
                                                    </details>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-right">
                                                {canWrite && !role.isSystem ? (
                                                    <div className="flex justify-end gap-2">
                                                        <Button
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() => {
                                                                setEditing(role)
                                                            }}
                                                        >
                                                            Edit
                                                        </Button>
                                                        <Button
                                                            size="sm"
                                                            variant="destructive"
                                                            disabled={
                                                                remove.isPending ||
                                                                (holders !==
                                                                    undefined &&
                                                                    holders > 0)
                                                            }
                                                            title={
                                                                holders ===
                                                                    undefined
                                                                    ? undefined
                                                                    : `${String(holders)} ${holders === 1 ? 'account holds' : 'accounts hold'} this role — reassign ${holders === 1 ? 'it' : 'them'} first.`
                                                            }
                                                            aria-label={`Delete ${role.label}`}
                                                            onClick={() => {
                                                                setDeleting(role)
                                                            }}
                                                        >
                                                            <Trash2 className="size-4" />
                                                        </Button>
                                                    </div>
                                                ) : (
                                                    <span className="text-muted-foreground text-xs">
                                                        re-seeded from code
                                                    </span>
                                                )}
                                            </TableCell>
                                        </TableRow>
                                        )
                                    })}
                                </TableBody>
                            </Table>
                        )}
                    </CardContent>
                </Card>
            )}

            {creating ? (
                <RoleDialog
                    groups={groups}
                    templates={roles}
                    onClose={() => {
                        setCreating(false)
                    }}
                />
            ) : null}
            {editing === null ? null : (
                <RoleDialog
                    role={editing}
                    groups={groups}
                    holderCount={holderCounts[editing.name]}
                    onClose={() => {
                        setEditing(null)
                    }}
                />
            )}
            {/* The consequence is the server count for this role, read through the same `user.count` the API refuses on:
                a held role cannot be deleted, and the dialog says so before the click. */}
            {deleting === null ? null : (
                <ConfirmDestructive
                    level="consequence"
                    open
                    onOpenChange={(open) => {
                        if (open) return
                        setDeleting(null)
                        setDeleteError(null)
                    }}
                    title={`Delete ${deleting.label}?`}
                    objectName={deleting.label}
                    consequence={
                        holderCounts[deleting.name] === undefined ? (
                            'The role is removed permanently. Accounts that still hold it would lose every capability it grants, so the server refuses to delete a role that is still in use — reassign those accounts first.'
                        ) : holderCounts[deleting.name] === 0 ? (
                            'Nobody holds this role. It is removed permanently and cannot be restored; the code seed only recreates built-in roles.'
                        ) : (
                            <>
                                Held by{' '}
                                <strong className="text-foreground">
                                    {holderCounts[deleting.name]}{' '}
                                    {holderCounts[deleting.name] === 1
                                        ? 'account'
                                        : 'accounts'}
                                </strong>{' '}
                                — reassign them first. Deletion is refused while
                                a role is in use, because those accounts would
                                lose every capability it grants.
                            </>
                        )
                    }
                    blockedReason={
                        (holderCounts[deleting.name] ?? 0) > 0
                            ? `${String(holderCounts[deleting.name] ?? 0)} still hold this role`
                            : null
                    }
                    confirmLabel={`Delete ${deleting.label}`}
                    cancelLabel="Keep role"
                    pendingLabel="Deleting…"
                    pending={remove.isPending}
                    error={deleteError}
                    onConfirm={() => void confirmDelete()}
                />
            )}
        </div>
    )
}
