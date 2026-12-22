'use client'

import { ChevronRight, Lock } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'

import { Button, EmptyState, Panel } from '@deployer/ui/dashboard'

import { resolveSetting } from '../../settings-previews/settings'

import { nodeName } from './ladder-model'
import { kindLabel } from './lens'
import { pageOf, type VisiblePage } from './pages/pages'
import { Reason } from './reason'
import { ownEntries } from './sections'
import { summarise } from './value-editor'

import { ViolationsPanel } from './violations-panel'

import type { SchemaEditorContext } from './types'
import type { SettingSpec } from '../../schema/types'
import type { SettingEntry } from '../../core/types'

function Row({
    label,
    value,
    note,
    onOpen,
}: {
    label: string
    value?: string
    note?: ReactNode
    onOpen: () => void
}) {
    return (
        <li>
            <button
                type="button"
                onClick={onOpen}
                className="hover:bg-muted focus-visible:bg-muted flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left focus-visible:-outline-offset-2"
            >
                <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{label}</span>
                    {note === undefined ? null : (
                        <span className="text-muted-foreground block text-xs">
                            {note}
                        </span>
                    )}
                </span>
                {value === undefined ? null : (
                    <span className="max-w-[40%] truncate text-sm">
                        {value}
                    </span>
                )}
                <ChevronRight
                    aria-hidden
                    className="text-muted-foreground size-4 shrink-0"
                />
            </button>
        </li>
    )
}

/**
 * The first page: what this node customises, what a group above locks, and what cannot be changed
 * yet and why. Nothing here is edited; each row opens the page that holds the setting, focused on it.
 */
export function OverviewPage({
    ctx,
    pages,
    onOpen,
    onSelectPage,
}: {
    ctx: SchemaEditorContext
    pages: readonly VisiblePage[]
    onOpen: (pageId: string, key: string) => void
    onSelectPage: (pageId: string) => void
}) {
    const { state, nodeId, isGroup, schemaCtx, availability } = ctx
    const node = isGroup ? 'group' : 'service'

    const shown = useMemo(
        () =>
            new Map(
                pages.flatMap((page) =>
                    page.specs.map((spec) => [spec.key, spec] as const)
                )
            ),
        [pages]
    )

    const own = useMemo(() => {
        const out: { entry: SettingEntry; spec: SettingSpec }[] = []
        for (const entry of ownEntries(state, nodeId, new Set(shown.keys()))) {
            const spec = shown.get(entry.key)
            if (spec !== undefined) out.push({ entry, spec })
        }
        return out
    }, [state, nodeId, shown])

    const locked = useMemo(() => {
        const out: { spec: SettingSpec; by: string; value: string }[] = []
        for (const spec of shown.values()) {
            const resolved = resolveSetting(state, nodeId, spec.key, null)
            if (
                resolved !== null &&
                resolved.locked &&
                resolved.enforcedBy !== null
            )
                out.push({
                    spec,
                    by: nodeName(state, resolved.enforcedBy),
                    value: summarise(spec, resolved.value, schemaCtx, []),
                })
        }
        return out
    }, [state, nodeId, shown, schemaCtx])

    const lockedKeys = new Set(locked.map((row) => row.spec.key))
    const unavailable = [...shown.values()].filter((spec) => {
        const availabilityOfSpec = availability.get(spec.key)
        return (
            availabilityOfSpec?.state === 'disabled' &&
            !lockedKeys.has(spec.key)
        )
    })

    const open = (key: string) => () => {
        const page = pageOf(pages, key)
        if (page !== undefined) onOpen(page.id, key)
    }

    return (
        <div className="space-y-6">
            <div>
                <h2 className="font-display text-xl font-semibold">Overview</h2>
                <p className="text-muted-foreground text-sm">
                    What this {node} sets itself, what a group above has locked,
                    and what cannot be changed yet.
                </p>
            </div>

            <ViolationsPanel ctx={ctx} />

            {own.length === 0 ? (
                <div className="border-border bg-card rounded-lg border border-dashed">
                    <EmptyState
                        title={`Nothing is set on ${nodeName(state, nodeId)} yet`}
                        hint="Everything follows the groups above and the platform defaults, which are fine to start with. Open a page to set a value of your own."
                        action={
                            <div className="flex flex-wrap justify-center gap-2">
                                {pages.slice(0, 3).map((page) => (
                                    <Button
                                        key={page.id}
                                        size="sm"
                                        onClick={() => {
                                            onSelectPage(page.id)
                                        }}
                                    >
                                        {page.label}
                                    </Button>
                                ))}
                            </div>
                        }
                    />
                </div>
            ) : (
                <Panel title="Set here" meta={String(own.length)} as="h3">
                    <ul className="divide-border divide-y">
                        {own.map(({ entry, spec }) => (
                            <Row
                                key={entry.id}
                                label={spec.label}
                                value={summarise(
                                    spec,
                                    entry.value,
                                    schemaCtx,
                                    []
                                )}
                                note={
                                    <>
                                        {entry.enforced ? (
                                            <span className="text-foreground inline-flex items-center gap-1 font-medium">
                                                <Lock
                                                    aria-hidden
                                                    className="size-3"
                                                />
                                                Locked for everything below
                                            </span>
                                        ) : (
                                            'Set here'
                                        )}
                                        {entry.envKind === null
                                            ? null
                                            : ` · ${kindLabel(entry.envKind)} only`}
                                    </>
                                }
                                onOpen={open(spec.key)}
                            />
                        ))}
                    </ul>
                </Panel>
            )}

            {locked.length === 0 ? null : (
                <Panel
                    title="Locked by a group above"
                    meta={String(locked.length)}
                    as="h3"
                    description="These can only be changed in the group that locked them."
                >
                    <ul className="divide-border divide-y">
                        {locked.map(({ spec, by, value }) => (
                            <Row
                                key={spec.key}
                                label={spec.label}
                                value={value}
                                note={
                                    <span className="inline-flex items-center gap-1">
                                        <Lock aria-hidden className="size-3" />
                                        Locked by {by}
                                    </span>
                                }
                                onOpen={open(spec.key)}
                            />
                        ))}
                    </ul>
                </Panel>
            )}

            {unavailable.length === 0 ? null : (
                <Panel
                    title="Not available yet"
                    meta={String(unavailable.length)}
                    as="h3"
                    description="Each one says what it needs first."
                >
                    <ul className="divide-border divide-y">
                        {unavailable.map((spec) => {
                            const entryAvailability = availability.get(spec.key)
                            return (
                                <Row
                                    key={spec.key}
                                    label={spec.label}
                                    note={
                                        entryAvailability ===
                                        undefined ? undefined : (
                                            <Reason
                                                availability={entryAvailability}
                                            />
                                        )
                                    }
                                    onOpen={open(spec.key)}
                                />
                            )
                        })}
                    </ul>
                </Panel>
            )}

            <Panel title="Jump to" as="h3">
                <ul className="divide-border divide-y">
                    {pages.map((page) => {
                        const count = own.filter(({ spec }) =>
                            page.specs.some((entry) => entry.key === spec.key)
                        ).length
                        return (
                            <Row
                                key={page.id}
                                label={page.label}
                                note={`${page.description}${count > 0 ? ` ${String(count)} set here.` : ''}`}
                                onOpen={() => {
                                    onSelectPage(page.id)
                                }}
                            />
                        )
                    })}
                </ul>
            </Panel>
        </div>
    )
}
