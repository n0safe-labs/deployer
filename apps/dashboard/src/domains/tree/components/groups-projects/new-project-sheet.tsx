'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import {
    errorMessage,
    Field,
    FormSheet,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import { Groups } from '@/routes'

import { treeEndpoints } from '../../endpoints'
import { groupHref } from '../path-crumbs'
import { pathOfGroup } from '../../core/path'
import { fromView, treeStore } from '../../core/store'
import { useCreateProject } from '../../hooks/use-create-project'

/**
 * Create a real project. The project service creates the group that carries its id on the
 * next tree sync (`GroupRepository.sync`); the console must NOT send that group through
 * `groups/apply`, which rejects a new group with a project id. This sheet therefore waits
 * for the synced tree and navigates to the group the project already owns.
 */
export function NewProjectSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const router = useRouter()
    const queryClient = useQueryClient()
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')

    const create = useCreateProject((project) => {
        void (async () => {
            try {
                const saved = await treeEndpoints.groupsTree.call({})
                queryClient.setQueryData(
                    treeEndpoints.groupsTree.queryOptions({ input: {} })
                        .queryKey,
                    saved
                )
                const tree = fromView(saved, treeStore().get())
                treeStore().set(tree)
                const group = tree.groups.find(
                    (entry) => entry.projectId === project.id
                )
                setName('')
                setDescription('')
                onOpenChange(false)
                router.push(
                    group === undefined
                        ? Groups()
                        : groupHref(pathOfGroup(tree, group.id))
                )
            } catch {
                // The project exists; opening Groups lets the normal tree sync find it.
                onOpenChange(false)
                router.push(Groups())
            }
        })()
    })

    const problem = name.trim() === '' ? 'Enter a project name.' : null

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    setName('')
                    setDescription('')
                }
                onOpenChange(next)
            }}
            title="New project"
            description="A project is the real account behind a group: services created under it are stored by the platform, not only in this browser."
            submitLabel="Create project"
            pending={create.pending}
            submitDisabled={problem !== null}
            onSubmit={(event) => {
                event.preventDefault()
                if (problem !== null) return
                create.mutate({
                    name: name.trim(),
                    ...(description.trim() === ''
                        ? {}
                        : { description: description.trim() }),
                })
            }}
            error={create.error ? errorMessage(create.error) : undefined}
        >
            <div className="space-y-4">
                <Field
                    label="Project name"
                    error={problem ?? undefined}
                    required
                >
                    <TextInput
                        value={name}
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                        autoComplete="off"
                    />
                </Field>
                <Field label="Description" optional>
                    <Textarea
                        value={description}
                        onChange={(event) => {
                            setDescription(event.target.value)
                        }}
                        rows={2}
                    />
                </Field>
            </div>
        </FormSheet>
    )
}
