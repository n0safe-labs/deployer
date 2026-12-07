'use client'

import {
    Button,
    SearchInput,
    SegmentedControl,
    Switch,
    cn,
    type SegmentedOption,
} from '@deployer/ui/dashboard'

import { ENV_KINDS, type EnvKind } from '@/domains/infra/types'

import type { EnvLens, GraphDetail, GraphMode, GraphView } from './graph-model'
import type { ReactNode } from 'react'

export interface GraphControlsProps {
    view: GraphView
    onViewChange: (patch: Partial<GraphView>) => void
    /** Environment kinds that exist among the group's instances. */
    envKinds: readonly EnvKind[]
    /** Whether any preview exists below this group. */
    hasPreviews: boolean
    /** How many things match the search; null when nothing is searched. */
    matchCount: number | null
    onFit: () => void
    onExpand: () => void
    onCollapse: () => void
    className?: string
}

const MODES: readonly GraphMode[] = ['long-lived', 'previews', 'both']
const DETAILS: readonly GraphDetail[] = ['services', 'instances', 'components']

function Labelled({
    label,
    note,
    children,
}: {
    label: string
    note?: string
    children: ReactNode
}) {
    return (
        <div className="flex min-w-0 flex-col gap-1">
            <span className="text-muted-foreground text-xs font-medium">
                {label}
            </span>
            {children}
            {note !== undefined ? (
                <p className="text-muted-foreground max-w-sm text-xs">{note}</p>
            ) : null}
        </div>
    )
}

/**
 * The bar above a group's map. It owns nothing: the view comes in, a patch goes out. The words
 * say what changes ("Environments are a lens: the services stay, only their instances change").
 */
export function GraphControls({
    view,
    onViewChange,
    envKinds,
    hasPreviews,
    matchCount,
    onFit,
    onExpand,
    onCollapse,
    className,
}: GraphControlsProps) {
    const lensOptions: SegmentedOption[] = [
        { value: 'all', label: 'All' },
        ...ENV_KINDS.filter((entry) => envKinds.includes(entry.value)).map(
            (entry) => ({ value: entry.value, label: entry.label })
        ),
    ]
    const modeOptions: SegmentedOption[] = [
        { value: 'long-lived', label: 'Long-lived' },
        { value: 'previews', label: 'Previews', disabled: !hasPreviews },
        { value: 'both', label: 'Both' },
    ]
    const detailOptions: SegmentedOption[] = [
        { value: 'services', label: 'Services only' },
        { value: 'instances', label: 'With instances' },
        { value: 'components', label: 'With components' },
    ]

    return (
        <div
            className={cn(
                'border-border bg-card flex flex-col gap-4 rounded-lg border p-3',
                className
            )}
        >
            <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
                <Labelled
                    label="Environment"
                    note={
                        envKinds.length === 0
                            ? 'No service here runs in an environment yet.'
                            : 'Environments are a lens: the services stay, only their instances change.'
                    }
                >
                    <SegmentedControl
                        aria-label="Environment lens"
                        size="sm"
                        value={view.lens}
                        onValueChange={(value) => {
                            const next = lensOptions.find(
                                (option) => option.value === value
                            )
                            if (next !== undefined)
                                onViewChange({ lens: next.value as EnvLens })
                        }}
                        options={lensOptions}
                    />
                </Labelled>
                <Labelled
                    label="Mode"
                    note={
                        hasPreviews
                            ? undefined
                            : 'No previews are running below this group.'
                    }
                >
                    <SegmentedControl
                        aria-label="Long-lived or previews"
                        size="sm"
                        value={view.mode}
                        onValueChange={(value) => {
                            const next = MODES.find((entry) => entry === value)
                            if (next !== undefined) onViewChange({ mode: next })
                        }}
                        options={modeOptions}
                    />
                </Labelled>
                <Labelled label="Detail">
                    <SegmentedControl
                        aria-label="Level of detail"
                        size="sm"
                        value={view.detail}
                        onValueChange={(value) => {
                            const next = DETAILS.find(
                                (entry) => entry === value
                            )
                            if (next !== undefined)
                                onViewChange({ detail: next })
                        }}
                        options={detailOptions}
                    />
                </Labelled>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <Switch
                    checked={view.onlyCrossings}
                    onCheckedChange={(onlyCrossings) => {
                        onViewChange({ onlyCrossings })
                    }}
                    label="Only what crosses a boundary"
                />
                <SearchInput
                    className="w-full sm:max-w-xs"
                    aria-label="Search this map"
                    placeholder="Search by name"
                    value={view.query}
                    onValueChange={(query) => {
                        onViewChange({ query })
                    }}
                    debounceMs={250}
                />
                <p aria-live="polite" className="text-muted-foreground text-sm">
                    {matchCount === null
                        ? ''
                        : `${String(matchCount)} ${matchCount === 1 ? 'match' : 'matches'}`}
                </p>
                <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                    <Button size="sm" onClick={onExpand}>
                        Expand
                    </Button>
                    <Button size="sm" onClick={onCollapse}>
                        Collapse
                    </Button>
                    <Button size="sm" variant="quiet" onClick={onFit}>
                        Fit
                    </Button>
                </div>
            </div>
        </div>
    )
}
