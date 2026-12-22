'use client'

import { useMemo, useState } from 'react'

import type { AccessRole, AccessRoleAssignment } from '@deployer/bff-contracts'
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
    Time,
} from '@deployer/ui/dashboard'

import {
    useAccessCapabilities,
    useDeleteRole,
    useRoleAssignments,
    useRoleCatalogue,
    useRoleScopeOptions,
    useUnassignRole,
} from '@/domains/access/hooks'
import { ListWindowFooter } from '@/domains/access/components/list-window-footer'
import {
    LIST_WINDOW_SIZE,
    listWindow,
} from '@/domains/access/models/list-window'
import {
    describeScope,
    matrixRows,
    roleScopeLabel,
    roleTemplateLabel,
} from '@/domains/access/models/role-model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { AccessReview, AccessUsers } from '@/routes'

import { StepUpNotice, useStepUpBlocked } from '../_components/step-up'

import { AssignmentEditor } from './assignment-editor'
import { AccessPreviewPanel } from './access-preview-panel'
import { EffectivePreview } from './effective-preview'
import { RoleEditor } from './role-editor'

const MATRIX = { q: param.string() }

export default function RolesPage() {
    const query = useRoleCatalogue()
    const data = query.data
    const caps = useAccessCapabilities()
    const blocked = useStepUpBlocked()
    const scopeOptionsQuery = useRoleScopeOptions()
    const assignmentsQuery = useRoleAssignments()
    const { state, set } = useUrlState(MATRIX)
    const [editing, setEditing] = useState<AccessRole | 'new' | null>(null)
    const [deleting, setDeleting] = useState<AccessRole | null>(null)
    const [assigning, setAssigning] = useState<string | null>(null)
    const [effective, setEffective] = useState<AccessRoleAssignment | null>(
        null
    )
    const [unassigning, setUnassigning] = useState<AccessRoleAssignment | null>(
        null
    )
    const [roleLimit, setRoleLimit] = useState(LIST_WINDOW_SIZE)
    const [capabilityLimit, setCapabilityLimit] = useState(LIST_WINDOW_SIZE)
    const [assignmentLimit, setAssignmentLimit] = useState(LIST_WINDOW_SIZE)
    const remove = useDeleteRole(() => {
        setDeleting(null)
    })
    const unassign = useUnassignRole(() => {
        setUnassigning(null)
    })
    const canWrite = caps.can('role:write')
    const canAssign = caps.can('role:assign')
    const scopeOptions = scopeOptionsQuery.data?.options ?? []

    const rows = useMemo<ReturnType<typeof matrixRows>>(
        () => matrixRows(data?.catalog ?? [], state.q),
        [data, state.q]
    )
    const roles = data?.roles ?? []
    const roleView = listWindow(roles, roleLimit)
    const capabilityView = listWindow(rows, capabilityLimit)
    const assignmentView = listWindow(
        assignmentsQuery.data?.assignments ?? [],
        assignmentLimit
    )

    /** The people the assignment table already names, so the preview does not ask for a raw id. */
    const subjects = useMemo(() => {
        const people = new Map<string, string>()
        for (const row of assignmentsQuery.data?.assignments ?? []) {
            people.set(row.subjectId, row.subjectLabel ?? row.subjectId)
        }
        return [...people.entries()]
            .map(([id, label]) => ({ id, label }))
            .sort((left, right) => left.label.localeCompare(right.label))
    }, [assignmentsQuery.data?.assignments])

    if (caps.known && !caps.can('role:read')) {
        return (
            <EmptyState
                title="You can’t see the roles"
                hint="Reading the role catalogue needs the role:read capability."
            />
        )
    }

    const unread = query.isError && !data
    const notChecked = [
        ...new Set([
            ...(data?.notChecked ?? []),
            ...(scopeOptionsQuery.data?.notChecked ?? []),
        ]),
    ]

    return (
        <>
            <StepUpNotice quiet />
            {notChecked.length > 0 ? (
                <NotChecked
                    sources={notChecked}
                    onRetry={() => {
                        void query.refetch()
                        void scopeOptionsQuery.refetch()
                    }}
                >
                    A holder count or a scope resource that could not be read is
                    named above; the rest of the page is still usable.
                </NotChecked>
            ) : null}
            <DataTable
                caption="Roles"
                rows={roleView.rows}
                getRowId={(row) => row.id}
                minWidth={760}
                columns={[
                    {
                        id: 'label',
                        header: 'Role',
                        primary: true,
                        cell: (row) => (
                            <span className="block">
                                <span className="block">{row.label}</span>
                                <span className="text-muted-foreground block font-mono text-xs">
                                    {row.name}
                                </span>
                                {roleTemplateLabel(row.template) ===
                                null ? null : (
                                    <span className="text-muted-foreground block text-xs">
                                        {roleTemplateLabel(row.template)}
                                    </span>
                                )}
                            </span>
                        ),
                    },
                    {
                        id: 'scope',
                        header: 'Scope',
                        cell: (row) => (
                            <Badge>{roleScopeLabel(row.scope)}</Badge>
                        ),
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
                        header: 'Assigned',
                        align: 'end',
                        cell: (row) =>
                            row.holders === null ? (
                                <span className="text-muted-foreground">
                                    Not counted
                                </span>
                            ) : row.scope === 'global' ? (
                                <AppLink
                                    href={AccessUsers(undefined, {
                                        role: row.name,
                                    })}
                                    className="hover:underline"
                                >
                                    {String(row.holders)}
                                </AppLink>
                            ) : (
                                String(row.holders)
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
                            Built-in roles are re-seeded from code. A custom
                            role is scoped to the platform, a project, an
                            environment or a node.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            {canAssign ? (
                                <Button
                                    disabled={blocked}
                                    onClick={() => {
                                        setAssigning('')
                                    }}
                                >
                                    Assign a role
                                </Button>
                            ) : null}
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
                        title="No roles"
                        hint="The catalogue answered no role. Built-in roles are seeded with the install; you can add a custom one."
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
                rowActions={(row) => {
                    const reviewHolders = {
                        label: 'Review holders',
                        href: AccessReview(undefined, {
                            scope: 'role',
                            roleId: row.id,
                        }),
                    }
                    if (row.isSystem || !canWrite) {
                        return canAssign && !row.isSystem
                            ? [
                                  reviewHolders,
                                  {
                                      label: 'Assign role',
                                      disabled: blocked,
                                      onSelect: () => {
                                          setAssigning(row.id)
                                      },
                                  },
                              ]
                            : [reviewHolders]
                    }
                    return [
                        reviewHolders,
                        {
                            label: 'Assign role',
                            disabled: blocked,
                            onSelect: () => {
                                setAssigning(row.id)
                            },
                        },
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
                }}
                rowActionsLabel={(row) => `Actions for the role ${row.label}`}
                footer={
                    roleView.total > LIST_WINDOW_SIZE ? (
                        <ListWindowFooter
                            view={roleView}
                            noun="role"
                            onShowMore={() => {
                                setRoleLimit(roleView.nextLimit)
                            }}
                        />
                    ) : undefined
                }
            />

            {roles.length > 0 ? (
                <DataTable
                    caption="Capabilities by role"
                    rows={capabilityView.rows}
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
                                    <span className="text-muted-foreground block text-xs">
                                        {row.scopes
                                            .map((scope) =>
                                                roleScopeLabel(scope)
                                            )
                                            .join(' · ')}
                                    </span>
                                </span>
                            ),
                        },
                        ...roles.map((role) => ({
                            id: `role-${role.id}`,
                            header: role.label,
                            cell: (row: (typeof rows)[number]) =>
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
                    footer={
                        capabilityView.total > LIST_WINDOW_SIZE ? (
                            <ListWindowFooter
                                view={capabilityView}
                                noun="capability"
                                onShowMore={() => {
                                    setCapabilityLimit(capabilityView.nextLimit)
                                }}
                            />
                        ) : undefined
                    }
                />
            ) : null}

            <DataTable
                caption="Role assignments"
                rows={assignmentView.rows}
                getRowId={(row) => row.id}
                minWidth={680}
                columns={[
                    {
                        id: 'subject',
                        header: 'Person',
                        primary: true,
                        cell: (row) => row.subjectLabel ?? row.subjectId,
                    },
                    {
                        id: 'role',
                        header: 'Role',
                        cell: (row) => row.roleLabel,
                    },
                    {
                        id: 'scope',
                        header: 'Scope',
                        cell: (row) =>
                            describeScope(row.scope, row.scopeId, scopeOptions),
                    },
                    {
                        id: 'effect',
                        header: 'Effect',
                        cell: (row) => (
                            <span className="block">
                                <span className="block">
                                    {row.effect === 'allow' ? (
                                        <StatusMark tone="live" word="Allow" />
                                    ) : (
                                        <StatusMark tone="fault" word="Deny" />
                                    )}
                                </span>
                                {row.reason === null ? null : (
                                    <span className="text-muted-foreground block text-xs">
                                        {row.reason}
                                    </span>
                                )}
                            </span>
                        ),
                    },
                    {
                        id: 'expires',
                        header: 'Expires',
                        cell: (row) =>
                            row.expiresAt === null ? (
                                <span className="text-muted-foreground">
                                    No expiry
                                </span>
                            ) : (
                                <Time value={row.expiresAt} />
                            ),
                    },
                    {
                        id: 'condition',
                        header: 'Condition',
                        hideBelow: 'md',
                        cell: (row) => row.condition?.summary ?? 'None',
                    },
                ]}
                toolbar={
                    <p className="text-muted-foreground">
                        An assignment adds the role’s capabilities at its scope.
                        The person’s built-in role is unchanged.
                    </p>
                }
                loading={assignmentsQuery.isPending}
                error={
                    assignmentsQuery.isError ? (
                        <ReadError
                            what="the role assignments"
                            onRetry={() => void assignmentsQuery.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No assignments"
                        hint="No custom role is assigned to a person yet. Use “Assign a role” to start."
                        action={
                            canAssign ? (
                                <Button
                                    onClick={() => {
                                        setAssigning('')
                                    }}
                                >
                                    Assign a role
                                </Button>
                            ) : undefined
                        }
                    />
                }
                rowActions={(row) =>
                    canAssign
                        ? [
                              {
                                  label: 'Preview access',
                                  onSelect: () => {
                                      setEffective(row)
                                  },
                              },
                              {
                                  label: 'Remove assignment',
                                  tone: 'danger',
                                  separatorBefore: true,
                                  disabled: blocked,
                                  onSelect: () => {
                                      setUnassigning(row)
                                  },
                              },
                          ]
                        : [
                              {
                                  label: 'Preview access',
                                  onSelect: () => {
                                      setEffective(row)
                                  },
                              },
                          ]
                }
                rowActionsLabel={(row) =>
                    `Actions for the assignment of ${row.roleLabel}`
                }
                footer={
                    assignmentView.total > LIST_WINDOW_SIZE ? (
                        <ListWindowFooter
                            view={assignmentView}
                            noun="assignment"
                            onShowMore={() => {
                                setAssignmentLimit(assignmentView.nextLimit)
                            }}
                        />
                    ) : undefined
                }
            />

            {editing !== null && data ? (
                <RoleEditor
                    role={editing === 'new' ? null : editing}
                    catalog={data.catalog}
                    scopeOptions={scopeOptions}
                    onClose={() => {
                        setEditing(null)
                    }}
                />
            ) : null}

            <AccessPreviewPanel
                subjects={subjects}
                roles={roles}
                scopeOptions={scopeOptions}
            />

            {assigning !== null ? (
                <AssignmentEditor
                    roles={roles}
                    scopeOptions={scopeOptions}
                    initialRoleId={assigning}
                    onClose={() => {
                        setAssigning(null)
                    }}
                />
            ) : null}
            {effective !== null ? (
                <EffectivePreview
                    assignment={effective}
                    onClose={() => {
                        setEffective(null)
                    }}
                />
            ) : null}
            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title={`Delete the role ${deleting?.label ?? ''}?`}
                consequence="The role is removed from the catalogue. The server refuses while anyone still holds it or a live assignment names it. This cannot be undone."
                confirmLabel="Delete role"
                confirmPhrase={deleting?.name}
                pending={remove.pending}
                onConfirm={() =>
                    deleting === null
                        ? undefined
                        : remove.mutateAsync({ params: { id: deleting.id } })
                }
            />
            <ConfirmDialog
                open={unassigning !== null}
                onOpenChange={(open) => {
                    if (!open) setUnassigning(null)
                }}
                title={`Remove ${unassigning?.roleLabel ?? ''} from this person?`}
                consequence="The person immediately loses the role’s capabilities at this scope. Their built-in role is unchanged."
                confirmLabel="Remove assignment"
                pending={unassign.pending}
                onConfirm={() =>
                    unassigning === null
                        ? undefined
                        : unassign.mutateAsync({
                              params: { id: unassigning.id },
                          })
                }
            />
        </>
    )
}
