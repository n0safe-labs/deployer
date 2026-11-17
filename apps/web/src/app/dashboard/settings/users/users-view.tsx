'use client'

import { Ban, Eye, ShieldCheck, UserX, RefreshCw, Users } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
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
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'
import type { PlatformRole } from '@deployer/auth'

import { PageHeader, PageErrorState } from '@/components/dashboard'
import { ConfirmDestructive } from '@/components/forms'
import { EmptyState } from '@/components/dashboard/EmptyState'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { useAdminActions } from '@/domains/admin/hooks'
import { usePlatformRoles } from '@/domains/role/hooks'
import { useUserList } from '@/domains/user/hooks'
import { useCan } from '@/lib/access/permissions'
import { isPlatformRole } from '@/lib/access/platform-role.rules'
import { useSession } from '@/lib/auth'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { AccessReview } from './_components/access-review'
import { ChangeRoleDialog } from './_components/change-role-dialog'
import { InviteUserDialog } from './_components/invite-user-dialog'
import { PendingInvitationsCard } from './_components/pending-invitations-card'
import { RequestApprovalDialog } from './_components/request-approval-dialog'
import { SessionsDialog } from './_components/sessions-dialog'
import {
    BanUserDialog,
    ImpersonateUserDialog,
    SetPasswordDialog,
} from './_components/user-dialogs'
import { usersQuerySchema } from './_models/users-query'
import {
    USERS_PAGE_SIZE,
    usersListFilter,
} from './_utils/users-filter'

function SettingsUsersPage() {
    const { data: session } = useSession()
    const currentUserId = session?.user.id
    // Every filter lives in the URL, so a search survives reload and the access-review lens is linkable.
    const [query, setQuery] = useSafeQueryParamStatesFromZod(usersQuerySchema)
    const page = query.page - 1
    const view = query.view
    const search = query.q
    // `searchInput` is what the operator types; `query.q` is what the server filters by (on submit), so a keystroke does
    // not turn into a request per character.
    const [searchInput, setSearchInput] = useState(query.q)
    // Back/forward can change `q` without a keystroke; the input follows the URL, not its own history.
    useEffect(() => {
        setSearchInput(search)
    }, [search])
    const roleFilter = query.role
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
    const canSetRole = useCan('user:set-role')
    const canSetPassword = useCan('user:set-password')
    const canImpersonate = useCan('user:impersonate')
    const canListSessions = useCan('session:list')
    const canListUsers = useCan('user:list')
    // One page-level gate, the same capability the settings tab strip uses. The per-action `useCan` checks below narrow it;
    // no second `isAdmin` boolean is introduced.
    const canManageSettings = useCan('settings:manage')
    const [inviteOpen, setInviteOpen] = useState(false)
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

    const listInput = useMemo(() => {
        const filter = usersListFilter(query)
        return {
            query: {
                limit: USERS_PAGE_SIZE,
                offset: page * USERS_PAGE_SIZE,
                ...(Object.keys(filter).length === 0 ? {} : { filter }),
            },
        }
    }, [page, query])

    const {
        data: usersPage,
        isLoading,
        isFetching,
        error: usersError,
        refetch,
    } = useUserList(listInput, { enabled: view === 'people' })

    const {
        banUserAsync,
        unbanUserAsync,
        setRoleAsync,
        removeUserAsync,
        setPassword,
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

    const confirmBan = async (input: {
        reason: string | undefined
        expiresInSeconds: number | undefined
    }) => {
        if (selectedUser === null) return
        try {
            await banUserAsync({
                userId: selectedUser.id,
                banReason: input.reason,
                banExpiresIn: input.expiresInSeconds,
            })
            setSelectedUser(null)
            void refetch()
        } catch {
            // The admin hook toasts the failure; leave the dialog open so the operator can correct and retry.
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
            const message =
                error instanceof Error ? error.message : String(error)
            const actionHash = /([a-f0-9]{64})/.exec(message)?.[1]
            if (actionHash !== undefined) {
                setRemoveTarget(null)
                setApprovalRequest({ user: target, actionHash })
                return
            }
            toast.error(getErrorMessage(error))
        }
    }

    const users = usersPage?.data ?? []
    const total = usersPage?.meta.total ?? 0
    const hasNextPage = page * USERS_PAGE_SIZE + users.length < total

    const surfaceCardClass = 'border-border/60 bg-card/40 backdrop-blur-xl'

    type UserRow = NonNullable<typeof usersPage>['data'][number]

    const columns: DataTableColumn<UserRow>[] = [
        {
            id: 'name',
            header: 'Name',
            className: 'font-medium',
            cell: (user) => (
                <>
                    {user.name}
                    {user.id === currentUserId && (
                        <Badge variant="outline" className="ml-2">
                            You
                        </Badge>
                    )}
                </>
            ),
        },
        {
            id: 'email',
            header: 'Email',
            cell: (user) => user.email,
        },
        {
            id: 'role',
            header: 'Role',
            cell: (user) => (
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
                        {platformRoles.map((role) => (
                            <SelectItem key={role.name} value={role.name}>
                                {role.label}
                            </SelectItem>
                        ))}
                        {/* A stored role the catalogue no longer lists still needs an option, or the select renders
                            blank and the operator cannot tell what the account holds. */}
                        {user.role !== undefined &&
                        !platformRoles.some((role) => role.name === user.role) ? (
                            <SelectItem value={user.role}>
                                {roleLabel(user.role)}
                            </SelectItem>
                        ) : null}
                    </SelectContent>
                </Select>
            ),
        },
        {
            id: 'status',
            header: 'Status',
            cell: (user) =>
                user.banned ? (
                    <Badge variant="destructive" className="gap-1">
                        <Ban className="h-3 w-3" />
                        Banned
                    </Badge>
                ) : (
                    <Badge variant="default" className="gap-1 bg-green-600">
                        <ShieldCheck className="h-3 w-3" />
                        Active
                    </Badge>
                ),
        },
    ]

    if (!canManageSettings) {
        return (
            <PageErrorState
                title="Not for this account"
                message="Managing people and roles needs the settings:manage capability. Ask a platform administrator."
            />
        )
    }

    return (
        <div className="container mx-auto max-w-350 space-y-6 py-8">
            <PageHeader
                eyebrow="Settings"
                title="Users & access"
                description="See who can sign in to this platform, what each person is allowed to do, and suspend or remove access when needed."
                badge={
                    <Badge variant="secondary">
                        {search === ''
                            ? `${String(total)} accounts`
                            : `${String(total)} matching “${search}”`}
                    </Badge>
                }
                actions={
                    <>
                        <Button
                            variant="default"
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

            <PendingInvitationsCard />

            {/* Two lenses over one directory: the people table, and the read-only review that counts what needs a second
                look. `?view=` keeps both linkable. */}
            <div
                role="group"
                aria-label="People view"
                className="flex gap-2"
            >
                <Button
                    size="sm"
                    variant={view === 'people' ? 'default' : 'outline'}
                    aria-pressed={view === 'people'}
                    onClick={() => {
                        setQuery({ view: 'people', page: 1 })
                    }}
                >
                    People
                </Button>
                <Button
                    size="sm"
                    variant={view === 'review' ? 'default' : 'outline'}
                    aria-pressed={view === 'review'}
                    onClick={() => {
                        setQuery({ view: 'review' })
                    }}
                >
                    Access review
                </Button>
            </div>

            {view === 'review' ? (
                <AccessReview
                    enabled={canListUsers}
                    onShow={(patch) => {
                        setQuery({ view: 'people', page: 1, ...patch })
                    }}
                />
            ) : (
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
                                    setQuery({
                                        q: searchInput.trim(),
                                        page: 1,
                                    })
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
                                            setQuery({ q: '', page: 1 })
                                        }
                                    }}
                                />
                                <Select
                                    value={
                                        roleFilter === '' ? 'all' : roleFilter
                                    }
                                    onValueChange={(value) => {
                                        setQuery({
                                            role: value === 'all' ? '' : value,
                                            page: 1,
                                        })
                                    }}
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
                                    value={query.status}
                                    onValueChange={(value) => {
                                        setQuery({
                                            status: value as
                                                | 'all'
                                                | 'active'
                                                | 'banned',
                                            page: 1,
                                        })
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
                                Search, role and status all run on the server, so
                                they cover the whole directory — not the 20 rows
                                on screen.
                            </p>
                        </div>
                    </div>
                </CardHeader>
                <CardContent>
                    <DataTableShell
                        label="Users"
                        rows={users}
                        columns={columns}
                        rowKey={(user) => user.id}
                        isLoading={isLoading}
                        isFetching={isFetching}
                        error={usersError}
                        onRetry={() => {
                            void refetch()
                        }}
                        stickyHeader
                        filtered={{
                            active:
                                search !== '' ||
                                roleFilter !== '' ||
                                query.status !== 'all',
                            onClear: () => {
                                setQuery({
                                    q: '',
                                    role: '',
                                    status: 'all',
                                    page: 1,
                                })
                                setSearchInput('')
                            },
                            label:
                                search === ''
                                    ? 'No accounts match the role or status filter.'
                                    : `No accounts match “${search}”.`,
                        }}
                        empty={
                            <EmptyState
                                icon={Users}
                                title="No users yet"
                                description="Invite the first account and it appears here with its role and access state."
                                action={{
                                    label: 'Invite user',
                                    onClick: () => {
                                        setInviteOpen(true)
                                    },
                                }}
                            />
                        }
                        rowActions={(user) => (
                            <>
                                {user.banned ? (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                            handleUnban(user.id)
                                        }}
                                        disabled={actionLoading.unban}
                                        hidden={!canBan}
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
                                            user.id === currentUserId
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
                                        disabled={actionLoading.setPassword}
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
                                        user.id === currentUserId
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
                                        user.id === currentUserId
                                    }
                                >
                                    <UserX className="mr-1 h-4 w-4" />
                                    Remove
                                </Button>
                            </>
                        )}
                    />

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
                                    setQuery({
                                        page: Math.max(1, query.page - 1),
                                    })
                                }}
                                disabled={query.page === 1 || isLoading}
                            >
                                Previous
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setQuery({ page: query.page + 1 })
                                }}
                                disabled={!hasNextPage || isLoading}
                            >
                                Next
                            </Button>
                        </div>
                    </div>
                </CardContent>
            </Card>
            )}

            {selectedUser ? (
                <BanUserDialog
                    user={selectedUser}
                    pending={actionLoading.ban}
                    onClose={() => {
                        setSelectedUser(null)
                    }}
                    onConfirm={({ reason, expiresInSeconds }) => {
                        void confirmBan({ reason, expiresInSeconds })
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
                <ConfirmDestructive
                    level="consequence"
                    open
                    onOpenChange={(open) => {
                        if (!open) setRemoveTarget(null)
                    }}
                    title={`Remove ${removeTarget.name}?`}
                    objectName={removeTarget.name}
                    consequence="Their account is deleted permanently and they lose access immediately. This cannot be undone. To only suspend access, ban them instead."
                    confirmLabel={`Remove ${removeTarget.name}`}
                    cancelLabel="Keep user"
                    pendingLabel="Removing…"
                    pending={actionLoading.remove}
                    onConfirm={() => void confirmRemove()}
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
                        setPassword({ userId: passwordTarget.id, password })
                        setPasswordTarget(null)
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
