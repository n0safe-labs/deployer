'use client'

import { Box, Folder, Users } from 'lucide-react'

import { Panel } from '@deployer/ui/dashboard'

import type { ReactNode } from 'react'

export type GroupPreset = 'product' | 'team' | 'plain'

interface StartingPoint {
    id: GroupPreset
    title: string
    icon: ReactNode
    what: string
    gives: string
}

// Mirrors the presets of the New group sheet; the sheet itself offers the same three choices.
const POINTS: readonly StartingPoint[] = [
    {
        id: 'product',
        title: 'Product',
        icon: <Box aria-hidden className="size-4" />,
        what: 'The usual starting point. A project is just a group made this way.',
        gives: 'Uses the environments of the group above (production when there are none), and asks for approval before production releases.',
    },
    {
        id: 'team',
        title: 'Team',
        icon: <Users aria-hidden className="size-4" />,
        what: 'A place for one team to keep its products together.',
        gives: 'Sets a standard tier as the default. Uses the environments of the group above.',
    },
    {
        id: 'plain',
        title: 'Plain group',
        icon: <Folder aria-hidden className="size-4" />,
        what: 'Only a name and a place in the tree.',
        gives: 'Sets nothing. Add settings later.',
    },
]

/** The side column of the Groups page: three ways to begin, and a short note on how groups work. */
export function StartingPoints({
    onStart,
}: {
    onStart: (preset: GroupPreset) => void
}) {
    return (
        <div className="space-y-6">
            <Panel
                title="Starting points"
                description="Pick a kind of group. You choose its name and place next."
            >
                <ul className="divide-border divide-y">
                    {POINTS.map((point) => (
                        <li key={point.id}>
                            <button
                                type="button"
                                onClick={() => {
                                    onStart(point.id)
                                }}
                                className="hover:bg-muted focus-visible:bg-muted flex w-full items-start gap-3 px-4 py-3 text-left focus-visible:-outline-offset-2"
                            >
                                <span className="bg-live-soft text-live mt-0.5 grid size-8 shrink-0 place-items-center rounded-md">
                                    {point.icon}
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="block font-medium">
                                        {point.title}
                                        <span className="sr-only">
                                            : new group
                                        </span>
                                    </span>
                                    <span className="text-muted-foreground block">
                                        {point.what}
                                    </span>
                                    <span className="text-muted-foreground block text-xs">
                                        {point.gives}
                                    </span>
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            </Panel>

            <Panel title="How it works" padded>
                <ul className="list-disc space-y-2 pl-5">
                    <li>
                        Settings flow down. What you set on a group applies to
                        everything inside it, unless a group below changes it.
                    </li>
                    <li>
                        A group starts with one environment, production. Add
                        others, named as you like, when you need a place to
                        test. Groups below inherit them.
                    </li>
                    <li>
                        A service opts in. It picks which of those environments
                        it runs in, and gets one copy for each.
                    </li>
                </ul>
                <p className="text-muted-foreground mt-3 text-xs">
                    More in the documentation, at{' '}
                    <span className="font-mono">
                        /docs/concepts/groups-and-settings
                    </span>
                    .
                </p>
            </Panel>
        </div>
    )
}
