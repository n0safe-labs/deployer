'use client'

import { Ban, Eye, ShieldCheck, UserX, RefreshCw } from 'lucide-react'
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
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import type { PlatformRole } from '@deployer/auth'

import { PageHeader, PageErrorState } from '@/components/dashboard'
import { useAdminActions } from '@/domains/admin/hooks'
import { usePlatformRoles } from '@/domains/role/hooks'
import { useUserList } from '@/domains/user/hooks'
import { useCan } from '@/lib/access/permissions'
import { isPlatformRole } from '@/lib/access/platform-role.rules'
import { useSession } from '@/lib/auth'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { ChangeRoleDialog } from './_components/change-role-dialog'
import { InviteUserDialog } from './_components/invite-user-dialog'
import { PendingInvitationsCard } from './_components/pending-invitations-card'
import { RequestApprovalDialog } from './_components/request-approval-dialog'
import { SessionsDialog } from './_components/sessions-dialog'
import {
    BanUserDialog,
    ImpersonateUserDialog,
    RemoveUserDialog,
    SetPasswordDialog,
} from './_components/user-dialogs'
import { actionHash } from './_utils/action-hash'

function SettingsUsersPage() {
    const { data: session } = useSession()
    const currentUserId = session?.user.id
    const [page, setPage] = useState(0)
    // `searchInput` is what the operator types; `search` is the value the server actually filters by (on submit), so a
    // keystroke does not turn into a request per character.
    const [searchInput, setSearchInput] = useState('')
    const [search, setSearch] = useState('')
    // Role and status are not fields the list contract filters on, so they stay page-local. The label under the controls
    // says so instead of implying the whole deployment was searched.
    const [roleFilter, setRoleFilter] = useState('all')
    // The role list comes from the server's catalogue (`GET /roles`), seeded from the same declaration the API checks.
    const { roles: platformRoles } = usePlatformRoles()
    // A stored role can outlive its catalogue row (a deleted custom role). Render the catalogue label when it exists and
    // humanise the slug otherwise; never print `superAdmin` as the visible label.
    const roleLabel = (name: string): string =>
        platformRoles.find((role) => role.name === name)?.label ??
        name
            .replace(/[_-]+/g, ' ')
            .replace(/\b\w/g, (character) => character.toUpperCase())
    // The UI hides what the role cannot do; the API still refuses it. `user:delete` is deliberately NOT used here: that
    // action has an approval path, so the button stays and the refusal offers to file the request.
    const canBan = useCan('user:ban')
    const canUnban = useCan('user:unban')
    const canInvite = useCan('user:create')
    const canSetRole = useCan('user:set-role')
    const canSetPassword = useCan('user:set-password')
    const canImpersonate = useCan('user:impersonate')
    const canListSessions = useCan('session:list')
    // One page-level gate, the capability `GET /user` itself needs; the per-action `useCan` checks below narrow it.
    const canReadUsers = useCan('user:list')
    const [inviteOpen, setInviteOpen] = useState(false)
    const [statusFilter, setStatusFilter] = useState<
        'all' | 'active' | 'banned'
    >('all')
    const [selectedUser, setSelectedUser] = useState<{
        id: string
        name: string
    } | null>(null)
    const [removeTarget, setRemoveTarget] = useState<{
        id: string
        name: string
    } | null>(null)
    const [impersonateTarget, setImpersonateTarget] = useState<{
        id: string
        name: string
    } | null>(null)
    const [approvalRequest, setApprovalRequest] = useState<{
        user: { id: string; name: string }
        actionHash: string
    } | null>(null)
    const [passwordTarget, setPasswordTarget] = useState<{
        id: string
        name: string
    } | null>(null)
    const [sessionsTarget, setSessionsTarget] = useState<{
        id: string
        name: string
    } | null>(null)
    // The role picker opens this instead of committing on change: the select keeps showing the stored role until the
    // dialog is confirmed, so a trackpad scroll cannot reassign an account.
    const [roleTarget, setRoleTarget] = useState<{
        user: { id: string; name: string }
        from: string
        to: PlatformRole
    } | null>(null)

    const pageSize = 20

    const listInput = useMemo(() => {
        const filter =
            search === ''
                ? undefined
                : {
                      // The contract filters `name` and `email` but has no single "q" field; `_or` is the contract's
                      // logical composition. Both fields are indexed free-text, so searching either is server-side.
                      _or: [
                          {
                              name: {
                                  operator: 'ilike' as const,
                                  value: `%${search}%`,
                              },
                          },
                          {
                              email: {
                                  operator: 'ilike' as const,
                                  value: `%${search}%`,
                              },
                          },
                      ],
                  }
        return {
            query: {
                limit: pageSize,
                offset: page * pageSize,
                ...(filter === undefined ? {} : { filter }),
            },
        }
    }, [page, search])

    const {
        data: usersPage,
        isLoading,
        error: usersError,
        refetch,
    } = useUserList(listInput, { enabled: canReadUsers })

    const {
        banUserAsync,
        unbanUserAsync,
        setRoleAsync,
        removeUserAsync,
        setPasswordAsync,
        impersonate,
        isLoading: actionLoading,
    } = useAdminActions()

    const handleRoleChange = (
        user: { id: string; name: string; role?: string },
        role: string
    ) => {
        if (user.id === currentUserId) {
            toast.error('You cannot change your own role. Ask another admin.')
            return
        }
        // The picker is table-driven; the contract still types `role` as the catalog union, so guard before narrowing.
        if (!isPlatformRole(role)) {
            toast.error(`"${role}" is not a role this platform can assign.`)
            return
        }
        const from = user.role ?? 'user'
        if (from === role) return
        setRoleTarget({ user, from, to: role })
    }

    /** Throws so the dialog can keep itself open and print the server's refusal. */
    const confirmRoleChange = async () => {
        if (roleTarget === null) return
        await setRoleAsync({ userId: roleTarget.user.id, role: roleTarget.to })
        setRoleTarget(null)
        void refetch()
    }

    const handleBanClick = (user: { id: string; name: string }) => {
        if (user.id === currentUserId) {
            toast.error('You cannot ban yourself.')
            return
        }
        setSelectedUser(user)
    }

    const confirmBan = async () => {
        if (selectedUser === null) return
        try {
            await banUserAsync({ userId: selectedUser.id })
            setSelectedUser(null)
            void refetch()
        } catch {
            // The admin hook toasts the failure; leave the dialog open so the operator can retry.
        }
    }

    const handleUnban = (userId: string) => {
        // The hook toasts failures; only a successful unban needs the list refreshed under the new query key.
        void unbanUserAsync({ userId }).then(
            () => refetch(),
            () => undefined
        )
    }

    const handleRemove = (userId: string) => {
        if (userId === currentUserId) {
            toast.error('You cannot remove your own account here.')
            return
        }
        // Replaced a blocking `confirm()`: this file already uses <Dialog> for the
        // ban flow, so an irreversible delete of the same kind was the only place
        // still relying on the browser's unstyled prompt.
        setRemoveTarget(
            users.find((u) => u.id === userId) ?? {
                id: userId,
                name: userId,
            }
        )
    }

    /**
     * Removing an account is destructive, so the API answers "approval required" for anyone without the danger-bundle
     * capability — and echoes the digest of the exact action. That digest is what the request dialog files, so the
     * approval the approver grants covers this account and nothing else.
     *
     * Every other failure is loud and leaves the dialog open: a destructive write must not look like it worked.
     */
    const confirmRemove = async () => {
        if (!removeTarget) return
        const target = removeTarget
        try {
            await removeUserAsync({ userId: target.id })
            setRemoveTarget(null)
            void refetch()
        } catch (error) {
            const message = getErrorMessage(error)
            // The refusal names the action but carries no digest. The approval is bound to the exact `user.delete` of
            // this id, so file the request with the canonical hash of that action.
            if (/approval required/i.test(message)) {
                setRemoveTarget(null)
                setApprovalRequest({
                    user: target,
                    actionHash: await actionHash('user.delete', target.id),
                })
                return
            }
            toast.error(message)
        }
    }

    const users = usersPage?.data ?? []
    const total = usersPage?.meta.total ?? 0
    const hasNextPage = page * pageSize + users.length < total

    const filteredUsers = users.filter((user) => {
        const matchesRole = roleFilter === 'all' || user.role === roleFilter
        const matchesStatus =
            statusFilter === 'all' ||
            (statusFilter === 'active' ? !user.banned : user.banned)

        return matchesRole && matchesStatus
    })

    const surfaceCardClass = 'border-border/60 bg-card/40 backdrop-blur-xl'

    if (!canReadUsers) {
        return (
            <PageErrorState
                title="Not for this account"
                message="Listing people needs the user:list capability. Ask a platform administrator."
            />
        )
    }

    if (usersError) {
        return (
            <PageErrorState
                title="Could not load users"
                message={usersError.message}
                onRetry={() => {
                    void refetch()
                }}
            />
        )
    }

    if (isLoading && users.length === 0) {
        return (
            <div className="container mx-auto max-w-350 space-y-6 py-8">
                <div>
                    <Skeleton className="mb-2 h-9 w-64" />
                    <Skeleton className="h-5 w-96" />
                </div>
                <Card>
                    <CardHeader>
                        <Skeleton className="h-6 w-32" />
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            {Array.from({ length: 5 }).map((_, i) => (
                                <Skeleton key={i} className="h-12 w-full" />
                            ))}
                        </div>
                    </CardContent>
                </Card>
            </div>
        )
    }

    return (
        <div className="container mx-auto max-w-350 space-y-6 py-8">
            <PageHeader
                eyebrow="Settings"
                title="Users & access"
                description="See who can sign in to this platform, what each person is allowed to do, and suspend or remove access when needed."
                badge={
                    <>
                        <Badge variant="secondary">
                            {search === ''
                                ? `${String(total)} accounts`
                                : `${String(total)} matching “${search}”`}
                        </Badge>
                        <Badge variant="outline">
                            {filteredUsers.length} on this page
                        </Badge>
                    </>
                }
                actions={
                    <>
                        <Button
                            variant="default"
                            hidden={!canInvite}
                            onClick={() => {
                                setInviteOpen(true)
                            }}
                        >
                            Invite user
                        </Button>
                        <Button
                            variant="outline"
                            size="icon"
                            onClick={() => {
                                void refetch()
                            }}
                            disabled={isLoading}
                            aria-label="Refresh users"
                        >
                            <RefreshCw
                                className={`size-4 ${isLoading ? 'animate-spin' : ''}`}
                            />
                        </Button>
                    </>
                }
            />

            {/* The role descriptions come from the SERVER's catalogue, so a re-seeded role updates this explainer too. */}
            <dl className="border-border/60 text-muted-foreground grid gap-x-6 gap-y-1 rounded-lg border px-4 py-3 text-sm sm:grid-cols-2">
                {platformRoles.map((role) => (
                    <div key={role.name}>
                        <dt className="text-foreground inline font-medium">
                            {role.label}:{' '}
                        </dt>
                        <dd className="inline">
                            {role.description ??
                                'No description recorded for this role.'}
                        </dd>
                    </div>
                ))}
            </dl>

            {canInvite ? <PendingInvitationsCard /> : null}

            <Card className={surfaceCardClass}>
                <CardHeader>
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                        <div>
                            <CardTitle>People</CardTitle>
                            <CardDescription>
                                Everyone registered on the platform. Changes to
                                roles and bans apply immediately.
                            </CardDescription>
                        </div>
                        <div className="space-y-1">
                            <form
                                className="grid gap-2 sm:grid-cols-3"
                                onSubmit={(event) => {
                                    event.preventDefault()
                                    setSearch(searchInput.trim())
                                    setPage(0)
                                }}
                            >
                                <Input
                                    type="search"
                                    placeholder="Search name or email, then Enter"
                                    aria-label="Search users by name or email"
                                    value={searchInput}
                                    onChange={(event) => {
                                        const value = event.target.value
                                        setSearchInput(value)
                                        // Clearing with the search input's own × must clear the server result too.
                                        if (value === '' && search !== '') {
                                            setSearch('')
                                            setPage(0)
                                        }
                                    }}
                                />
                                <Select
                                    value={roleFilter}
                                    onValueChange={setRoleFilter}
                                >
                                    <SelectTrigger aria-label="Filter by role">
                                        <SelectValue placeholder="Role" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">
                                            All roles
                                        </SelectItem>
                                        {platformRoles.map((role) => (
                                            <SelectItem
                                                key={role.name}
                                                value={role.name}
                                            >
                                                {role.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <Select
                                    value={statusFilter}
                                    onValueChange={(value) => {
                                        setStatusFilter(
                                            value as
                                                | 'all'
                                                | 'active'
                                                | 'banned'
                                        )
                                    }}
                                >
                                    <SelectTrigger aria-label="Filter by status">
                                        <SelectValue placeholder="Status" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">
                                            All statuses
                                        </SelectItem>
                                        <SelectItem value="active">
                                            Active
                                        </SelectItem>
                                        <SelectItem value="banned">
                                            Banned
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                            </form>
                            <p className="text-muted-foreground text-xs">
                                Search runs on the server. Role and status
                                filter within the loaded page.
                            </p>
                        </div>
                    </div>
                </CardHeader>
                <CardContent>
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Name</TableHead>
                                <TableHead>Email</TableHead>
                                <TableHead>Role</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">
                                    Actions
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {filteredUsers.length === 0 ? (
                                <TableRow>
                                    <TableCell
                                        colSpan={5}
                                        className="text-muted-foreground py-8 text-center"
                                    >
                                        {users.length === 0
                                            ? search === ''
                                                ? 'No users yet.'
                                                : `No users match “${search}”.`
                                            : 'No users on this page match the role or status filter.'}
                                    </TableCell>
                                </TableRow>
                            ) : (
                                filteredUsers.map((user) => (
                                    <TableRow key={user.id}>
                                        <TableCell className="font-medium">
                                            {user.name}
                                            {user.id === currentUserId && (
                                                <Badge
                                                    variant="outline"
                                                    className="ml-2"
                                                >
                                                    You
                                                </Badge>
                                            )}
                                        </TableCell>
                                        <TableCell>{user.email}</TableCell>
                                        <TableCell>
                                            <Select
                                                value={user.role ?? 'user'}
                                                onValueChange={(role) => {
                                                    handleRoleChange(user, role)
                                                }}
                                                disabled={
                                                    actionLoading.setRole ||
                                                    user.id === currentUserId ||
                                                    !canSetRole
                                                }
                                            >
                                                <SelectTrigger
                                                    className="w-36"
                                                    title={
                                                        user.id === currentUserId
                                                            ? 'You cannot change your own role.'
                                                            : undefined
                                                    }
                                                >
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {platformRoles.map(
                                                        (role) => (
                                                            <SelectItem
                                                                key={role.name}
                                                                value={
                                                                    role.name
                                                                }
                                                            >
                                                                {role.label}
                                                            </SelectItem>
                                                        )
                                                    )}
                                                    {/* A stored role the catalogue no longer lists still needs an option, or the select renders
                              blank and the operator cannot tell what the account holds. */}
                                                    {user.role !== undefined &&
                                                    !platformRoles.some(
                                                        (role) =>
                                                            role.name ===
                                                            user.role
                                                    ) ? (
                                                        <SelectItem
                                                            value={user.role}
                                                        >
                                                            {roleLabel(
                                                                user.role
                                                            )}
                                                        </SelectItem>
                                                    ) : null}
                                                </SelectContent>
                                            </Select>
                                        </TableCell>
                                        <TableCell>
                                            {user.banned ? (
                                                <Badge
                                                    variant="destructive"
                                                    className="gap-1"
                                                >
                                                    <Ban className="h-3 w-3" />
                                                    Banned
                                                </Badge>
                                            ) : (
                                                <Badge
                                                    variant="default"
                                                    className="gap-1 bg-green-600"
                                                >
                                                    <ShieldCheck className="h-3 w-3" />
                                                    Active
                                                </Badge>
                                            )}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-2">
                                                {user.banned ? (
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => {
                                                            handleUnban(user.id)
                                                        }}
                                                        disabled={
                                                            actionLoading.unban
                                                        }
                                                        hidden={!canUnban}
                                                    >
                                                        <ShieldCheck className="mr-1 h-4 w-4" />
                                                        Unban
                                                    </Button>
                                                ) : (
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => {
                                                            handleBanClick({
                                                                id: user.id,
                                                                name: user.name,
                                                            })
                                                        }}
                                                        disabled={
                                                            actionLoading.ban ||
                                                            user.id ===
                                                                currentUserId
                                                        }
                                                        hidden={!canBan}
                                                    >
                                                        <Ban className="mr-1 h-4 w-4" />
                                                        Ban
                                                    </Button>
                                                )}
                                                {canListSessions ? (
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        title="Where this account is signed in"
                                                        onClick={() => {
                                                            setSessionsTarget({
                                                                id: user.id,
                                                                name: user.name,
                                                            })
                                                        }}
                                                    >
                                                        Sessions
                                                    </Button>
                                                ) : null}
                                                {canSetPassword ? (
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        title="Set a temporary password (needs a fresh passkey verification)"
                                                        onClick={() => {
                                                            setPasswordTarget({
                                                                id: user.id,
                                                                name: user.name,
                                                            })
                                                        }}
                                                        disabled={
                                                            actionLoading.setPassword
                                                        }
                                                    >
                                                        Password
                                                    </Button>
                                                ) : null}
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    title="Act as this user (read-only, needs a fresh passkey verification)"
                                                    onClick={() => {
                                                        setImpersonateTarget({
                                                            id: user.id,
                                                            name: user.name,
                                                        })
                                                    }}
                                                    disabled={
                                                        actionLoading.impersonate ||
                                                        user.id ===
                                                            currentUserId
                                                    }
                                                    hidden={!canImpersonate}
                                                >
                                                    <Eye className="mr-1 h-4 w-4" />
                                                    Impersonate
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="destructive"
                                                    onClick={() => {
                                                        handleRemove(user.id)
                                                    }}
                                                    disabled={
                                                        actionLoading.remove ||
                                                        user.id ===
                                                            currentUserId
                                                    }
                                                >
                                                    <UserX className="mr-1 h-4 w-4" />
                                                    Remove
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))
                            )}
                        </TableBody>
                    </Table>

                    <div className="mt-4 flex items-center justify-between border-t pt-4">
                        <div className="text-muted-foreground text-sm">
                            Page {page + 1} · {users.length} on this page ·{' '}
                            {search === ''
                                ? `${String(total)} accounts`
                                : `${String(total)} matching`}
                        </div>
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setPage((p) => Math.max(0, p - 1))
                                }}
                                disabled={page === 0 || isLoading}
                            >
                                Previous
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setPage((p) => p + 1)
                                }}
                                disabled={!hasNextPage || isLoading}
                            >
                                Next
                            </Button>
                        </div>
                    </div>
                </CardContent>
            </Card>

            {selectedUser ? (
                <BanUserDialog
                    user={selectedUser}
                    pending={actionLoading.ban}
                    onClose={() => {
                        setSelectedUser(null)
                    }}
                    onConfirm={() => {
                        void confirmBan()
                    }}
                />
            ) : null}
            {roleTarget ? (
                <ChangeRoleDialog
                    user={roleTarget.user}
                    fromLabel={roleLabel(roleTarget.from)}
                    toLabel={roleLabel(roleTarget.to)}
                    toDescription={
                        platformRoles.find(
                            (role) => role.name === roleTarget.to
                        )?.description ?? null
                    }
                    onClose={() => {
                        setRoleTarget(null)
                    }}
                    onConfirm={confirmRoleChange}
                />
            ) : null}
            {inviteOpen ? (
                <InviteUserDialog
                    roles={platformRoles}
                    onClose={() => {
                        setInviteOpen(false)
                    }}
                />
            ) : null}
            {impersonateTarget ? (
                <ImpersonateUserDialog
                    user={impersonateTarget}
                    pending={actionLoading.impersonate}
                    onClose={() => {
                        setImpersonateTarget(null)
                    }}
                    onConfirm={({ reason }) => {
                        impersonate({ userId: impersonateTarget.id, reason })
                        setImpersonateTarget(null)
                    }}
                />
            ) : null}
            {removeTarget ? (
                <RemoveUserDialog
                    user={removeTarget}
                    pending={actionLoading.remove}
                    onClose={() => {
                        setRemoveTarget(null)
                    }}
                    onConfirm={() => {
                        void confirmRemove()
                    }}
                />
            ) : null}
            {sessionsTarget ? (
                <SessionsDialog
                    user={sessionsTarget}
                    onClose={() => {
                        setSessionsTarget(null)
                    }}
                />
            ) : null}
            {passwordTarget ? (
                <SetPasswordDialog
                    user={passwordTarget}
                    pending={actionLoading.setPassword}
                    onClose={() => {
                        setPasswordTarget(null)
                    }}
                    onConfirm={({ password }) => {
                        void setPasswordAsync({
                            userId: passwordTarget.id,
                            password,
                        }).then(
                            () => {
                                setPasswordTarget(null)
                            },
                            () => undefined
                        )
                    }}
                />
            ) : null}
            {approvalRequest ? (
                <RequestApprovalDialog
                    subject={approvalRequest.user.name}
                    permission="user:delete"
                    actionHash={approvalRequest.actionHash}
                    scope={{ userId: approvalRequest.user.id }}
                    onClose={() => {
                        setApprovalRequest(null)
                    }}
                />
            ) : null}
        </div>
    )
}

export { SettingsUsersPage as SettingsUsersView }
