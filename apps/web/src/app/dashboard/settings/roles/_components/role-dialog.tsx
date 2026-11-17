'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Checkbox } from '@n0safe-labs/ui/components/shadcn/checkbox'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import {
    useCreateRole,
    useUpdateRole,
    type ManagedRole,
} from '@/domains/roles/hooks'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

/** The catalog, grouped by resource, so an editor ticks "role: read" under `role` rather than hunting a flat list. */
export interface PermissionGroup {
    readonly resource: string
    readonly permissions: readonly {
        readonly key: string
        readonly description: string
    }[]
}

/** One side of the capability diff: what the save removes or adds, with the catalog's own description. */
function CapabilityDiff({
    title,
    keys,
    descriptionOf,
    tone,
}: {
    title: string
    keys: readonly string[]
    descriptionOf: ReadonlyMap<string, string>
    tone?: 'destructive'
}) {
    if (keys.length === 0) return null
    return (
        <div>
            <p
                className={
                    tone === 'destructive'
                        ? 'text-destructive font-medium'
                        : 'font-medium'
                }
            >
                {title}
            </p>
            <ul className="text-muted-foreground mt-1 space-y-0.5">
                {keys.map((key) => (
                    <li key={key}>
                        <span className="font-mono">{key}</span> —{' '}
                        {descriptionOf.get(key) ?? 'not in the catalog'}
                    </li>
                ))}
            </ul>
        </div>
    )
}

export function RoleDialog({
    role,
    groups,
    holderCount,
    templates,
    onClose,
}: {
    /** Absent when creating. The name is immutable afterwards: `user.role` stores it. */
    role?: ManagedRole
    groups: readonly PermissionGroup[]
    /** How many accounts the change reaches, counted by the server. `undefined` = not counted. */
    holderCount?: number
    /** Catalogue rows offered as a starting point when creating; cloning is not a second copy of the catalog. */
    templates?: readonly ManagedRole[]
    onClose: () => void
}) {
    const [name, setName] = useState(role?.name ?? '')
    const [label, setLabel] = useState(role?.label ?? '')
    const [rank, setRank] = useState(String(role?.rank ?? 1))
    const [description, setDescription] = useState(role?.description ?? '')
    const [permissions, setPermissions] = useState<readonly string[]>(
        role?.permissions ?? []
    )
    const [reviewing, setReviewing] = useState(false)
    const create = useCreateRole()
    const update = useUpdateRole()
    const pending = create.isPending || update.isPending

    const descriptionOf = useMemo(
        () =>
            new Map(
                groups.flatMap((group) =>
                    group.permissions.map(
                        (permission) =>
                            [permission.key, permission.description] as const
                    )
                )
            ),
        [groups]
    )

    // Only a save that actually changes capabilities needs the review step; a label edit does not.
    const original = role?.permissions ?? []
    const removed = original.filter((key) => !permissions.includes(key))
    const added = permissions.filter((key) => !original.includes(key))

    const toggle = (key: string) => {
        setPermissions((current) =>
            current.includes(key)
                ? current.filter((p) => p !== key)
                : [...current, key]
        )
    }

    /** Copy a catalogue row's capabilities and rank into this form. Nothing is written until Create. */
    const applyTemplate = (name: string) => {
        const template = templates?.find((candidate) => candidate.name === name)
        if (template === undefined) return
        setPermissions(template.permissions)
        setRank(String(template.rank))
    }

    const commit = () => {
        const rankNumber = Number(rank)
        const body = {
            label: label.trim(),
            rank: rankNumber,
            description: description.trim() === '' ? null : description.trim(),
            color: null,
            permissions: [...permissions],
        }

        const onSuccess = () => {
            toast.success(role === undefined ? 'Role created' : 'Role updated')
            onClose()
        }
        const onError = (error: unknown) => {
            toast.error(getErrorMessage(error))
        }

        if (role === undefined) {
            create.mutate(
                { ...body, name: name.trim(), scope: 'platform' as const },
                { onSuccess, onError }
            )
            return
        }
        update.mutate({ params: { id: role.id }, body }, { onSuccess, onError })
    }

    /** Saving keeps the dialog open until the operator has seen what the change removes. */
    const requestSave = () => {
        if (role !== undefined && (removed.length > 0 || added.length > 0)) {
            setReviewing(true)
            return
        }
        commit()
    }

    const valid =
        label.trim().length >= 2 &&
        Number.isInteger(Number(rank)) &&
        (role !== undefined || /^[a-z][a-z0-9_-]{1,31}$/.test(name.trim()))

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>
                        {role === undefined
                            ? 'New custom role'
                            : `Edit ${role.label}`}
                    </DialogTitle>
                    <DialogDescription>
                        A role may only rank below yours and may only hold
                        permissions you already hold — the server refuses the
                        rest, so this cannot be used to grant yourself anything.
                    </DialogDescription>
                </DialogHeader>

                <div className="grid gap-3 py-2 sm:grid-cols-2">
                    <div className="space-y-2">
                        <Label htmlFor="role-name">
                            Name (stored in user.role)
                        </Label>
                        <Input
                            id="role-name"
                            value={name}
                            disabled={role !== undefined}
                            placeholder="auditor"
                            onChange={(event) => {
                                setName(event.target.value)
                            }}
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="role-label">Label</Label>
                        <Input
                            id="role-label"
                            value={label}
                            onChange={(event) => {
                                setLabel(event.target.value)
                            }}
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="role-rank">Rank (below your own)</Label>
                        <Input
                            id="role-rank"
                            type="number"
                            min="-1"
                            max="10"
                            value={rank}
                            onChange={(event) => {
                                setRank(event.target.value)
                            }}
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="role-description">Description</Label>
                        <Input
                            id="role-description"
                            value={description}
                            onChange={(event) => {
                                setDescription(event.target.value)
                            }}
                        />
                    </div>
                    {role !== undefined ||
                    templates === undefined ||
                    templates.length === 0 ? null : (
                        <div className="space-y-2 sm:col-span-2">
                            <Label htmlFor="role-template">
                                Start from an existing role
                            </Label>
                            <Select onValueChange={applyTemplate}>
                                <SelectTrigger id="role-template">
                                    <SelectValue placeholder="Blank role — tick the capabilities yourself" />
                                </SelectTrigger>
                                <SelectContent>
                                    {templates.map((template) => (
                                        <SelectItem
                                            key={template.id}
                                            value={template.name}
                                        >
                                            {template.label} ·{' '}
                                            {template.permissions.length}{' '}
                                            capabilities
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <p className="text-muted-foreground text-xs">
                                Copies that role&apos;s capabilities and rank
                                into this form. Nothing is saved until you press
                                Create.
                            </p>
                        </div>
                    )}
                </div>

                <div className="space-y-3">
                    <p className="text-sm font-medium">Permissions</p>
                    <div className="grid max-h-72 gap-3 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
                        {groups.map((group) => (
                            <div key={group.resource} className="space-y-1">
                                <p className="text-muted-foreground font-mono text-xs">
                                    {group.resource}
                                </p>
                                {group.permissions.map((permission) => (
                                    <label
                                        key={permission.key}
                                        className="flex items-start gap-2 text-sm"
                                    >
                                        <Checkbox
                                            checked={permissions.includes(
                                                permission.key
                                            )}
                                            onCheckedChange={() => {
                                                toggle(permission.key)
                                            }}
                                        />
                                        <span>
                                            <span className="font-mono text-xs">
                                                {permission.key.slice(
                                                    permission.key.indexOf(
                                                        ':'
                                                    ) + 1
                                                )}
                                            </span>
                                            <span className="text-muted-foreground block text-xs">
                                                {permission.description}
                                            </span>
                                        </span>
                                    </label>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>

                {reviewing ? (
                    <div
                        role="region"
                        aria-label="Capability change review"
                        className="space-y-3 rounded-md border p-3 text-sm"
                    >
                        <p className="font-medium">
                            Review the capability change
                        </p>
                        <p className="text-muted-foreground">
                            {holderCount === undefined
                                ? 'The accounts holding this role could not be counted, so the blast radius is unknown.'
                                : holderCount === 0
                                  ? 'Nobody holds this role yet.'
                                  : `${String(holderCount)} ${holderCount === 1 ? 'account holds' : 'accounts hold'} this role; the change takes effect immediately.`}
                        </p>
                        <CapabilityDiff
                            title={`Removed (${String(removed.length)}) — these accounts lose`}
                            keys={removed}
                            descriptionOf={descriptionOf}
                            tone="destructive"
                        />
                        <CapabilityDiff
                            title={`Added (${String(added.length)}) — these accounts gain`}
                            keys={added}
                            descriptionOf={descriptionOf}
                        />
                    </div>
                ) : null}

                <DialogFooter>
                    {reviewing ? (
                        <>
                            <Button
                                variant="outline"
                                onClick={() => {
                                    setReviewing(false)
                                }}
                                disabled={pending}
                            >
                                Back
                            </Button>
                            <Button disabled={pending} onClick={commit}>
                                {pending ? 'Saving…' : 'Confirm save'}
                            </Button>
                        </>
                    ) : (
                        <>
                            <Button variant="outline" onClick={onClose}>
                                Cancel
                            </Button>
                            <Button
                                disabled={!valid || pending}
                                onClick={requestSave}
                            >
                                {pending
                                    ? 'Saving…'
                                    : role === undefined
                                      ? 'Create role'
                                      : removed.length > 0 || added.length > 0
                                        ? 'Review changes'
                                        : 'Save changes'}
                            </Button>
                        </>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
