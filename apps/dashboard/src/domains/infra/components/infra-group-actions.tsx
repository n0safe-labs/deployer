'use client'

import { useEffect, useState } from 'react'

import {
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    deleteGroup,
    deleteGroupProblem,
    renameGroup,
    renameGroupProblem,
} from '@/domains/tree/core/state'
import { useTree } from '@/domains/tree/core/store'
import type { TreeState } from '@/domains/tree/core/types'

import type { SelectedTreeTarget } from '../core/selection'

/**
 * Persisted actions on a group selected in the graph. Rename and delete write the whole tree
 * through `groups.save`; the existing New group and Add service sheets own creation.
 */
export function InfraGroupActions({
    state,
    target,
    onSelect,
    onAddGroup,
    onAddService,
}: {
    state: TreeState
    target: Extract<SelectedTreeTarget, { kind: 'group' }>
    onSelect: (id: string | null) => void
    onAddGroup: (groupId: string) => void
    onAddService: (groupId: string) => void
}) {
    const { applyPersisted } = useTree()
    const group = target.group
    const [renaming, setRenaming] = useState(false)
    const [name, setName] = useState(group.name)
    const [fieldError, setFieldError] = useState<string | null>(null)
    const [actionError, setActionError] = useState<string | null>(null)
    const [deleteError, setDeleteError] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const [deleting, setDeleting] = useState(false)

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the rename form resets when the selected group changes
        setName(group.name)
        setRenaming(false)
        setFieldError(null)
        setActionError(null)
        setDeleteError(null)
    }, [group.id, group.name])

    const renameProblem = renameGroupProblem(state, group.id, group.name)
    const deleteProblem = deleteGroupProblem(state, group.id)
    const editable = !group.reserved
    const deletable = group.parentId !== null && !group.reserved

    const submitRename = async () => {
        const problem = renameGroupProblem(state, group.id, name)
        if (problem !== null) {
            setFieldError(problem)
            return
        }
        setPending(true)
        setActionError(null)
        try {
            await applyPersisted(
                (current) => renameGroup(current, group.id, name),
                `Renamed group to ${name.trim()}`
            )
            setRenaming(false)
            onSelect(null)
        } catch (error) {
            setActionError(errorMessage(error))
        } finally {
            setPending(false)
        }
    }

    const submitDelete = async () => {
        setDeleteError(null)
        try {
            await applyPersisted(
                (current) => deleteGroup(current, group.id),
                `Deleted group ${group.name}`
            )
            onSelect(null)
        } catch (error) {
            setDeleteError(errorMessage(error))
            throw error
        }
    }

    if (!editable) return null

    return (
        <section
            aria-label={`Actions for ${group.name}`}
            className="flex flex-col gap-2"
        >
            <div className="flex flex-wrap gap-2">
                <Button
                    size="sm"
                    onClick={() => {
                        onAddService(group.id)
                    }}
                >
                    Add service
                </Button>
                <Button
                    size="sm"
                    variant="quiet"
                    onClick={() => {
                        onAddGroup(group.id)
                    }}
                >
                    New group
                </Button>
                {renameProblem === null ? (
                    <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                            setName(group.name)
                            setFieldError(null)
                            setActionError(null)
                            setRenaming(true)
                        }}
                    >
                        Rename
                    </Button>
                ) : null}
                {deletable ? (
                    <Button
                        size="sm"
                        variant="danger"
                        disabled={deleteProblem !== null}
                        onClick={() => {
                            setDeleting(true)
                        }}
                    >
                        Delete
                    </Button>
                ) : null}
            </div>

            {deletable && deleteProblem !== null ? (
                <p className="text-muted-foreground text-xs">{deleteProblem}</p>
            ) : null}

            {renaming ? (
                <form
                    className="border-border flex flex-col gap-2 rounded-lg border p-3"
                    onSubmit={(event) => {
                        event.preventDefault()
                        void submitRename()
                    }}
                >
                    <Field
                        label="Group name"
                        error={fieldError ?? undefined}
                        required
                    >
                        <TextInput
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                                setFieldError(null)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                    <div className="flex gap-2">
                        <Button type="submit" size="sm" loading={pending}>
                            Save name
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="quiet"
                            disabled={pending}
                            onClick={() => {
                                setRenaming(false)
                                setName(group.name)
                                setFieldError(null)
                                setActionError(null)
                            }}
                        >
                            Cancel
                        </Button>
                    </div>
                </form>
            ) : null}

            {actionError !== null ? (
                <InlineAlert tone="danger" title="The group did not change">
                    {actionError}
                </InlineAlert>
            ) : null}

            <ConfirmDialog
                open={deleting}
                onOpenChange={(open) => {
                    setDeleting(open)
                    if (!open) setDeleteError(null)
                }}
                title={`Delete group ${group.name}?`}
                consequence="The group, its settings and environments are removed. This cannot be undone."
                confirmLabel="Delete group"
                onConfirm={submitDelete}
            >
                {deleteError !== null ? (
                    <InlineAlert
                        tone="danger"
                        title="The group was not deleted"
                    >
                        {deleteError}
                    </InlineAlert>
                ) : null}
            </ConfirmDialog>
        </section>
    )
}
