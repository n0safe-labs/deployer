'use client'

import { useMemo, useState } from 'react'

import type { AccessRole } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    NotChecked,
    ReadError,
    SearchInput,
    StatusMark,
} from '@deployer/ui/dashboard'

import {
    useAccessCapabilities,
    useDeleteRole,
    useRoleCatalogue,
} from '@/domains/access/hooks'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import { StepUpNotice, useStepUpBlocked } from '../_components/step-up'

import { RoleEditor } from './role-editor'

const MATRIX = { q: param.string() }

interface MatrixRow {
    key: string
    label: string
    group: string
    description: string
}

export default function RolesPage() {
    const query = useRoleCatalogue()
    const data = query.data
    const caps = useAccessCapabilities()
    const blocked = useStepUpBlocked()
    const { state, set } = useUrlState(MATRIX)
    const [editing, setEditing] = useState<AccessRole | 'new' | null>(null)
    const [deleting, setDeleting] = useState<AccessRole | null>(null)
    const remove = useDeleteRole(() => {
        setDeleting(null)
    })
    const canWrite = caps.can('role:write')

    const rows = useMemo<MatrixRow[]>(() => {
        const needle = state.q.trim().toLowerCase()
        return (data?.catalog ?? [])
            .flatMap((group) =>
                group.permissions.map((entry) => ({
                    key: entry.key,
                    label: entry.label,
                    group: group.label,
                    description: entry.description,
                }))
            )
            .filter(
                (row) =>
                    needle === '' ||
                    row.key.toLowerCase().includes(needle) ||
                    row.label.toLowerCase().includes(needle) ||
                    row.description.toLowerCase().includes(needle)
            )
    }, [data, state.q])

    if (caps.known && !caps.can('role:read')) {
        return (
            <EmptyState
                title="You can’t see the roles"
                hint="Reading the role catalogue needs the role:read capability."
            />
        )
    }

    const roles = data?.roles ?? []
    const unread = query.isError && !data

    return (
        <>
            <StepUpNotice quiet />
            {data && data.notChecked.length > 0 ? (
                <NotChecked
                    sources={data.notChecked}
                    onRetry={() => void query.refetch()}
                >
                    A holder count that could not be read shows as not counted.
                </NotChecked>
            ) : null}
            <DataTable
                caption="Platform roles"
                rows={roles}
                getRowId={(row) => row.id}
                minWidth={680}
                columns={[
                    {
                        id: 'label',
                        header: 'Role',
                        primary: true,
                        cell: (row) => row.label,
                    },
                    {
                        id: 'kind',
                        header: 'Kind',
                        cell: (row) =>
                            row.isSystem ? (
                                <Badge>Built in</Badge>
                            ) : (
                                <Badge>Custom</Badge>
                            ),
                    },
                    {
                        id: 'rank',
                        header: 'Rank',
                        align: 'end',
                        cell: (row) => String(row.rank),
                    },
                    {
                        id: 'holders',
                        header: 'People',
                        align: 'end',
                        cell: (row) =>
                            row.holders === null ? (
                                <span className="text-muted-foreground">
                                    Not counted
                                </span>
                            ) : (
                                <AppLink
                                    href={`/access/users?role=${encodeURIComponent(row.name)}`}
                                    className="hover:underline"
                                >
                                    {String(row.holders)}
                                </AppLink>
                            ),
                    },
                    {
                        id: 'caps',
                        header: 'Capabilities',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (row) => String(row.permissions.length),
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-muted-foreground">
                            Built-in roles are re-seeded from code, so they
                            can’t be edited here.
                        </p>
                        {canWrite ? (
                            <Button
                                variant="primary"
                                disabled={blocked}
                                onClick={() => {
                                    setEditing('new')
                                }}
                            >
                                New role
                            </Button>
                        ) : null}
                    </div>
                }
                loading={query.isPending}
                error={
                    unread ? (
                        <ReadError
                            what="the roles"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No platform roles"
                        hint="The catalogue answered no platform role. Built-in roles are seeded with the install; you can add a custom one."
                        action={
                            canWrite ? (
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        setEditing('new')
                                    }}
                                >
                                    New role
                                </Button>
                            ) : undefined
                        }
                    />
                }
                rowActions={(row) =>
                    row.isSystem || !canWrite
                        ? []
                        : [
                              {
                                  label: 'Edit role',
                                  disabled: blocked,
                                  onSelect: () => {
                                      setEditing(row)
                                  },
                              },
                              {
                                  label: 'Delete role',
                                  tone: 'danger',
                                  separatorBefore: true,
                                  disabled: blocked || (row.holders ?? 0) > 0,
                                  onSelect: () => {
                                      setDeleting(row)
                                  },
                              },
                          ]
                }
                rowActionsLabel={(row) => `Actions for the role ${row.label}`}
            />

            {roles.length > 0 ? (
                <DataTable
                    caption="Capabilities by role"
                    rows={rows}
                    getRowId={(row) => row.key}
                    minWidth={Math.max(640, 320 + roles.length * 120)}
                    columns={[
                        {
                            id: 'capability',
                            header: 'Capability',
                            primary: true,
                            cell: (row) => (
                                <span className="block">
                                    <span className="block">{row.label}</span>
                                    <span className="text-muted-foreground block font-mono text-xs">
                                        {row.key}
                                    </span>
                                </span>
                            ),
                        },
                        ...roles.map((role) => ({
                            id: `role-${role.id}`,
                            header: role.label,
                            cell: (row: MatrixRow) =>
                                role.permissions.includes(row.key) ? (
                                    <StatusMark tone="live" word="Granted" />
                                ) : (
                                    <span className="text-muted-foreground">
                                        Not granted
                                    </span>
                                ),
                        })),
                    ]}
                    toolbar={
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Filter capabilities"
                            placeholder="Filter capabilities"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={200}
                        />
                    }
                    empty={
                        <EmptyState
                            title="No capability matches"
                            hint="Change the filter to see more capabilities."
                            action={
                                <Button
                                    onClick={() => {
                                        set({ q: '' })
                                    }}
                                >
                                    Clear filter
                                </Button>
                            }
                        />
                    }
                />
            ) : null}

            {editing !== null && data ? (
                <RoleEditor
                    role={editing === 'new' ? null : editing}
                    catalog={data.catalog}
                    onClose={() => {
                        setEditing(null)
                    }}
                />
            ) : null}
            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title={`Delete the role ${deleting?.label ?? ''}?`}
                consequence="The role is removed from the catalogue. The server refuses while anyone still holds it. This cannot be undone."
                confirmLabel="Delete role"
                confirmPhrase={deleting?.name}
                pending={remove.pending}
                onConfirm={() =>
                    deleting === null
                        ? undefined
                        : remove.mutateAsync({ params: { id: deleting.id } })
                }
            />
        </>
    )
}
