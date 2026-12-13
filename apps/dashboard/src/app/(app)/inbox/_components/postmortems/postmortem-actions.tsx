'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'

import type {
    InboxPostmortem,
    InboxPostmortemAction,
} from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    MonoId,
    Panel,
    rules,
    Select,
    StatusMark,
    Textarea,
    TextInput,
    Time,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    actionStatusMark,
    canEditActions,
    priorityWord,
} from './postmortem-model'
import {
    useCreatePostmortemAction,
    useDeletePostmortemAction,
    useUpdatePostmortemAction,
} from './postmortem-hooks'

const TITLE_MAX = 200
const DESCRIPTION_MAX = 4000
const OWNER_MAX = 200

const PRIORITIES = [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'urgent', label: 'Urgent' },
] as const

const STATUSES = [
    { value: 'open', label: 'Open' },
    { value: 'in_progress', label: 'In progress' },
    { value: 'done', label: 'Done' },
    { value: 'cancelled', label: 'Cancelled' },
] as const

interface ActionValues {
    title: string
    description: string
    ownerLabel: string
    priority: string
    status: string
    dueAt: string
}

/** A date input's value is a calendar day; the API stores an instant. */
function dueAtOf(value: string): string | null {
    if (value.trim() === '') return null
    const date = new Date(`${value.trim()}T00:00:00.000Z`)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function dueDateOf(value: string | null): string {
    return value === null ? '' : value.slice(0, 10)
}

function valuesOf(action: InboxPostmortemAction): ActionValues {
    return {
        title: action.title,
        description: action.description ?? '',
        ownerLabel: action.ownerLabel ?? '',
        priority: action.priority,
        status: action.status,
        dueAt: dueDateOf(action.dueAt),
    }
}

/**
 * The follow-ups the postmortem commits to.
 *
 * Completion is an explicit status move: the server sets `completedAt` when the item
 * becomes `done` and clears it when it is reopened. Deleting is a confirm, and the
 * whole panel becomes read-only once the document is published.
 */
export function PostmortemActions({
    incidentId,
    document,
}: {
    incidentId: string
    document: InboxPostmortem
}) {
    const create = useCreatePostmortemAction()
    const update = useUpdatePostmortemAction()
    const remove = useDeletePostmortemAction()
    const editable = canEditActions(document.status)
    const [addOpen, setAddOpen] = useState(false)
    const [editing, setEditing] = useState<InboxPostmortemAction | null>(null)
    const [deleting, setDeleting] = useState<InboxPostmortemAction | null>(null)

    const addForm = useFormState({
        initial: {
            title: '',
            description: '',
            ownerLabel: '',
            priority: 'medium',
            dueAt: '',
        },
        rules: {
            title: [
                rules.required('Enter the follow-up'),
                rules.maxLength(
                    TITLE_MAX,
                    `Keep the title under ${String(TITLE_MAX)} characters`
                ),
            ],
            description: [
                rules.maxLength(
                    DESCRIPTION_MAX,
                    `Keep the description under ${String(DESCRIPTION_MAX)} characters`
                ),
            ],
            ownerLabel: [
                rules.maxLength(
                    OWNER_MAX,
                    `Keep the owner under ${String(OWNER_MAX)} characters`
                ),
            ],
        },
    })

    const editForm = useFormState({
        initial: {
            title: '',
            description: '',
            ownerLabel: '',
            priority: 'medium',
            status: 'open',
            dueAt: '',
        } satisfies ActionValues,
        rules: {
            title: [
                rules.required('Enter the follow-up'),
                rules.maxLength(
                    TITLE_MAX,
                    `Keep the title under ${String(TITLE_MAX)} characters`
                ),
            ],
            description: [
                rules.maxLength(
                    DESCRIPTION_MAX,
                    `Keep the description under ${String(DESCRIPTION_MAX)} characters`
                ),
            ],
            ownerLabel: [
                rules.maxLength(
                    OWNER_MAX,
                    `Keep the owner under ${String(OWNER_MAX)} characters`
                ),
            ],
        },
    })

    const openEdit = (action: InboxPostmortemAction) => {
        editForm.reset(valuesOf(action))
        setEditing(action)
    }

    const setStatus = (
        action: InboxPostmortemAction,
        status: 'open' | 'done'
    ) => {
        update.mutate({
            incidentId,
            actionId: action.id,
            body: { status },
        })
    }

    return (
        <>
            <Panel
                title="Action items"
                meta={
                    document.actions.length === 0
                        ? 'None yet'
                        : `${String(document.actions.length)} total`
                }
                description="Owners, priorities and due dates. Completing an item records when it was done."
                actions={
                    editable ? (
                        <Button
                            variant="secondary"
                            onClick={() => {
                                addForm.reset()
                                setAddOpen(true)
                            }}
                        >
                            <Plus aria-hidden />
                            Add action item
                        </Button>
                    ) : undefined
                }
            >
                <DataTable
                    caption="Postmortem action items"
                    rows={document.actions}
                    getRowId={(row) => row.id}
                    maxHeight="none"
                    columns={[
                        {
                            id: 'title',
                            header: 'Follow-up',
                            primary: true,
                            cell: (row) => row.title,
                        },
                        {
                            id: 'owner',
                            header: 'Owner',
                            hideBelow: 'md',
                            cell: (row) =>
                                row.ownerLabel ??
                                (row.ownerUserId === null ? (
                                    <span className="text-muted-foreground">
                                        Unassigned
                                    </span>
                                ) : (
                                    <MonoId value={row.ownerUserId} short />
                                )),
                        },
                        {
                            id: 'priority',
                            header: 'Priority',
                            hideBelow: 'lg',
                            cell: (row) => priorityWord(row.priority),
                        },
                        {
                            id: 'status',
                            header: 'Status',
                            cell: (row) => (
                                <StatusMark {...actionStatusMark(row.status)} />
                            ),
                        },
                        {
                            id: 'due',
                            header: 'Due',
                            align: 'end',
                            hideBelow: 'lg',
                            cell: (row) =>
                                row.dueAt === null ? (
                                    '—'
                                ) : (
                                    <Time value={row.dueAt} />
                                ),
                        },
                        {
                            id: 'completed',
                            header: 'Completed',
                            align: 'end',
                            hideBelow: 'md',
                            cell: (row) =>
                                row.completedAt === null ? (
                                    '—'
                                ) : (
                                    <Time value={row.completedAt} />
                                ),
                        },
                    ]}
                    rowActions={
                        editable
                            ? (row) => [
                                  {
                                      label: 'Edit action item',
                                      onSelect: () => {
                                          openEdit(row)
                                      },
                                  },
                                  row.status === 'done'
                                      ? {
                                            label: 'Reopen',
                                            onSelect: () => {
                                                setStatus(row, 'open')
                                            },
                                        }
                                      : {
                                            label: 'Mark done',
                                            onSelect: () => {
                                                setStatus(row, 'done')
                                            },
                                        },
                                  {
                                      label: 'Delete action item',
                                      tone: 'danger' as const,
                                      onSelect: () => {
                                          setDeleting(row)
                                      },
                                  },
                              ]
                            : undefined
                    }
                    rowActionsLabel={(row) => `Actions for ${row.title}`}
                    empty={
                        <EmptyState
                            title="No action items"
                            hint="A postmortem without follow-ups is a story, not a change. Add at least one before approving."
                            action={
                                editable ? (
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            addForm.reset()
                                            setAddOpen(true)
                                        }}
                                    >
                                        Add action item
                                    </Button>
                                ) : undefined
                            }
                        />
                    }
                />
            </Panel>

            <FormSheet
                open={addOpen}
                onOpenChange={(next) => {
                    if (!next) addForm.reset()
                    setAddOpen(next)
                }}
                title="Add action item"
                description="One owner, one priority, one due date."
                submitLabel="Add action item"
                pending={create.pending}
                error={create.error ? errorMessage(create.error) : undefined}
                onSubmit={addForm.submit((values) => {
                    create.mutate(
                        {
                            incidentId,
                            body: {
                                title: values.title.trim(),
                                ...(values.description.trim() === ''
                                    ? {}
                                    : { description: values.description }),
                                ...(values.ownerLabel.trim() === ''
                                    ? {}
                                    : { ownerLabel: values.ownerLabel.trim() }),
                                priority: values.priority as
                                    'low' | 'medium' | 'high' | 'urgent',
                                dueAt: dueAtOf(values.dueAt),
                            },
                        },
                        {
                            onSuccess: () => {
                                addForm.reset()
                                setAddOpen(false)
                            },
                        }
                    )
                })}
            >
                <Field
                    label="Follow-up"
                    error={addForm.error('title')}
                    required
                >
                    <TextInput {...addForm.bind('title')} />
                </Field>
                <Field
                    label="Description"
                    optional
                    error={addForm.error('description')}
                >
                    <Textarea rows={3} {...addForm.bind('description')} />
                </Field>
                <Field
                    label="Owner"
                    optional
                    hint="A person or team, shown as written."
                    error={addForm.error('ownerLabel')}
                >
                    <TextInput {...addForm.bind('ownerLabel')} />
                </Field>
                <Field label="Priority">
                    <Select
                        value={addForm.values.priority}
                        onValueChange={(value) => {
                            addForm.set('priority', value)
                        }}
                        options={[...PRIORITIES]}
                    />
                </Field>
                <Field label="Due date" optional>
                    <TextInput type="date" {...addForm.bind('dueAt')} />
                </Field>
            </FormSheet>

            <FormSheet
                open={editing !== null}
                onOpenChange={(next) => {
                    if (!next) setEditing(null)
                }}
                title="Edit action item"
                submitLabel="Save action item"
                pending={update.pending}
                error={update.error ? errorMessage(update.error) : undefined}
                onSubmit={editForm.submit((values) => {
                    const action = editing
                    if (action === null) return
                    update.mutate(
                        {
                            incidentId,
                            actionId: action.id,
                            body: {
                                title: values.title.trim(),
                                description: values.description,
                                ownerLabel:
                                    values.ownerLabel.trim() === ''
                                        ? null
                                        : values.ownerLabel.trim(),
                                priority: values.priority as
                                    'low' | 'medium' | 'high' | 'urgent',
                                status: values.status as
                                    | 'open'
                                    | 'in_progress'
                                    | 'done'
                                    | 'cancelled',
                                dueAt: dueAtOf(values.dueAt),
                            },
                        },
                        {
                            onSuccess: () => {
                                setEditing(null)
                            },
                        }
                    )
                })}
            >
                <Field
                    label="Follow-up"
                    error={editForm.error('title')}
                    required
                >
                    <TextInput {...editForm.bind('title')} />
                </Field>
                <Field
                    label="Description"
                    optional
                    error={editForm.error('description')}
                >
                    <Textarea rows={3} {...editForm.bind('description')} />
                </Field>
                <Field
                    label="Owner"
                    optional
                    error={editForm.error('ownerLabel')}
                >
                    <TextInput {...editForm.bind('ownerLabel')} />
                </Field>
                <Field label="Priority">
                    <Select
                        value={editForm.values.priority}
                        onValueChange={(value) => {
                            editForm.set('priority', value)
                        }}
                        options={[...PRIORITIES]}
                    />
                </Field>
                <Field label="Status">
                    <Select
                        value={editForm.values.status}
                        onValueChange={(value) => {
                            editForm.set('status', value)
                        }}
                        options={[...STATUSES]}
                    />
                </Field>
                <Field label="Due date" optional>
                    <TextInput type="date" {...editForm.bind('dueAt')} />
                </Field>
            </FormSheet>

            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(next) => {
                    if (!next) setDeleting(null)
                }}
                title={`Delete “${deleting?.title ?? 'this action item'}”?`}
                consequence="The follow-up disappears from the document and the report. Completed work is not recoverable."
                confirmLabel="Delete action item"
                pending={remove.pending}
                onConfirm={async () => {
                    const action = deleting
                    if (action === null) return
                    await remove.mutateAsync({
                        incidentId,
                        actionId: action.id,
                    })
                    setDeleting(null)
                }}
            />
        </>
    )
}
