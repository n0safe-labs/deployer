'use client'

import { Bookmark, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'

import {
    Button,
    Field,
    FormSheet,
    IconButton,
    notify,
    Popover,
    PopoverClose,
    PopoverContent,
    PopoverTrigger,
    rules,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    parseSavedLogViews,
    upsertLogView,
    type SavedLogView,
} from '@/domains/logs/model'

const STORAGE_KEY = 'deployer.dashboard.logs.views'

function readViews(): SavedLogView[] {
    try {
        return parseSavedLogViews(window.localStorage.getItem(STORAGE_KEY))
    } catch {
        return []
    }
}

/** Returns false when the browser refused to store (private window, storage blocked). */
function writeViews(views: readonly SavedLogView[]): boolean {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(views))
        return true
    } catch {
        return false
    }
}

/**
 * Saved views of the log explorer: a name for the search, filters and window on screen.
 * They live in this browser only (localStorage), so they are a convenience, not shared.
 */
export function SavedLogViews({
    current,
    onApply,
}: {
    /** What is on screen now: what "Save current view" stores. */
    current: Omit<SavedLogView, 'name'>
    onApply: (view: SavedLogView) => void
}) {
    const [views, setViews] = useState<SavedLogView[]>([])
    const [saving, setSaving] = useState(false)

    // Read after mount: the server render and the first client render must agree.
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- saved views live in localStorage and are read after mount
        setViews(readViews())
    }, [])

    const form = useFormState({
        initial: { name: '' },
        rules: {
            name: [
                rules.required('Enter a name for this view'),
                rules.maxLength(60),
            ],
        },
    })

    function persist(next: SavedLogView[]) {
        setViews(next)
        if (!writeViews(next)) {
            notify.failure(
                'Save view',
                'This browser blocked storage, so the view lasts until you reload.'
            )
        }
    }

    return (
        <>
            <Popover>
                <PopoverTrigger asChild>
                    <Button
                        variant="secondary"
                        iconStart={<Bookmark aria-hidden className="size-4" />}
                    >
                        Views
                        {views.length > 0 ? ` (${String(views.length)})` : ''}
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-80">
                    {views.length === 0 ? (
                        <p className="text-muted-foreground mb-3">
                            No saved view yet. Set the search, filters and
                            window you want, then save them under a name.
                        </p>
                    ) : (
                        <ul className="mb-3 space-y-1" aria-label="Saved views">
                            {views.map((view) => (
                                <li
                                    key={view.name}
                                    className="flex items-center gap-1"
                                >
                                    <PopoverClose asChild>
                                        <Button
                                            variant="quiet"
                                            className="min-w-0 flex-1 justify-start"
                                            onClick={() => {
                                                onApply(view)
                                            }}
                                        >
                                            <span className="truncate">
                                                {view.name}
                                            </span>
                                        </Button>
                                    </PopoverClose>
                                    <IconButton
                                        aria-label={`Delete view ${view.name}`}
                                        variant="quiet"
                                        size="sm"
                                        onClick={() => {
                                            persist(
                                                views.filter(
                                                    (entry) =>
                                                        entry.name !== view.name
                                                )
                                            )
                                        }}
                                    >
                                        <Trash2
                                            aria-hidden
                                            className="size-4"
                                        />
                                    </IconButton>
                                </li>
                            ))}
                        </ul>
                    )}
                    <PopoverClose asChild>
                        <Button
                            className="w-full"
                            onClick={() => {
                                setSaving(true)
                            }}
                        >
                            Save current view
                        </Button>
                    </PopoverClose>
                </PopoverContent>
            </Popover>

            <FormSheet
                open={saving}
                onOpenChange={(next) => {
                    if (!next) form.reset()
                    setSaving(next)
                }}
                title="Save this view"
                description="Stores the search, filters and window in this browser."
                submitLabel="Save view"
                size="sm"
                onSubmit={form.submit((values) => {
                    persist(
                        upsertLogView(views, {
                            ...current,
                            name: values.name,
                        })
                    )
                    notify.success(`View ${values.name.trim()} saved`)
                    form.reset()
                    setSaving(false)
                })}
            >
                <Field
                    label="Name"
                    hint="Saving under an existing name replaces that view."
                    error={form.error('name')}
                    required
                >
                    <TextInput {...form.bind('name')} autoComplete="off" />
                </Field>
            </FormSheet>
        </>
    )
}
