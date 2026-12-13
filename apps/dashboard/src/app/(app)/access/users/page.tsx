'use client'

import { useState } from 'react'

import {
    Button,
    DataTable,
    EmptyState,
    NotChecked,
    Pagination,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    StaleMarker,
    StatusMark,
    Time,
    Badge,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import { useAccessCapabilities, usePeople } from '@/domains/access/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { AccessUsersUserId } from '@/routes'

import { InviteSheet } from '../_components/invite-sheet'
import {
    PersonActionDialogs,
    personActionItems,
    type PersonTarget,
} from '../_components/person-actions'
import { StepUpNotice, useStepUpBlocked } from '../_components/step-up'

const STATUSES = ['all', 'suspended'] as const
const SORTS = ['name', 'email', 'createdAt'] as const

const LIST = {
    q: param.string(),
    role: param.string(),
    status: param.oneOf(STATUSES, 'all'),
    sort: param.sort({ id: 'createdAt', direction: 'desc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

function sortKey(id: string): (typeof SORTS)[number] {
    return SORTS.find((candidate) => candidate === id) ?? 'createdAt'
}

export default function PeoplePage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const caps = useAccessCapabilities()
    const blocked = useStepUpBlocked()
    const [target, setTarget] = useState<PersonTarget | null>(null)
    const [inviting, setInviting] = useState(false)

    const sort = state.sort ?? { id: 'createdAt', direction: 'desc' as const }
    const query = usePeople({
        q: state.q,
        role: state.role,
        status: state.status,
        sort: sortKey(sort.id),
        direction: sort.direction,
        limit: state.limit,
        offset: state.offset,
    })
    const data = query.data

    if (caps.known && !caps.can('user:list')) {
        return (
            <EmptyState
                title="You can’t see the people list"
                hint="Listing people needs the user:list capability. Ask an administrator for a role that has it."
            />
        )
    }

    if (caps.known && caps.viewer?.administrator === false) {
        return (
            <EmptyState
                title="You may not administer accounts"
                hint="Reading the account directory and changing people requires a platform administrator role, even when your role holds user:list. Ask an administrator for access."
            />
        )
    }

    if (query.isError && isForbiddenError(query.error)) {
        return (
            <EmptyState
                title="You may not administer accounts"
                hint="The server refused this read. Reading the account directory requires a platform administrator role, even when your role holds user:list."
            />
        )
    }

    const filtered =
        state.q !== '' || state.role !== '' || state.status !== 'all'
    const roleOptions = [
        { value: 'all-roles', label: 'All roles' },
        ...(data?.roles ?? []).map((role) => ({
            value: role.name,
            label: role.label,
        })),
    ]

    return (
        <>
            <StepUpNotice quiet />
            {data && data.notChecked.length > 0 ? (
                <NotChecked
                    sources={data.notChecked}
                    onRetry={() => void query.refetch()}
                >
                    Role names show as their stored slug until the role list can
                    be read.
                </NotChecked>
            ) : null}

            {query.isError && data !== undefined ? (
                <StaleMarker
                    since={query.errorUpdatedAt}
                    onRetry={() => void query.refetch()}
                />
            ) : null}

            <DataTable
                caption="People"
                rows={data?.items ?? []}
                getRowId={(row) => row.id}
                minWidth={900}
                columns={[
                    {
                        id: 'name',
                        header: 'Person',
                        primary: true,
                        sortable: true,
                        cell: (row) => (
                            <span className="flex items-center gap-2">
                                <AppLink
                                    href={AccessUsersUserId({ userId: row.id })}
                                    className="hover:underline"
                                >
                                    {row.name}
                                </AppLink>
                                {row.isYou ? <Badge>You</Badge> : null}
                            </span>
                        ),
                    },
                    {
                        id: 'email',
                        header: 'Email',
                        sortable: true,
                        hideBelow: 'sm',
                        cell: (row) => (
                            <span className="text-muted-foreground">
                                {row.email}
                            </span>
                        ),
                    },
                    {
                        id: 'role',
                        header: 'Role',
                        cell: (row) => row.roleLabel ?? '—',
                    },
                    {
                        id: 'state',
                        header: 'State',
                        cell: (row) =>
                            row.suspended ? (
                                <StatusMark tone="fault" word="Suspended" />
                            ) : (
                                <StatusMark tone="live" word="Active" />
                            ),
                    },
                    {
                        id: 'mfa',
                        header: 'MFA',
                        hideBelow: 'md',
                        cell: (row) =>
                            row.twoFactorEnabled === null
                                ? 'Not checked'
                                : row.twoFactorEnabled
                                  ? 'On'
                                  : 'Off',
                    },
                    {
                        id: 'lastActive',
                        header: 'Last active',
                        align: 'end',
                        hideBelow: 'lg',
                        cell: (row) =>
                            row.lastActiveAt === null ? (
                                data?.notChecked.includes('security') ? (
                                    'Not checked'
                                ) : (
                                    'Never'
                                )
                            ) : (
                                <Time value={row.lastActiveAt} />
                            ),
                    },
                    {
                        id: 'createdAt',
                        header: 'Joined',
                        align: 'end',
                        sortable: true,
                        hideBelow: 'md',
                        cell: (row) => <Time value={row.createdAt} />,
                    },
                ]}
                sort={sort}
                onSortChange={(next) => {
                    set({ sort: next })
                }}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search people"
                            placeholder="Search name or email"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <div className="w-48">
                            <Select
                                aria-label="Role"
                                value={
                                    state.role === '' ? 'all-roles' : state.role
                                }
                                onValueChange={(role) => {
                                    set({
                                        role: role === 'all-roles' ? '' : role,
                                    })
                                }}
                                options={roleOptions}
                            />
                        </div>
                        <SegmentedControl
                            aria-label="Account state"
                            value={state.status}
                            onValueChange={(status) => {
                                set({
                                    status:
                                        status === 'suspended'
                                            ? 'suspended'
                                            : 'all',
                                })
                            }}
                            options={[
                                { value: 'all', label: 'Everyone' },
                                { value: 'suspended', label: 'Suspended' },
                            ]}
                        />
                        {caps.can('user:create') ? (
                            <Button
                                variant="primary"
                                className="ml-auto"
                                onClick={() => {
                                    setInviting(true)
                                }}
                            >
                                Invite a person
                            </Button>
                        ) : null}
                    </div>
                }
                pending={query.isPending || query.isFetching}
                error={
                    query.isError && !data ? (
                        <ReadError
                            what="the people list"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    filtered ? (
                        <EmptyState
                            title="No one matches"
                            hint="Change the search or the filters to see more people."
                            action={
                                <Button onClick={reset}>Clear filters</Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No accounts yet"
                            hint="Invite the first person; their account exists once they open the link."
                            action={
                                caps.can('user:create') ? (
                                    <Button
                                        variant="primary"
                                        onClick={() => {
                                            setInviting(true)
                                        }}
                                    >
                                        Invite a person
                                    </Button>
                                ) : undefined
                            }
                        />
                    )
                }
                rowActions={(row) => [
                    {
                        label: 'View person',
                        href: AccessUsersUserId({ userId: row.id }),
                    },
                    ...personActionItems({
                        person: row,
                        caps,
                        blocked,
                        onAction: (action) => {
                            setTarget({ person: row, action })
                        },
                    }).map((item, index) =>
                        index === 0 ? { ...item, separatorBefore: true } : item
                    ),
                ]}
                rowActionsLabel={(row) => `Actions for ${row.name}`}
                link={AppLink}
                footer={
                    <Pagination
                        offset={state.offset}
                        limit={state.limit}
                        total={data?.total}
                        disabled={query.isFetching}
                        onOffsetChange={(offset) => {
                            set({ offset })
                        }}
                        onLimitChange={(limit) => {
                            set({ limit, offset: 0 })
                        }}
                    />
                }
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
            <InviteSheet
                open={inviting}
                onClose={() => {
                    setInviting(false)
                }}
            />
        </>
    )
}
