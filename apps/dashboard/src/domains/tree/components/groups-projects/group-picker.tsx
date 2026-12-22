'use client'

import { ChevronsUpDown, Folder, FolderOpen, Check } from 'lucide-react'
import { useId, useMemo, useRef, useState } from 'react'

import {
    cn,
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@deployer/ui/dashboard'

import { depthOf, descendantGroups, pathOfGroup } from '../../core/path'
import { useTree } from '../../core/store'

interface Entry {
    id: string
    name: string
    path: string
    depth: number
    project: boolean
}

/**
 * Choose a group by its path: a searchable list, indented by depth, each option showing the
 * folder, the name and the full path. `exclude` hides those groups and everything below them
 * (moving a group under itself makes no sense). Reserved groups are hidden unless `allowReserved`.
 */
export function GroupPicker({
    value,
    onChange,
    exclude,
    id,
    allowReserved = false,
    disabled,
    'aria-label': ariaLabel,
}: {
    value: string
    onChange: (groupId: string) => void
    exclude?: string[]
    id?: string
    allowReserved?: boolean
    disabled?: boolean
    'aria-label'?: string
}) {
    const { state } = useTree()
    const listId = useId()
    const searchRef = useRef<HTMLInputElement>(null)
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const [active, setActive] = useState(0)
    const excluded = exclude === undefined ? '' : exclude.join('|')

    const entries = useMemo<Entry[]>(() => {
        const hidden = new Set<string>()
        for (const groupId of excluded === '' ? [] : excluded.split('|')) {
            hidden.add(groupId)
            for (const below of descendantGroups(state, groupId))
                hidden.add(below.id)
        }
        return state.groups
            .filter(
                (group) =>
                    !hidden.has(group.id) && (allowReserved || !group.reserved)
            )
            .map((group) => ({
                id: group.id,
                name: group.name,
                path: pathOfGroup(state, group.id),
                depth: depthOf(state, group.id),
                project: group.projectId !== null,
            }))
            .sort((a, b) => a.path.localeCompare(b.path))
    }, [state, excluded, allowReserved])

    const needle = query.trim().toLowerCase()
    const shown =
        needle === ''
            ? entries
            : entries.filter(
                  (entry) =>
                      entry.path.toLowerCase().includes(needle) ||
                      entry.name.toLowerCase().includes(needle)
              )
    const current = entries.find((entry) => entry.id === value)
    const safeActive = Math.min(active, Math.max(shown.length - 1, 0))

    function pick(entry: Entry) {
        onChange(entry.id)
        setOpen(false)
    }

    return (
        <Popover
            open={open}
            onOpenChange={(next) => {
                setOpen(next)
                if (next) {
                    setQuery('')
                    setActive(
                        Math.max(
                            0,
                            entries.findIndex((entry) => entry.id === value)
                        )
                    )
                }
            }}
        >
            <PopoverTrigger asChild>
                <button
                    type="button"
                    id={id}
                    disabled={disabled}
                    aria-label={ariaLabel}
                    aria-haspopup="listbox"
                    aria-expanded={open}
                    className="border-input bg-card hover:bg-muted flex min-h-9 w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-sm disabled:opacity-50"
                >
                    <Folder
                        aria-hidden
                        className="text-muted-foreground size-4 shrink-0"
                    />
                    {current === undefined ? (
                        <span className="text-muted-foreground min-w-0 flex-1 truncate">
                            Choose a group
                        </span>
                    ) : (
                        <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">
                                {current.name}
                            </span>
                            <span className="text-muted-foreground block truncate font-mono text-xs">
                                {current.path}
                            </span>
                        </span>
                    )}
                    <ChevronsUpDown
                        aria-hidden
                        className="text-muted-foreground size-4 shrink-0"
                    />
                </button>
            </PopoverTrigger>
            <PopoverContent
                className="w-[min(28rem,calc(100vw-1rem))] p-2"
                onOpenAutoFocus={(event) => {
                    event.preventDefault()
                    searchRef.current?.focus()
                }}
            >
                <input
                    ref={searchRef}
                    type="text"
                    role="combobox"
                    aria-label="Search groups"
                    aria-expanded
                    aria-controls={listId}
                    aria-activedescendant={
                        shown[safeActive] === undefined
                            ? undefined
                            : `${listId}-${String(safeActive)}`
                    }
                    autoComplete="off"
                    placeholder="Search by name or path"
                    value={query}
                    onChange={(event) => {
                        setQuery(event.target.value)
                        setActive(0)
                    }}
                    onKeyDown={(event) => {
                        if (event.key === 'ArrowDown') {
                            event.preventDefault()
                            setActive(
                                Math.max(
                                    Math.min(safeActive + 1, shown.length - 1),
                                    0
                                )
                            )
                        } else if (event.key === 'ArrowUp') {
                            event.preventDefault()
                            setActive(Math.max(safeActive - 1, 0))
                        } else if (event.key === 'Enter') {
                            event.preventDefault()
                            const entry = shown[safeActive]
                            if (entry !== undefined) pick(entry)
                        }
                    }}
                    className="border-input bg-card mb-2 h-9 w-full rounded-lg border px-3 text-sm"
                />
                <ul
                    id={listId}
                    role="listbox"
                    aria-label="Groups"
                    className="max-h-64 overflow-y-auto"
                >
                    {shown.length === 0 ? (
                        <li className="text-muted-foreground px-2 py-3 text-sm">
                            No group matches this search.
                        </li>
                    ) : null}
                    {shown.map((entry, index) => (
                        <li
                            key={entry.id}
                            id={`${listId}-${String(index)}`}
                            role="option"
                            aria-selected={entry.id === value}
                            onClick={() => {
                                pick(entry)
                            }}
                            onMouseMove={() => {
                                setActive(index)
                            }}
                            className={cn(
                                'flex cursor-default items-center gap-2 rounded-md py-1.5 pr-2 text-sm',
                                index === safeActive && 'bg-muted'
                            )}
                            style={{
                                paddingLeft: `${String(0.5 + Math.min(entry.depth - 1, 6) * 0.75)}rem`,
                            }}
                        >
                            {entry.id === value ? (
                                <FolderOpen
                                    aria-hidden
                                    className="text-primary size-4 shrink-0"
                                />
                            ) : (
                                <Folder
                                    aria-hidden
                                    className="text-muted-foreground size-4 shrink-0"
                                />
                            )}
                            <span className="min-w-0 flex-1">
                                <span className="block truncate">
                                    {entry.name}
                                    {entry.project ? (
                                        <span className="text-muted-foreground">
                                            {' '}
                                            (project)
                                        </span>
                                    ) : null}
                                </span>
                                <span className="text-muted-foreground block truncate font-mono text-xs">
                                    {entry.path}
                                </span>
                            </span>
                            {entry.id === value ? (
                                <Check
                                    aria-label="Selected"
                                    className="size-4 shrink-0"
                                />
                            ) : null}
                        </li>
                    ))}
                </ul>
            </PopoverContent>
        </Popover>
    )
}
