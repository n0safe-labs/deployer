'use client'

import {
    Button,
    Checkbox,
    DataTable,
    Popover,
    PopoverContent,
    PopoverTrigger,
    Select,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/app-link'

import {
    describeEnvKinds,
    ENV_KIND_LABEL,
    normalizeEnvKinds,
    offeredRoles,
    roleById,
    type AccessRole,
    type GrantPatch,
    type ProvenGrant,
} from '../../access'
import { groupById, pathOfGroup } from '../../path'
import { ENV_KINDS, type EnvKind, type TreeState } from '../../types'
import { groupHref } from '../path-crumbs'

import type { ReactNode } from 'react'

/**
 * Everyone with access to the group, one row per grant. A row set here can be changed or removed;
 * a row inherited from a group above is read-only and points to the group where it can be changed.
 * Below `md` the rows are cards, so nothing scrolls sideways on a phone.
 */

export interface GrantTableApi {
    state: TreeState
    roles: readonly AccessRole[]
    readOnly: boolean
    onChange: (grant: ProvenGrant['grant'], patch: GrantPatch) => void
    onRemove: (grant: ProvenGrant['grant']) => void
}

const APPLIES = [
    { value: 'subtree', label: 'This group and everything below' },
    { value: 'here', label: 'This group only' },
] as const

function fromName(state: TreeState, groupId: string): string {
    return groupById(state, groupId)?.name ?? 'a group above'
}

function accessHref(state: TreeState, groupId: string): string {
    return `${groupHref(pathOfGroup(state, groupId))}?tab=access`
}

function editable(row: ProvenGrant, api: GrantTableApi): boolean {
    return !api.readOnly && !row.inherited
}

function WhoCell({ row }: { row: ProvenGrant }) {
    const { subject } = row.grant
    return (
        <span className="block min-w-0">
            <span className="block truncate font-medium">{subject.label}</span>
            <span className="text-muted-foreground block truncate text-xs">
                {subject.kind === 'team'
                    ? 'Team'
                    : (subject.detail ?? 'Person')}
            </span>
        </span>
    )
}

function RoleCell({ row, api }: { row: ProvenGrant; api: GrantTableApi }) {
    const role = roleById(api.roles, row.grant.roleId)
    if (!editable(row, api)) return <span>{role?.label ?? 'Unknown role'}</span>
    const options = offeredRoles(api.roles).map((entry) => ({
        value: entry.id,
        label: entry.label,
    }))
    if (
        role === undefined ||
        !options.some((entry) => entry.value === role.id)
    ) {
        options.push({
            value: row.grant.roleId,
            label: role === undefined ? 'Unknown role' : role.label,
        })
    }
    return (
        <Select
            aria-label={`Role of ${row.grant.subject.label}`}
            value={row.grant.roleId}
            onValueChange={(roleId) => {
                if (roleId !== row.grant.roleId)
                    api.onChange(row.grant, { roleId })
            }}
            options={options}
        />
    )
}

function AppliesCell({ row, api }: { row: ProvenGrant; api: GrantTableApi }) {
    const value = row.grant.applyToSubtree ? 'subtree' : 'here'
    if (!editable(row, api))
        return (
            <span>{APPLIES.find((entry) => entry.value === value)?.label}</span>
        )
    return (
        <Select
            aria-label={`Where ${row.grant.subject.label} has this role`}
            value={value}
            onValueChange={(next) => {
                if (next !== value)
                    api.onChange(row.grant, {
                        applyToSubtree: next === 'subtree',
                    })
            }}
            options={APPLIES.map((entry) => ({
                value: entry.value,
                label: entry.label,
            }))}
        />
    )
}

function EnvCell({ row, api }: { row: ProvenGrant; api: GrantTableApi }) {
    const kinds = row.grant.envKinds
    const toggle = (kind: EnvKind, on: boolean) => {
        const current: readonly EnvKind[] = kinds ?? ENV_KINDS
        const next = on
            ? [...current, kind]
            : current.filter((entry) => entry !== kind)
        if (next.length === 0) return
        api.onChange(row.grant, { envKinds: normalizeEnvKinds(next) })
    }
    return (
        <span className="flex flex-wrap items-center gap-1.5">
            {kinds === null ? (
                <span>All environments</span>
            ) : (
                <ul
                    className="flex flex-wrap gap-1"
                    aria-label={`Only in ${describeEnvKinds(kinds)}`}
                >
                    {kinds.map((kind) => (
                        <li
                            key={kind}
                            className="border-border bg-card inline-flex h-6 items-center rounded-md border px-2 text-xs"
                        >
                            {ENV_KIND_LABEL[kind]}
                        </li>
                    ))}
                </ul>
            )}
            {editable(row, api) ? (
                <Popover>
                    <PopoverTrigger asChild>
                        <Button
                            size="sm"
                            variant="quiet"
                            aria-label={`Change the environments for ${row.grant.subject.label}`}
                        >
                            Change
                        </Button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-64 space-y-2">
                        <p className="text-sm font-medium">
                            Works in these environments
                        </p>
                        {ENV_KINDS.map((kind) => {
                            const on = kinds === null || kinds.includes(kind)
                            return (
                                <Checkbox
                                    key={kind}
                                    label={ENV_KIND_LABEL[kind]}
                                    checked={on}
                                    disabled={
                                        on &&
                                        kinds !== null &&
                                        kinds.length === 1
                                    }
                                    onCheckedChange={(next) => {
                                        toggle(kind, next)
                                    }}
                                />
                            )
                        })}
                        <p className="text-muted-foreground text-xs">
                            Keep at least one. All four means every environment.
                        </p>
                    </PopoverContent>
                </Popover>
            ) : null}
        </span>
    )
}

function FromCell({ row, api }: { row: ProvenGrant; api: GrantTableApi }) {
    if (!row.inherited) return <span>Set here</span>
    const name = fromName(api.state, row.fromGroupId)
    return (
        <span className="block">
            <span className="block">Inherited from {name}</span>
            <AppLink
                href={accessHref(api.state, row.fromGroupId)}
                className="text-live text-xs underline underline-offset-2"
            >
                Change it on {name}
            </AppLink>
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
}: {
    rows: ProvenGrant[]
    api: GrantTableApi
}) {
    const actions = (row: ProvenGrant): ActionMenuItem[] =>
        row.inherited
            ? [
                  {
                      label: `Open ${fromName(api.state, row.fromGroupId)}`,
                      href: accessHref(api.state, row.fromGroupId),
                  },
              ]
            : api.readOnly
              ? []
              : [
                    {
                        label: 'Remove access',
                        tone: 'danger',
                        onSelect: () => {
                            api.onRemove(row.grant)
                        },
                    },
                ]

    return (
        <>
            <div className="hidden md:block">
                <DataTable
                    caption="Who has access here"
                    rows={rows}
                    getRowId={(row) => row.grant.id}
                    minWidth={900}
                    maxHeight="none"
                    columns={[
                        {
                            id: 'who',
                            header: 'Person or team',
                            primary: true,
                            cell: (row) => <WhoCell row={row} />,
                        },
                        {
                            id: 'role',
                            header: 'Role',
                            className: 'min-w-40',
                            cell: (row) => <RoleCell row={row} api={api} />,
                        },
                        {
                            id: 'applies',
                            header: 'Applies to',
                            className: 'min-w-52',
                            cell: (row) => <AppliesCell row={row} api={api} />,
                        },
                        {
                            id: 'env',
                            header: 'Only in',
                            cell: (row) => <EnvCell row={row} api={api} />,
                        },
                        {
                            id: 'from',
                            header: 'From',
                            cell: (row) => <FromCell row={row} api={api} />,
                        },
                    ]}
                    rowActions={actions}
                    rowActionsLabel={(row) =>
                        `Actions for ${row.grant.subject.label}`
                    }
                    link={AppLink}
                />
            </div>
            <ul
                className="space-y-3 md:hidden"
                aria-label="Who has access here"
            >
                {rows.map((row) => (
                    <li
                        key={row.grant.id}
                        className="border-border bg-card space-y-3 rounded-lg border p-4"
                    >
                        <WhoCell row={row} />
                        <Labelled label="Role">
                            <RoleCell row={row} api={api} />
                        </Labelled>
                        <Labelled label="Applies to">
                            <AppliesCell row={row} api={api} />
                        </Labelled>
                        <Labelled label="Only in">
                            <EnvCell row={row} api={api} />
                        </Labelled>
                        <Labelled label="From">
                            <FromCell row={row} api={api} />
                        </Labelled>
                        {editable(row, api) ? (
                            <Button
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                    api.onRemove(row.grant)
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
