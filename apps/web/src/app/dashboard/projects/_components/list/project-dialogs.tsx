'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { DecisionDialog, Form, FormField, FormSheet } from '@/components/forms'
import { useProjectCollaborators } from '@/domains/project/hooks'

import { projectDeleteScope } from '../../_utils/project-overview'

export interface ProjectFormValues {
    name: string
    description: string
}

/** Pure validation, shown next to the field instead of as a toast. */
export function validateProjectName(name: string): string | null {
    const trimmed = name.trim()
    if (trimmed.length === 0) return 'Give the project a name.'
    if (trimmed.length > 100) return 'Use at most 100 characters.'
    return null
}

/**
 * Create / edit form. Mount it only while open so its fields reset on every
 * open. A form goes in a sheet (AUDIT §4.4), and Enter submits this form and
 * nothing else.
 */
export function ProjectFormSheet({
    mode,
    initial,
    pending,
    error = null,
    onSubmit,
    onClose,
}: {
    mode: 'create' | 'edit'
    initial: ProjectFormValues
    pending: boolean
    /** A rejected save, shown inline: a failure is never a toast-only. */
    error?: string | null
    onSubmit: (values: ProjectFormValues) => void
    onClose: () => void
}) {
    const [name, setName] = useState(initial.name)
    const [description, setDescription] = useState(initial.description)
    const creating = mode === 'create'

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={creating ? 'New project' : 'Edit project'}
            description={
                creating
                    ? 'A project groups the services, environments and domains of one product. You add services after it is created.'
                    : 'Rename the project or change its description. Services and deployments are not affected.'
            }
            pending={pending}
        >
            <Form
                onSubmit={() => {
                    if (validateProjectName(name) !== null) return
                    onSubmit({
                        name: name.trim(),
                        description: description.trim(),
                    })
                }}
                pending={pending}
                className="space-y-4"
            >
                <FormField
                    label="Name"
                    hint="Shown wherever this project is referenced. Up to 100 characters."
                    required
                    validate={validateProjectName}
                >
                    <Input
                        value={name}
                        autoFocus
                        placeholder="my-product"
                        autoComplete="off"
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                    />
                </FormField>
                <FormField
                    label={
                        <>
                            Description{' '}
                            <span className="text-muted-foreground font-normal">
                                (optional)
                            </span>
                        </>
                    }
                    hint="One line on what this project is for."
                >
                    <Input
                        value={description}
                        placeholder="What this project is for"
                        onChange={(event) => {
                            setDescription(event.target.value)
                        }}
                    />
                </FormField>
                {error === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {error}
                    </p>
                )}
                <div className="flex justify-end gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={pending}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                    <Button type="submit" disabled={pending}>
                        {creating
                            ? pending
                                ? 'Creating…'
                                : 'Create project'
                            : pending
                              ? 'Saving…'
                              : 'Save changes'}
                    </Button>
                </div>
            </Form>
        </FormSheet>
    )
}

/**
 * Delete is the owner's alone (`assertCanDelete` in the API), so only an owner
 * ever opens this dialog: no confirm a viewer could reach and be refused by.
 */
export function DeleteProjectDialog({
    name,
    counts,
    pending,
    onConfirm,
    onClose,
}: {
    name: string
    /** The server `_count` of the same project row — the blast radius, not a window. */
    counts: { services: number; environments: number }
    pending: boolean
    onConfirm: () => Promise<void>
    onClose: () => void
}) {
    return (
        <DecisionDialog
            level="typed"
            title="Delete project"
            objectName={name}
            confirmLabel="Delete project"
            pendingLabel="Deleting…"
            consequence={`This permanently deletes the project with ${projectDeleteScope(counts)}, every domain and every deployment record under it. Running containers are stopped. This cannot be undone.`}
            pending={pending}
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            onConfirm={onConfirm}
        />
    )
}

/**
 * Hand the project to an accepted member. The API keeps the new owner's row and
 * demotes the caller to maintainer, so the dialog names both outcomes before
 * the hand-over.
 */
export function TransferProjectDialog({
    projectId,
    projectName,
    pending,
    onConfirm,
    onClose,
}: {
    projectId: string
    projectName: string
    pending: boolean
    /** Resolves when the transfer settled; a rejection is shown inside the sheet. */
    onConfirm: (userId: string) => Promise<void>
    onClose: () => void
}) {
    const collaborators = useProjectCollaborators(projectId)
    const members = (collaborators.data?.collaborators ?? []).filter(
        (member) => member.role !== 'owner' && member.acceptedAt !== null
    )
    const [target, setTarget] = useState('')
    const [failure, setFailure] = useState<string | null>(null)

    const blocked =
        collaborators.isPending
            ? 'Reading the members of this project…'
            : collaborators.isError
              ? 'Could not read the members of this project. Close and try again.'
              : members.length === 0
                ? 'No accepted member to hand the project to. Invite a teammate in Settings → Access first.'
                : target === ''
                  ? 'Choose the member who will own the project.'
                  : null

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Transfer “${projectName}”`}
            description="Ownership moves to a member who already has access. You become a maintainer; the new owner can delete and transfer the project from then on."
            pending={pending}
        >
            <Form
                onSubmit={() => {
                    if (blocked !== null || target === '') return
                    setFailure(null)
                    void onConfirm(target).catch((error: unknown) => {
                        setFailure(
                            error instanceof Error && error.message
                                ? error.message
                                : 'The transfer failed.'
                        )
                    })
                }}
                pending={pending}
                className="space-y-4"
            >
                <FormField
                    label="New owner"
                    hint={`Only accepted members of “${projectName}” are listed.`}
                    required
                >
                    <Select
                        value={target}
                        disabled={pending || members.length === 0}
                        onValueChange={setTarget}
                    >
                        <SelectTrigger aria-label="New owner">
                            <SelectValue placeholder="Choose a member" />
                        </SelectTrigger>
                        <SelectContent>
                            {members.map((member) => (
                                <SelectItem
                                    key={member.userId}
                                    value={member.userId}
                                >
                                    <span className="font-mono">
                                        {member.userId.slice(0, 8)}
                                    </span>{' '}
                                    · {member.role}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </FormField>
                {blocked === null ? null : (
                    <p className="text-muted-foreground text-sm">{blocked}</p>
                )}
                {failure === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {failure}
                    </p>
                )}
                <div className="flex justify-end gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={pending}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        disabled={pending || blocked !== null || target === ''}
                    >
                        {pending ? 'Transferring…' : 'Transfer project'}
                    </Button>
                </div>
            </Form>
        </FormSheet>
    )
}
