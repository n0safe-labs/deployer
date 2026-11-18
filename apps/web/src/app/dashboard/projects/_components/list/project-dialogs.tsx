'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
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

/** Create / edit dialog. Mount it only while open so its fields reset on every open. */
export function ProjectFormDialog({
    mode,
    initial,
    pending,
    onSubmit,
    onClose,
}: {
    mode: 'create' | 'edit'
    initial: ProjectFormValues
    pending: boolean
    onSubmit: (values: ProjectFormValues) => void
    onClose: () => void
}) {
    const [name, setName] = useState(initial.name)
    const [description, setDescription] = useState(initial.description)
    const [touched, setTouched] = useState(false)
    const error = touched ? validateProjectName(name) : null
    const creating = mode === 'create'

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent>
                <form
                    noValidate
                    onSubmit={(event) => {
                        event.preventDefault()
                        setTouched(true)
                        if (validateProjectName(name) === null)
                            onSubmit({
                                name: name.trim(),
                                description: description.trim(),
                            })
                    }}
                    className="space-y-4"
                >
                    <DialogHeader>
                        <DialogTitle>
                            {creating ? 'New project' : 'Edit project'}
                        </DialogTitle>
                        <DialogDescription>
                            {creating
                                ? 'A project groups the services, environments and domains of one product. You add services after it is created.'
                                : 'Rename the project or change its description. Services and deployments are not affected.'}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor="project-name">Name</Label>
                        <Input
                            id="project-name"
                            value={name}
                            autoFocus
                            placeholder="my-product"
                            aria-invalid={error !== null}
                            aria-describedby={
                                error ? 'project-name-error' : undefined
                            }
                            onChange={(event) => {
                                setName(event.target.value)
                            }}
                            onBlur={() => {
                                setTouched(true)
                            }}
                        />
                        {error ? (
                            <p
                                id="project-name-error"
                                role="alert"
                                className="text-destructive text-sm"
                            >
                                {error}
                            </p>
                        ) : null}
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="project-description">
                            Description{' '}
                            <span className="text-muted-foreground font-normal">
                                (optional)
                            </span>
                        </Label>
                        <Input
                            id="project-description"
                            value={description}
                            placeholder="What this project is for"
                            onChange={(event) => {
                                setDescription(event.target.value)
                            }}
                        />
                    </div>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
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
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

export function DeleteProjectDialog({
    name,
    counts,
    canDelete,
    pending,
    onConfirm,
    onClose,
}: {
    name: string
    /** The server `_count` of the same project row — the blast radius, not a window. */
    counts: { services: number; environments: number }
    /** Deleting a project is the owner's alone; anyone else gets a refusal, not a confirm. */
    canDelete: boolean
    pending: boolean
    onConfirm: () => void
    onClose: () => void
}) {
    const [typed, setTyped] = useState('')
    const matches = typed.trim() === name
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Delete project “{name}”?</DialogTitle>
                    <DialogDescription>
                        {canDelete ? (
                            <>
                                This permanently deletes the project with its{' '}
                                {projectDeleteScope(counts)}, every domain and
                                every deployment record under it. Running
                                containers are stopped. This cannot be undone.
                            </>
                        ) : (
                            <>
                                Only the project owner can delete a project.
                                This one has {projectDeleteScope(counts)} and
                                belongs to another member — ask them to delete it
                                or to transfer ownership first.
                            </>
                        )}
                    </DialogDescription>
                </DialogHeader>
                {canDelete ? (
                    <>
                        <div className="space-y-2">
                            <Label htmlFor="project-delete-confirm">
                                Type{' '}
                                <span className="font-mono font-semibold">
                                    {name}
                                </span>{' '}
                                to confirm
                            </Label>
                            <Input
                                id="project-delete-confirm"
                                value={typed}
                                onChange={(event) => {
                                    setTyped(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </div>
                        <DialogFooter>
                            <Button variant="outline" onClick={onClose}>
                                Cancel
                            </Button>
                            <Button
                                variant="destructive"
                                disabled={!matches || pending}
                                onClick={onConfirm}
                            >
                                {pending ? 'Deleting…' : 'Delete project'}
                            </Button>
                        </DialogFooter>
                    </>
                ) : (
                    <DialogFooter>
                        <Button variant="outline" onClick={onClose}>
                            Close
                        </Button>
                    </DialogFooter>
                )}
            </DialogContent>
        </Dialog>
    )
}
