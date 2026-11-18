'use client'

import { useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type { User } from '@deployer/identity-contracts'

import { EmptyState } from '@/components/dashboard'
import { FilterBar } from '@/components/dashboard/filters/FilterBar'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { useManagedRoles } from '@/domains/roles/hooks'
import { useUserList } from '@/domains/user/hooks'
import { useCan, useCapabilities } from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { parseSort } from '@/lib/query'
import { AuthDashboardSettingsAccessUserId } from '@/routes'

import {
    accessUserFilter,
    hasUserFilter,
    type AccessListQuery,
} from '../_utils/access-query'
import { platformRoles, roleLabel } from '../_utils/roles'

import {
    PersonActionDialogs,
    type PersonTarget,
} from './person-action-dialogs'
import { PersonActionMenu } from './person-action-menu'


const PAGE_SIZE = 20

const SORT_KEYS = ['name', 'email', 'createdAt', 'updatedAt'] as const
type UserSortKey = (typeof SORT_KEYS)[number]

function userSortKey(key: string): UserSortKey | undefined {
    return SORT_KEYS.find((candidate) => candidate === key)
}

/**
 * The people ledger: one server page, `meta.total` as the count, one `⋯` per
 * row. Role is text (the catalogue's label), never an in-cell select, and the
 * destructive verb is last in the menu.
 */
export function PeopleSection({
    query,
    canCreate,
    onInvite,
}: {
    query: AccessListQuery
    canCreate: boolean
    onInvite: () => void
}) {
    const { data: session } = useSession()
    const canRoleRead = useCan('role:read')
    const canGetUser = useCan('user:get')
    const capabilities = useCapabilities()
    const rolesQuery = useManagedRoles({ enabled: canRoleRead })
    const [target, setTarget] = useState<PersonTarget | null>(null)

    const page = query.params.page
    const filter = accessUserFilter(query.params)
    const parsed = parseSort(query.params.sort)
    const sortKey = parsed === null ? undefined : userSortKey(parsed.key)

    const users = useUserList({
        query: {
            limit: PAGE_SIZE,
            offset: (page - 1) * PAGE_SIZE,
            ...(sortKey === undefined
                ? {}
                : {
                      sortBy: sortKey,
                      sortDirection: parsed?.direction ?? 'asc',
                  }),
            ...(filter === undefined ? {} : { filter }),
        },
    })

    const rows = users.data?.data ?? []

    const columns: readonly DataTableColumn<User>[] = [
        {
            id: 'person',
            header: 'Person',
            priority: 1,
            sortKey: 'name',
            cell: (user) => {
                const PersonLink = AuthDashboardSettingsAccessUserId.Link
                return (
                    <div className="flex min-w-0 items-center gap-2">
                        {canGetUser ? (
                            <PersonLink
                                userId={user.id}
                                className="text-foreground truncate font-medium underline-offset-4 hover:underline"
                            >
                                {user.name}
                            </PersonLink>
                        ) : (
                            <span className="text-foreground truncate font-medium">
                                {user.name}
                            </span>
                        )}
                        {session?.user.id === user.id ? (
                            <Badge variant="outline" className="text-xs">
                                You
                            </Badge>
                        ) : null}
                    </div>
                )
            },
        },
        {
            id: 'email',
            header: 'Email',
            priority: 2,
            sortKey: 'email',
            cell: (user) => (
                <span className="text-muted-foreground block max-w-64 truncate">
                    {user.email}
                </span>
            ),
        },
        {
            id: 'role',
            header: 'Role',
            priority: 3,
            cell: (user) => (
                <span className="block truncate">
                    {roleLabel(rolesQuery.data?.data, user.role)}
                </span>
            ),
        },
        {
            id: 'state',
            header: 'State',
            priority: 4,
            cell: (user) => (
                <Badge
                    variant={user.banned === true ? 'destructive' : 'secondary'}
                >
                    {user.banned === true ? 'Suspended' : 'Active'}
                </Badge>
            ),
        },
    ]

    const sort =
        parsed === null
            ? undefined
            : { key: parsed.key, dir: parsed.direction }

    const roleOptions = platformRoles(rolesQuery.data?.data)

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <FilterBar
                    query={query}
                    searchPlaceholder="Search name or email"
                    facets={[
                        {
                            key: 'status',
                            label: 'Account state',
                            options: [
                                { value: '', label: 'All states' },
                                { value: 'banned', label: 'Suspended only' },
                            ],
                        },
                    ]}
                />
                {canRoleRead ? (
                    <select
                        aria-label="Role"
                        className="border-border/70 bg-background/70 h-8 rounded-md border px-2 text-[0.8125rem]"
                        value={query.params.role}
                        onChange={(event) => {
                            query.set({ role: event.target.value })
                        }}
                    >
                        <option value="">All roles</option>
                        {roleOptions.map((role) => (
                            <option key={role.id} value={role.name}>
                                {role.label}
                            </option>
                        ))}
                    </select>
                ) : null}
            </div>

            <DataTableShell
                label="People"
                caption="Accounts on this platform, with the role each holds and whether it is suspended."
                rows={rows}
                columns={columns}
                rowKey={(user) => user.id}
                sort={sort}
                onSortChange={(next) => {
                    query.set({
                        sort:
                            next.dir === 'asc'
                                ? next.key
                                : `${next.key}.desc`,
                    })
                }}
                pager={
                    users.data === undefined
                        ? undefined
                        : {
                              page:
                                  users.data.meta.limit > 0
                                      ? Math.floor(
                                            users.data.meta.offset /
                                                users.data.meta.limit
                                        ) + 1
                                      : page,
                              pageSize: users.data.meta.limit || PAGE_SIZE,
                              total: users.data.meta.total,
                              onPageChange: (next) => {
                                  query.set({ page: next })
                              },
                          }
                }
                mobileFamily="A"
                isLoading={users.isPending}
                isFetching={users.isFetching && !users.isPending}
                error={users.error}
                onRetry={() => {
                    void users.refetch()
                }}
                filtered={{
                    active: hasUserFilter(query.params),
                    onClear: () => {
                        query.clearFilters()
                    },
                }}
                empty={
                    <EmptyState
                        title="No accounts yet"
                        reason="This platform has no account besides the one you are using."
                        action={
                            canCreate
                                ? {
                                      label: 'Invite the first person',
                                      onClick: onInvite,
                                  }
                                : undefined
                        }
                    />
                }
                rowActions={(user) => (
                    <PersonActionMenu
                        user={user}
                        self={session?.user.id === user.id}
                        capabilities={capabilities}
                        onAction={(action) => {
                            setTarget({ user, action })
                        }}
                    />
                )}
                rowActionsHeader={null}
            />

            <PersonActionDialogs
                target={target}
                onClose={() => {
                    setTarget(null)
                }}
                onRemoved={() => {
                    setTarget(null)
                }}
            />
        </div>
    )
}
