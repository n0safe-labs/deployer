'use client'

import { Box, Folder, FolderPlus, Users } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import {
    Badge,
    cn,
    Field,
    FormSheet,
    InlineAlert,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import { visibleEnvironments } from '../../environments/environments'
import { pathOfGroup, rootGroup, slugOf } from '../../core/path'
import {
    createGroup,
    createGroupProblem,
    declareEnvironment,
    setSetting,
} from '../../core/state'
import { useTree } from '../../core/store'
import { ROOT_ID, type TreeState } from '../../core/types'

import { GroupPicker } from './group-picker'

type PresetId = 'product' | 'team' | 'plain'

interface Preset {
    id: PresetId
    title: string
    icon: ReactNode
    description: string
    sets: string
}

const PRESETS: readonly Preset[] = [
    {
        id: 'product',
        title: 'Product',
        icon: <Box aria-hidden className="size-4" />,
        description: 'The usual starting point for something you ship.',
        sets: 'Sets once: approval for production releases, tier standard. Uses the environments of the group above, and adds production only if there are none.',
    },
    {
        id: 'team',
        title: 'Team',
        icon: <Users aria-hidden className="size-4" />,
        description: 'A place for one team to keep its products together.',
        sets: 'Sets once: tier standard. Uses the environments of the group above.',
    },
    {
        id: 'plain',
        title: 'Plain group',
        icon: <Folder aria-hidden className="size-4" />,
        description: 'Only a name and a place in the tree.',
        sets: 'Sets nothing. Add settings whenever you need them.',
    },
]

/**
 * Create the group, then write the plain settings and environments the chosen preset promises, in
 * one state change. A preset is a one-time starting point: nothing remembers it afterwards.
 */
function withPreset(
    current: TreeState,
    parent: string,
    name: string,
    description: string,
    preset: PresetId
): TreeState {
    let next = createGroup(current, parent, name, description)
    if (preset === 'plain' || next === current) return next
    const slug = slugOf(name)
    const made = next.groups.find(
        (group) => group.parentId === parent && group.slug === slug
    )
    if (made === undefined) return next
    if (preset === 'product') {
        // Production only, and only when the group sees no environment already: it normally
        // uses the ones above. Staging and the rest are added by hand, never preset.
        if (visibleEnvironments(next, made.id).length === 0) {
            next = declareEnvironment(next, made.id, {
                name: 'production',
                kind: 'production',
                tier: 'production',
                order: 0,
            })
        }
        next = setSetting(next, made.id, 'releases.approvals', true, {
            enforced: false,
            envKind: 'production',
        })
    }
    next = setSetting(next, made.id, 'ownership.tier', 'standard')
    return next
}

/**
 * Create a group inside another group. The platform stores the whole tree, so what is created
 * here is shared with everyone who can open it. `preset` chooses what the sheet starts from.
 * `onCreated` gets the new path and where to land: the Settings tab for a product (to see its
 * environments), the contents otherwise.
 */
export function NewGroupSheet({
    open,
    onOpenChange,
    parentId,
    onCreated,
    preset: initialPreset,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    parentId?: string
    onCreated?: (path: string, landing: 'settings' | 'contents') => void
    preset?: PresetId
}) {
    const { state, apply } = useTree()
    const rootId = rootGroup(state)?.id ?? ROOT_ID
    const initialParent = parentId ?? rootId
    const [parent, setParent] = useState(initialParent)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [preset, setPreset] = useState<PresetId>(initialPreset ?? 'product')
    const [changing, setChanging] = useState(false)
    const [touched, setTouched] = useState(false)

    useEffect(() => {
        if (open) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- the form resets when the sheet opens
            setParent(initialParent)
            setName('')
            setDescription('')
            setPreset(initialPreset ?? 'product')
            setChanging(false)
            setTouched(false)
        }
    }, [open, initialParent, initialPreset])

    const problem = createGroupProblem(state, parent, name)
    const slug = slugOf(name)
    const parentPath = pathOfGroup(state, parent)
    const showProblem = touched || name !== ''

    function submit() {
        setTouched(true)
        if (problem !== null) return
        apply(
            (current) =>
                withPreset(current, parent, name, description.trim(), preset),
            `Created group ${name.trim()}`
        )
        onOpenChange(false)
        onCreated?.(
            `${parentPath}/${slug}`,
            preset === 'product' ? 'settings' : 'contents'
        )
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title="New group"
            description="A group holds services and other groups. Settings you give it apply to everything inside."
            submitLabel="Create group"
            submitDisabled={name !== '' && problem !== null}
            onSubmit={(event) => {
                event.preventDefault()
                submit()
            }}
        >
            <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Start from</legend>
                <p className="text-muted-foreground mb-2 text-sm">
                    Sets a few settings once. You can change every one of them
                    afterwards on the group&apos;s Settings tab.
                </p>
                {PRESETS.map((entry) => (
                    <label
                        key={entry.id}
                        className={cn(
                            'border-border bg-card flex cursor-pointer items-start gap-3 rounded-lg border p-3',
                            'has-[:checked]:border-primary has-[:checked]:bg-live-soft has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-2'
                        )}
                    >
                        <input
                            type="radio"
                            name="group-preset"
                            value={entry.id}
                            checked={preset === entry.id}
                            onChange={() => {
                                setPreset(entry.id)
                            }}
                            className="sr-only"
                        />
                        <span className="text-muted-foreground mt-0.5">
                            {entry.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2 font-medium">
                                {entry.title}
                                {preset === entry.id ? (
                                    <Badge>Selected</Badge>
                                ) : null}
                            </span>
                            <span className="text-muted-foreground block text-sm">
                                {entry.description}
                            </span>
                            <span className="text-muted-foreground mt-1 block text-xs">
                                {entry.sets}
                            </span>
                        </span>
                    </label>
                ))}
            </fieldset>

            <Field
                label="Name"
                error={showProblem ? (problem ?? undefined) : undefined}
                required
            >
                <TextInput
                    value={name}
                    onChange={(event) => {
                        setName(event.target.value)
                    }}
                    autoComplete="off"
                    placeholder="Storefront"
                />
            </Field>
            <div
                className="border-border bg-muted space-y-1 rounded-lg border px-3 py-2 text-sm"
                aria-live="polite"
            >
                <p className="text-muted-foreground text-xs">Its address</p>
                <p className="font-mono break-all">
                    {parentPath}/
                    {slug === '' ? (
                        <span className="text-muted-foreground">name</span>
                    ) : (
                        slug
                    )}
                </p>
            </div>

            <div className="space-y-2">
                <div className="border-border flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm">
                    <FolderPlus
                        aria-hidden
                        className="text-muted-foreground size-4 shrink-0"
                    />
                    <span>
                        Inside <span className="font-mono">{parentPath}</span>
                    </span>
                    <button
                        type="button"
                        aria-expanded={changing}
                        className="text-primary ml-auto font-medium hover:underline"
                        onClick={() => {
                            setChanging((now) => !now)
                        }}
                    >
                        {changing ? 'Done' : 'Change'}
                    </button>
                </div>
                {changing ? (
                    <GroupPicker
                        value={parent}
                        onChange={setParent}
                        aria-label="Parent group"
                    />
                ) : null}
            </div>

            <Field label="Description" optional>
                <Textarea
                    value={description}
                    onChange={(event) => {
                        setDescription(event.target.value)
                    }}
                />
            </Field>
            {parent === rootId ? (
                <InlineAlert tone="info">
                    Groups are saved on the platform, so everyone who can open
                    the tree sees this one. A real project appears as its own
                    group.
                </InlineAlert>
            ) : null}
        </FormSheet>
    )
}
