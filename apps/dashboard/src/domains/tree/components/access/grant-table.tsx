'use client'

import {
    Button,
    DataTable,
    Select,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import { groupRoleSchema, type GroupRole } from '../../hooks/access-store'
import type { TreeState } from '../../core/types'

import {
    GROUP_ROLE_OPTIONS,
    grantSource,
    groupRoleLabel,
    subjectLabel,
    type GrantRow,
} from './types'

import type { PersonOption, RoleOption } from './use-access-data'
import type { ReactNode } from 'react'

/**
 * One row per server grant. A row set here can have its role changed or be removed; a row
 * inherited from a group above is read-only and names where it is held. Below `md` the rows are
 * cards, so nothing scrolls sideways on a phone.
 */

export interface GrantTableApi {
    state: TreeState
    people: ReadonlyMap<string, PersonOption>
    roles: ReadonlyMap<string, RoleOption>
    readOnly: boolean
    onChange: (grantId: string, role: GroupRole) => void
    onRemove: (row: GrantRow) => void
}

function editable(row: GrantRow, api: GrantTableApi): boolean {
    return !api.readOnly && !row.inherited
}

function SubjectCell({ row, api }: { row: GrantRow; api: GrantTableApi }) {
    if (row.subjectType === 'user') {
        const person = api.people.get(row.subjectId)
        return (
            <span className="block min-w-0">
                <span className="block truncate font-medium">
                    {person?.label ?? row.subjectId}
                </span>
                <span className="text-muted-foreground block truncate text-xs">
                    {person?.detail ?? 'Person'}
                </span>
            </span>
        )
    }
    const role = api.roles.get(row.subjectId)
    return (
        <span className="block min-w-0">
            <span className="block truncate font-medium">
                {role?.label ?? row.subjectId}
            </span>
            <span className="text-muted-foreground block truncate text-xs">
                {role === undefined
                    ? 'Platform role'
                    : `Everyone with the ${role.name} role`}
            </span>
        </span>
    )
}

function RoleCell({ row, api }: { row: GrantRow; api: GrantTableApi }) {
    if (!editable(row, api)) return <span>{groupRoleLabel(row.role)}</span>
    return (
        <Select
            aria-label={`Role of ${subjectLabel(row, api.people, api.roles)}`}
            value={row.role}
            onValueChange={(value) => {
                const parsed = groupRoleSchema.safeParse(value)
                if (parsed.success && parsed.data !== row.role)
                    api.onChange(row.id, parsed.data)
            }}
            options={GROUP_ROLE_OPTIONS}
        />
    )
}

function SourceCell({ row, api }: { row: GrantRow; api: GrantTableApi }) {
    if (!row.inherited) return <span>Direct</span>
    const source = grantSource(api.state, row)
    return (
        <span className="block min-w-0">
            <span className="block truncate">
                Inherited from{' '}
                {source.href === null ? (
                    source.name
                ) : (
                    <AppLink
                        href={source.href}
                        className="text-live underline underline-offset-2"
                    >
                        {source.name}
                    </AppLink>
                )}
            </span>
            {source.path === '' || source.path === source.name ? null : (
                <span className="text-muted-foreground block truncate text-xs">
                    {source.path}
                </span>
            )}
        </span>
    )
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="space-y-1">
            <p className="text-muted-foreground text-xs">{label}</p>
            <div className="text-sm">{children}</div>
        </div>
    )
}

export function GrantTable({
    rows,
    api,
    caption,
}: {
    rows: readonly GrantRow[]
    api: GrantTableApi
    caption: string
}) {
    const actions = (row: GrantRow): ActionMenuItem[] =>
        editable(row, api)
            ? [
                  {
                      label: 'Remove access',
                      tone: 'danger',
                      onSelect: () => {
                          api.onRemove(row)
                      },
                  },
              ]
            : []

    return (
        <>
            <div className="hidden md:block">
                <DataTable
                    caption={caption}
                    rows={rows}
                    getRowId={(row) => row.id}
                    minWidth={720}
                    maxHeight="none"
                    columns={[
                        {
                            id: 'subject',
                            header: 'Person or role',
                            primary: true,
                            cell: (row) => <SubjectCell row={row} api={api} />,
                        },
                        {
                            id: 'role',
                            header: 'Role',
                            className: 'min-w-40',
                            cell: (row) => <RoleCell row={row} api={api} />,
                        },
                        {
                            id: 'source',
                            header: 'Source',
                            className: 'min-w-52',
                            cell: (row) => <SourceCell row={row} api={api} />,
                        },
                    ]}
                    rowActions={actions}
                    rowActionsLabel={(row) =>
                        `Actions for ${subjectLabel(row, api.people, api.roles)}`
                    }
                    link={AppLink}
                />
            </div>
            <ul className="space-y-3 md:hidden" aria-label={caption}>
                {rows.map((row) => (
                    <li
                        key={row.id}
                        className="border-border bg-card space-y-3 rounded-lg border p-4"
                    >
                        <SubjectCell row={row} api={api} />
                        <Labelled label="Role">
                            <RoleCell row={row} api={api} />
                        </Labelled>
                        <Labelled label="Source">
                            <SourceCell row={row} api={api} />
                        </Labelled>
                        {editable(row, api) ? (
                            <Button
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                    api.onRemove(row)
                                }}
                            >
                                Remove access
                            </Button>
                        ) : null}
                    </li>
                ))}
            </ul>
        </>
    )
}
