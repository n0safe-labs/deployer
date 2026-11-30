'use client'

import { useState } from 'react'


import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { EmptyState, PageFrame } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import {
    ConfirmDestructive,
    Form,
    FormField,
    FormSaveBar,
} from '@/components/forms'
import {
    useCreateRole,
    useDeleteRole,
    useManagedRoles,
    useUpdateRole,
} from '@/domains/roles/hooks'
import type { ManagedRole } from '@/domains/roles/hooks'
import { useUserList } from '@/domains/user/hooks'
import { sessionRoleName } from '@/lib/access/capabilities'
import {
    useCan,
    useCapabilities,
} from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { formatNumber } from '@/lib/format'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { cn } from '@/lib/utils'
import {
    AuthDashboardSettingsAccess,
    AuthDashboardSettingsAccessRoles,
    AuthDashboardSettingsAccessRolesRoleId,
    AuthDashboardSettingsAccessUserId,
} from '@/routes'
import { usePush } from '@/routes/hooks'

import {
    PERMISSION_GROUPS,
    RISK,
    permissionLabel,
} from '../../_utils/permissions'
import { platformRoles, roleBySlug } from '../../_utils/roles'


const ROLE_NAME_RE = /^[a-z][a-z0-9_-]{1,31}$/

interface Baseline {
    name: string
    label: string
    rank: string
    description: string
    permissions: readonly string[]
}

function baselineOf(role: ManagedRole | null): Baseline {
    return {
        name: role?.name ?? '',
        label: role?.label ?? '',
        rank: String(role?.rank ?? 0),
        description: role?.description ?? '',
        permissions: role?.permissions ?? [],
    }
}

function RiskMark({ risk }: { risk: keyof typeof RISK }) {
    const entry = RISK[risk]
    return (
        <span className="inline-flex items-center gap-1 text-[11px]">
            <span
                aria-hidden
                className={cn('size-1.5 rounded-full', entry.dot)}
            />
            <span className="text-muted-foreground">{entry.word}</span>
        </span>
    )
}

function RoleForm({
    role,
    canWrite,
    canListPeople,
    viewerRank,
}: {
    role: ManagedRole | null
    canWrite: boolean
    canListPeople: boolean
    viewerRank: number | undefined
}) {
    const initial = baselineOf(role)
    const [name, setName] = useState(initial.name)
    const [label, setLabel] = useState(initial.label)
    const [rank, setRank] = useState(initial.rank)
    const [description, setDescription] = useState(initial.description)
    const [permissions, setPermissions] = useState<readonly string[]>(
        initial.permissions
    )
    const [baseline, setBaseline] = useState<Baseline>(initial)
    const [failure, setFailure] = useState<string | null>(null)
    const [deleteOpen, setDeleteOpen] = useState(false)

    const capabilities = useCapabilities()
    const held = new Set<string>(capabilities)
    const canGetUser = useCan('user:get')
    const create = useCreateRole()
    const update = useUpdateRole()
    const remove = useDeleteRole()
    const goToRole = usePush(AuthDashboardSettingsAccessRolesRoleId)
    const goToRoles = usePush(AuthDashboardSettingsAccessRoles)

    const readOnly = role?.isSystem === true || !canWrite
    const readOnlyReason =
        role?.isSystem === true
            ? 'Built-in roles are re-seeded from code at startup, so edits here would be overwritten. Create a custom role to change a grant.'
            : !canWrite
              ? 'Editing roles needs the role:write capability.'
              : null

    const maxRank = Math.max(-1, (viewerRank ?? 11) - 1)
    const parsedRank = Number(rank)

    const holders = useUserList(
        {
            query: {
                limit: 20,
                offset: 0,
                filter: {
                    role: {
                        operator: 'eq',
                        value: role?.name ?? '',
                    },
                },
            },
        },
        { enabled: role !== null && canListPeople }
    )
    const holderTotal =
        role === null ? undefined : holders.data?.meta.total
    const holderNames = holders.data?.data ?? []

    const permissionChanged =
        permissions.length !== baseline.permissions.length ||
        permissions.some(
            (permission) => !baseline.permissions.includes(permission)
        )
    const changes = [
        name !== baseline.name,
        label !== baseline.label,
        rank !== baseline.rank,
        description !== baseline.description,
        permissionChanged,
    ].filter(Boolean).length

    const initialSet = new Set(baseline.permissions)
    const nextSet = new Set(permissions)
    const gained = [...nextSet].filter(
        (permission) => !initialSet.has(permission)
    )
    const lost = [...initialSet].filter(
        (permission) => !nextSet.has(permission)
    )

    const toggle = (key: string, checked: boolean) => {
        setPermissions((current) =>
            checked
                ? current.includes(key)
                    ? current
                    : [...current, key]
                : current.filter((permission) => permission !== key)
        )
    }

    const discard = () => {
        setName(baseline.name)
        setLabel(baseline.label)
        setRank(baseline.rank)
        setDescription(baseline.description)
        setPermissions(baseline.permissions)
        setFailure(null)
    }

    const submit = async () => {
        setFailure(null)
        const trimmedName = name.trim()
        const trimmedLabel = label.trim()
        if (role === null && !ROLE_NAME_RE.test(trimmedName)) {
            setFailure(
                'Name must start with a letter and use lowercase letters, digits, - or _.'
            )
            return
        }
        if (trimmedLabel.length < 2) {
            setFailure('Label needs at least two characters.')
            return
        }
        if (!Number.isInteger(parsedRank) || parsedRank < -1 || parsedRank > 10) {
            setFailure('Rank must be a whole number between -1 and 10.')
            return
        }
        if (parsedRank > maxRank) {
            setFailure(`Rank must be below your own (at most ${String(maxRank)}).`)
            return
        }
        if (trimmedName.length > 32) {
            setFailure('Name is at most 32 characters.')
            return
        }
        if (trimmedLabel.length > 64) {
            setFailure('Label is at most 64 characters.')
            return
        }
        if (description.length > 280) {
            setFailure('Description is at most 280 characters.')
            return
        }

        const trimmedDescription = description.trim()
        setName(trimmedName)
        setLabel(trimmedLabel)
        setRank(String(parsedRank))
        setDescription(trimmedDescription)

        try {
            if (role === null) {
                const created = await create.mutateAsync({
                    name: trimmedName,
                    scope: 'platform',
                    rank: parsedRank,
                    label: trimmedLabel,
                    description:
                        trimmedDescription === '' ? null : trimmedDescription,
                    color: null,
                    permissions: [...permissions],
                })
                setBaseline(baselineOf(created))
                notify.done('Role created')
                goToRole({ roleId: created.id })
                return
            }
            const updated = await update.mutateAsync({
                params: { id: role.id },
                body: {
                    rank: parsedRank,
                    label: trimmedLabel,
                    description:
                        trimmedDescription === '' ? null : trimmedDescription,
                    permissions: [...permissions],
                },
            })
            setBaseline(baselineOf(updated))
            notify.done('Role saved')
        } catch (error) {
            setFailure(getErrorMessage(error))
        }
    }

    return (
        <PageFrame
            template="form"
            eyebrow="Settings · Access · Roles"
            title={role === null ? 'New role' : role.label}
            chips={[
                <Badge key="kind" variant="outline">
                    {role?.isSystem === true ? 'Built-in' : 'Custom'}
                </Badge>,
            ]}
            description={
                role === null
                    ? 'A custom platform role. The name is stored on every person who holds it, so it cannot change later.'
                    : `Slug ${role.name}. The catalogue grants ${String(role.permissions.length)} capabilities.`
            }
            actions={
                <AuthDashboardSettingsAccessRoles.Link className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4">
                    All roles
                </AuthDashboardSettingsAccessRoles.Link>
            }
        >
            <Form
                onSubmit={() => {
                    void submit()
                }}
                pending={create.isPending || update.isPending}
                className="space-y-8"
            >
                {readOnlyReason === null ? null : (
                    <p className="border-border/60 text-muted-foreground border-l-2 py-1 pl-3 text-sm">
                        {readOnlyReason}
                    </p>
                )}

                <div className="space-y-4">
                    {role === null ? (
                        <FormField
                            label="Name"
                            required
                            hint="Lowercase slug stored on every person who holds the role. Immutable after creation."
                        >
                            <Input
                                value={name}
                                disabled={readOnly}
                                autoFocus
                                onChange={(event) => {
                                    setName(event.target.value)
                                }}
                            />
                        </FormField>
                    ) : (
                        <div>
                            <p className="text-muted-foreground text-xs">
                                Name
                            </p>
                            <p className="font-mono text-sm">{role.name}</p>
                            <p className="text-muted-foreground text-xs">
                                Immutable: every person who holds it stores this slug.
                            </p>
                        </div>
                    )}

                    <FormField label="Label" required hint="Shown wherever the role appears.">
                        <Input
                            value={label}
                            disabled={readOnly}
                            onChange={(event) => {
                                setLabel(event.target.value)
                            }}
                        />
                    </FormField>

                    <FormField
                        label="Rank"
                        required
                        hint={`Whole number, -1 to ${String(maxRank)}. The server refuses a role at or above your own rank.`}
                    >
                        <Input
                            type="number"
                            min={-1}
                            max={maxRank}
                            value={rank}
                            disabled={readOnly}
                            onChange={(event) => {
                                setRank(event.target.value)
                            }}
                        />
                    </FormField>

                    <FormField
                        label="Description"
                        hint="One sentence. The person page prints it above the capability list."
                    >
                        <Textarea
                            value={description}
                            disabled={readOnly}
                            rows={3}
                            onChange={(event) => {
                                setDescription(event.target.value)
                            }}
                        />
                    </FormField>
                </div>

                <fieldset className="space-y-4">
                    <legend className="text-lg font-semibold">
                        Capabilities
                    </legend>
                    <p className="text-muted-foreground max-w-prose text-sm">
                        A tick grants the capability. A tick you do not hold
                        yourself is disabled with the reason: a role may never
                        grant more than its author.
                    </p>

                    {PERMISSION_GROUPS.map((group) => (
                        <div key={group.resource} className="space-y-1">
                            <h3 className="text-muted-foreground text-[11px] font-medium tracking-[0.14em] uppercase">
                                {group.label}
                            </h3>
                            <ul className="border-border/60 divide-border/60 divide-y border-t">
                                {group.rows.map((row) => {
                                    const checked = permissions.includes(
                                        row.key
                                    )
                                    const unavailable =
                                        !readOnly && !held.has(row.key)
                                    return (
                                        <li key={row.key}>
                                            <label
                                                className={cn(
                                                    'flex items-start gap-3 py-2',
                                                    unavailable && 'opacity-70'
                                                )}
                                            >
                                                <input
                                                    type="checkbox"
                                                    className="mt-1 size-4"
                                                    checked={checked}
                                                    disabled={
                                                        readOnly || unavailable
                                                    }
                                                    onChange={(event) => {
                                                        toggle(
                                                            row.key,
                                                            event.target.checked
                                                        )
                                                    }}
                                                />
                                                <span className="min-w-0 flex-1">
                                                    <span className="flex flex-wrap items-center gap-2">
                                                        <span className="text-sm">
                                                            {row.label}
                                                        </span>
                                                        <span className="text-muted-foreground font-mono text-[11px]">
                                                            {row.key}
                                                        </span>
                                                        <RiskMark
                                                            risk={row.risk}
                                                        />
                                                    </span>
                                                    <span className="text-muted-foreground block text-xs">
                                                        {row.description}
                                                    </span>
                                                    {unavailable ? (
                                                        <span className="text-status-pending block text-xs">
                                                            You do not hold this
                                                            capability.
                                                        </span>
                                                    ) : null}
                                                </span>
                                            </label>
                                        </li>
                                    )
                                })}
                            </ul>
                        </div>
                    ))}
                </fieldset>

                {role === null || (gained.length === 0 && lost.length === 0) ? null : (
                    <section aria-labelledby="capability-diff" className="space-y-2">
                        <h2 id="capability-diff" className="text-lg font-semibold">
                            This save changes
                        </h2>
                        {gained.length === 0 ? null : (
                            <p className="text-sm">
                                <span className="font-medium">
                                    Gains {String(gained.length)}
                                </span>{' '}
                                <span className="text-muted-foreground">
                                    {gained.map(permissionLabel).join(', ')}
                                </span>
                            </p>
                        )}
                        {lost.length === 0 ? null : (
                            <p className="text-sm">
                                <span className="font-medium">
                                    Loses {String(lost.length)}
                                </span>{' '}
                                <span className="text-muted-foreground">
                                    {lost.map(permissionLabel).join(', ')}
                                </span>
                            </p>
                        )}
                    </section>
                )}

                {role === null ? null : (
                    <section aria-labelledby="role-holders" className="space-y-2">
                        <h2 id="role-holders" className="text-lg font-semibold">
                            People holding this role
                        </h2>
                        {!canListPeople ? (
                            <p className="text-muted-foreground max-w-prose text-sm">
                                Listing people needs the <code>user:list</code>{' '}
                                capability. The server still refuses deletion
                                while any person holds the role.
                            </p>
                        ) : holders.isPending ? (
                            <p className="text-muted-foreground text-sm">
                                Loading people…
                            </p>
                        ) : holderTotal === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No person holds this role.
                            </p>
                        ) : (
                            <>
                                <p className="text-muted-foreground text-sm tabular-nums">
                                    {holderTotal === undefined
                                        ? 'Holder count unavailable.'
                                        : `${formatNumber(holderTotal)} ${holderTotal === 1 ? 'person' : 'people'}.`}
                                </p>
                                <ul className="border-border/60 divide-border/60 divide-y border-t">
                                    {holderNames.map((person) => (
                                        <li key={person.id} className="py-2">
                                            {canGetUser ? (
                                                <AuthDashboardSettingsAccessUserId.Link
                                                    userId={person.id}
                                                    className="text-sm underline underline-offset-4"
                                                >
                                                    {person.name}
                                                </AuthDashboardSettingsAccessUserId.Link>
                                            ) : (
                                                <span className="text-sm">
                                                    {person.name}
                                                </span>
                                            )}
                                            <span className="text-muted-foreground ml-2 text-xs">
                                                {person.email}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                                {holderTotal === undefined ? null : (
                                    <AuthDashboardSettingsAccess.Link
                                        search={{ role: role.name }}
                                        className="text-sm underline underline-offset-4"
                                    >
                                        Open the filtered directory
                                    </AuthDashboardSettingsAccess.Link>
                                )}
                            </>
                        )}
                    </section>
                )}

                {role === null || role.isSystem || !canWrite ? null : (
                    <section aria-labelledby="role-danger" className="space-y-2">
                        <h2 id="role-danger" className="text-lg font-semibold">
                            Delete this role
                        </h2>
                        <p className="text-muted-foreground max-w-prose text-sm">
                            A role a person still holds cannot be deleted: they
                            would name a role that no longer exists.
                        </p>
                        <Button
                            variant="destructive"
                            onClick={() => {
                                setDeleteOpen(true)
                            }}
                        >
                            Delete role
                        </Button>
                    </section>
                )}

                {failure === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {failure}
                    </p>
                )}

                {readOnly ? null : (
                    <FormSaveBar
                        dirtyCount={changes}
                        onSave={() => {
                            void submit()
                        }}
                        onDiscard={discard}
                        pending={create.isPending || update.isPending}
                        saveLabel={role === null ? 'Create role' : 'Save changes'}
                    />
                )}
            </Form>

            {deleteOpen && role !== null ? (
                <ConfirmDestructive
                    open
                    level="typed"
                    typedValue={role.label}
                    title="Delete this role"
                    objectName={role.label}
                    confirmLabel="Delete role"
                    consequence="Deletes the role from the catalogue. No person may hold it. Needs a passkey verification from the last five minutes."
                    blockedReason={
                        holderTotal !== undefined && holderTotal > 0
                            ? `${formatNumber(holderTotal)} ${holderTotal === 1 ? 'person' : 'people'} still hold this role. Move them to another role first.`
                            : null
                    }
                    pending={remove.isPending}
                    onOpenChange={(open) => {
                        if (!open) setDeleteOpen(false)
                    }}
                    onConfirm={async () => {
                        await remove.mutateAsync({ params: { id: role.id } })
                        setDeleteOpen(false)
                        notify.done('Role deleted')
                        goToRoles({})
                    }}
                />
            ) : null}
        </PageFrame>
    )
}

/**
 * The role editor: `/roles/new` and `/roles/[roleId]`.
 *
 * One route-backed form, one save bar, the capability diff inline. A built-in
 * role renders the same fields read-only with the reason, not a disabled Save.
 */
export function RoleEditorView({ roleId }: { roleId?: string }) {
    const canRead = useCan('role:read')
    const canWrite = useCan('role:write')
    const canListPeople = useCan('user:list')
    const managed = useManagedRoles({ enabled: canRead })
    const { data: session } = useSession()

    if (!canRead) {
        return (
            <PageFrame
                template="form"
                eyebrow="Settings · Access · Roles"
                title="Role"
            >
                <EmptyState
                    variant="denied"
                    capability="role:read"
                    reason="Reading the role catalogue is a platform-administration read."
                    action={{
                        label: 'Back to roles',
                        href: AuthDashboardSettingsAccessRoles(),
                    }}
                />
            </PageFrame>
        )
    }

    if (roleId === undefined && !canWrite) {
        return (
            <PageFrame
                template="form"
                eyebrow="Settings · Access · Roles"
                title="New role"
            >
                <EmptyState
                    variant="denied"
                    capability="role:write"
                    reason="Creating a role changes what a person can do."
                    action={{
                        label: 'Back to roles',
                        href: AuthDashboardSettingsAccessRoles(),
                    }}
                />
            </PageFrame>
        )
    }

    const roles = platformRoles(managed.data?.data)
    const viewerRank = roleBySlug(
        roles,
        sessionRoleName(session)
    )?.rank

    if (managed.isPending) {
        return (
            <PageFrame
                template="form"
                eyebrow="Settings · Access · Roles"
                title={roleId === undefined ? 'New role' : 'Role'}
            >
                <DeferredLoading busy shape="form" rows={4} />
            </PageFrame>
        )
    }

    if (managed.isError) {
        return (
            <PageFrame
                template="form"
                eyebrow="Settings · Access · Roles"
                title={roleId === undefined ? 'New role' : 'Role'}
            >
                <PageError
                    title="Could not load the role catalogue"
                    onRetry={() => {
                        void managed.refetch()
                    }}
                />
            </PageFrame>
        )
    }

    if (roleId === undefined) {
        return (
            <RoleForm
                key="new"
                role={null}
                canWrite={canWrite}
                canListPeople={canListPeople}
                viewerRank={viewerRank}
            />
        )
    }

    const role = roles.find((entry) => entry.id === roleId)
    if (role === undefined) {
        // The catalogue is refetched after every write and the caller no longer
        // waits for it (wave-4/20 §3.1). A row missing while that read is in
        // flight is "not yet", not "not found".
        if (managed.isFetching) {
            return (
                <PageFrame
                    template="form"
                    eyebrow="Settings · Access · Roles"
                    title="Role"
                >
                    <DeferredLoading busy shape="form" rows={4} />
                </PageFrame>
            )
        }
        return (
            <PageFrame
                template="form"
                eyebrow="Settings · Access · Roles"
                title="Role"
            >
                <EmptyState
                    title="Role not found"
                    reason="The catalogue has no platform role with that id."
                    action={{
                        label: 'Back to roles',
                        href: AuthDashboardSettingsAccessRoles(),
                    }}
                />
            </PageFrame>
        )
    }

    return (
        <RoleForm
            key={role.id}
            role={role}
            canWrite={canWrite}
            canListPeople={canListPeople}
            viewerRank={viewerRank}
        />
    )
}
