'use client'

import { Bookmark, Check, Pencil, Trash2, X } from 'lucide-react'
import { useState } from 'react'

import {
    Badge,
    Button,
    Field,
    FormSheet,
    IconButton,
    Popover,
    PopoverClose,
    PopoverContent,
    PopoverTrigger,
    rules,
    SegmentedControl,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { useActiveOrganization } from '@/domains/organizations/hooks'

import {
    useCreateSavedView,
    useDeleteSavedView,
    useSavedViews,
    useUpdateSavedView,
} from '../hooks'
import { staleReason } from '../models'

import type {
    SavedView,
    SavedViewFilters,
    SavedViewScope,
    SavedViewScreen,
} from '@deployer/bff-contracts/modules/saved-views'

/**
 * The filter-bar saved-views control shared by the list screens: a "Views"
 * popover listing the caller's views for this screen (apply, rename, remove)
 * and a "Save view" sheet naming the current URL filter set. Scope options
 * are Myself, Project (when the screen knows a project) and Organization
 * (when the caller has an active organization, read from the organizations
 * context hook; the server still derives the tenant and checks membership).
 *
 * The URL stays the state: saving posts the caller's serialised filter
 * map verbatim, applying hands the stored view back to the screen,
 * which writes its filters to the URL through its own `set` — this
 * control never touches the router. A stale view (the server names
 * keys the screen no longer reads) shows its reason and cannot be
 * applied: half a filter set is worse than none.
 */
export function SavedViewControls({
    screen,
    projectId,
    currentFilters,
    filtersActive,
    onApply,
    allowStaleApply = false,
}: {
    screen: SavedViewScreen
    /** The project the screen is scoped to, when it knows one; enables Project scope. */
    projectId?: string | null
    /** The current URL filter set, serialised to exactly this screen's allowed keys. */
    currentFilters: SavedViewFilters
    /** Whether any filter differs from its default; saving is disabled until one does. */
    filtersActive: boolean
    /** Apply a stored view: the screen writes its filters to the URL. */
    onApply: (view: SavedView) => void
    /**
     * Let a stale view apply the keys the screen still reads while the stale
     * note stays visible. Off by default: lists whose filters cannot be safely
     * mapped keep stale views un-applicable.
     */
    allowStaleApply?: boolean
}) {
    const views = useSavedViews({ screen, projectId: projectId ?? undefined })
    const { active } = useActiveOrganization()
    const items = views.data?.items ?? []
    const [saving, setSaving] = useState(false)
    const [scope, setScope] = useState<SavedViewScope>('user')
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editingName, setEditingName] = useState('')

    const form = useFormState({
        initial: { name: '' },
        rules: {
            name: [
                rules.required('Enter a name for this view'),
                rules.maxLength(120),
            ],
        },
    })

    const create = useCreateSavedView(() => {
        setSaving(false)
        form.reset()
    })
    const update = useUpdateSavedView(() => {
        setEditingId(null)
    })
    const remove = useDeleteSavedView()

    const projectKnown =
        projectId !== undefined && projectId !== null && projectId !== ''
    const organizationKnown = active !== null && active.id !== ''

    const scopeOptions = [
        { value: 'user', label: 'Myself' },
        ...(projectKnown ? [{ value: 'project', label: 'Project' }] : []),
        ...(organizationKnown
            ? [{ value: 'organization', label: 'Organization' }]
            : []),
    ]

    return (
        <>
            <Popover>
                <PopoverTrigger asChild>
                    <Button
                        variant="secondary"
                        iconStart={<Bookmark aria-hidden className="size-4" />}
                    >
                        Views
                        {items.length > 0 ? ` (${String(items.length)})` : ''}
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-80">
                    {views.isPending ? (
                        <p className="text-muted-foreground mb-3">
                            Loading saved views…
                        </p>
                    ) : views.isError ? (
                        <p className="text-muted-foreground mb-3">
                            Saved views could not be read. Close and open this
                            menu to try again.
                        </p>
                    ) : items.length === 0 ? (
                        <p className="text-muted-foreground mb-3">
                            No saved view yet. Set the filters you want, then
                            save them under a name.
                        </p>
                    ) : (
                        <ul className="mb-3 space-y-1" aria-label="Saved views">
                            {items.map((view) => (
                                <li key={view.id} className="space-y-1">
                                    {editingId === view.id ? (
                                        <div className="flex items-center gap-1">
                                            <TextInput
                                                aria-label={`New name for ${view.name}`}
                                                value={editingName}
                                                onChange={(event) => {
                                                    setEditingName(
                                                        event.target.value
                                                    )
                                                }}
                                                autoComplete="off"
                                            />
                                            <IconButton
                                                aria-label={`Save name for ${view.name}`}
                                                variant="quiet"
                                                size="sm"
                                                disabled={
                                                    editingName.trim() === '' ||
                                                    update.pending
                                                }
                                                onClick={() => {
                                                    update.mutate({
                                                        params: { id: view.id },
                                                        body: {
                                                            name: editingName.trim(),
                                                        },
                                                    })
                                                }}
                                            >
                                                <Check
                                                    aria-hidden
                                                    className="size-4"
                                                />
                                            </IconButton>
                                            <IconButton
                                                aria-label="Cancel rename"
                                                variant="quiet"
                                                size="sm"
                                                disabled={update.pending}
                                                onClick={() => {
                                                    setEditingId(null)
                                                }}
                                            >
                                                <X
                                                    aria-hidden
                                                    className="size-4"
                                                />
                                            </IconButton>
                                        </div>
                                    ) : (
                                        <div className="flex items-center gap-1">
                                            <PopoverClose asChild>
                                                <Button
                                                    variant="quiet"
                                                    className="min-w-0 flex-1 justify-start"
                                                    disabled={
                                                        view.stale &&
                                                        !allowStaleApply
                                                    }
                                                    onClick={() => {
                                                        onApply(view)
                                                    }}
                                                >
                                                    <span className="truncate">
                                                        {view.name}
                                                    </span>
                                                    {view.scope !== 'user' ? (
                                                        <span className="text-muted-foreground shrink-0 text-xs">
                                                            {view.scope ===
                                                            'project'
                                                                ? 'Project'
                                                                : 'Organization'}
                                                        </span>
                                                    ) : null}
                                                </Button>
                                            </PopoverClose>
                                            {view.stale ? (
                                                <Badge>Stale</Badge>
                                            ) : null}
                                            <IconButton
                                                aria-label={`Rename view ${view.name}`}
                                                variant="quiet"
                                                size="sm"
                                                onClick={() => {
                                                    setEditingId(view.id)
                                                    setEditingName(view.name)
                                                }}
                                            >
                                                <Pencil
                                                    aria-hidden
                                                    className="size-4"
                                                />
                                            </IconButton>
                                            <IconButton
                                                aria-label={`Remove view ${view.name}`}
                                                variant="quiet"
                                                size="sm"
                                                disabled={remove.pending}
                                                onClick={() => {
                                                    remove.mutate({
                                                        params: { id: view.id },
                                                    })
                                                    if (editingId === view.id) {
                                                        setEditingId(null)
                                                    }
                                                }}
                                            >
                                                <Trash2
                                                    aria-hidden
                                                    className="size-4"
                                                />
                                            </IconButton>
                                        </div>
                                    )}
                                    {view.stale ? (
                                        <p className="text-muted-foreground px-2 text-xs">
                                            {staleReason(view)}
                                        </p>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    )}
                    <Button
                        className="w-full"
                        disabled={!filtersActive}
                        onClick={() => {
                            setScope('user')
                            setSaving(true)
                        }}
                    >
                        Save current view
                    </Button>
                    {!filtersActive ? (
                        <p className="text-muted-foreground mt-2 text-xs">
                            Set a filter first — an unfiltered list has nothing
                            to save.
                        </p>
                    ) : null}
                </PopoverContent>
            </Popover>

            <FormSheet
                open={saving}
                onOpenChange={(next) => {
                    if (!next) {
                        form.reset()
                        setScope('user')
                    }
                    setSaving(next)
                }}
                title="Save this view"
                description="Stores the current filters under a name. Saving under an existing name replaces that view's filters."
                submitLabel="Save view"
                size="sm"
                pending={create.pending}
                onSubmit={form.submit((values) => {
                    create.mutate({
                        name: values.name.trim(),
                        scope,
                        ...(scope === 'project' && projectKnown
                            ? { projectId }
                            : {}),
                        screen,
                        filters: currentFilters,
                    })
                })}
            >
                <Field
                    label="Name"
                    hint="The name this filter set answers to in the Views menu."
                    error={form.error('name')}
                    required
                >
                    <TextInput {...form.bind('name')} autoComplete="off" />
                </Field>
                {projectKnown || organizationKnown ? (
                    <Field
                        label="Who can see it"
                        hint="Myself keeps it on your account. Project shares it with everyone who can read this project. Organization shares it with members of the active organization."
                    >
                        <SegmentedControl
                            aria-label="View scope"
                            value={scope}
                            onValueChange={(next) => {
                                setScope(
                                    next === 'project' && projectKnown
                                        ? 'project'
                                        : next === 'organization' &&
                                            organizationKnown
                                          ? 'organization'
                                          : 'user'
                                )
                            }}
                            options={scopeOptions}
                        />
                    </Field>
                ) : null}
            </FormSheet>
        </>
    )
}
