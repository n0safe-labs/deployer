'use client'

import { Lock } from 'lucide-react'
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'

import {
    Button,
    cn,
    EmptyState,
    SearchInput,
    SegmentedControl,
} from '@deployer/ui/dashboard'

import { useSchemaContext } from '../schema/use-schema-context'
import { useSettingsSchema } from '../schema/use-settings-schema'

import { ByEnvironment } from './settings/by-environment'
import {
    differingSettings,
    lensChoices,
    lensLabel,
    parseLens,
    scopeOf,
    type Lens,
} from './settings/lens-model'
import { LensPill } from './settings/lens-pill'
import { OverviewPage } from './settings/overview-page'
import {
    neighbourPage,
    OVERVIEW_PAGE,
    pagesFor,
    parsePage,
} from './settings/pages/pages'
import { ownEntries, matchesSpec } from './settings/sections'
import { SettingList } from './settings/setting-line'
import { SettingsPageNav, pageEntries } from './settings/settings-page-nav'
import { SettingsEditorSkeleton } from './settings/skeleton'
import { availabilityMap, editorSpecs } from './settings/spec-model'
import { useSettingsUrl } from './settings/use-settings-section'

import type { TreeState } from '../core/types'
import type { Apply, SchemaEditorContext } from './settings/types'

export { useSettingsSection } from './settings/use-settings-section'

function isTyping(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false
    return (
        target.isContentEditable ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
    )
}

/** Keys typed inside an open editor, dialog or menu belong to it. */
function inOverlay(target: EventTarget | null): boolean {
    return (
        target instanceof Element &&
        target.closest(
            '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]'
        ) !== null
    )
}

function Editor({
    state,
    apply,
    nodeId,
    isGroup,
    readOnly,
}: {
    state: TreeState
    apply: Apply
    nodeId: string
    isGroup: boolean
    readOnly: boolean
}) {
    const url = useSettingsUrl()
    const { update } = url
    const [query, setQuery] = useState('')
    const [activeKey, setActiveKey] = useState<string | null>(null)
    const [focusKey, setFocusKey] = useState<string | null>(null)
    const searchBox = useRef<HTMLDivElement>(null)
    const pillBox = useRef<HTMLDivElement>(null)
    const chordAt = useRef(0)

    const { schema } = useSettingsSchema()
    const { context: schemaCtx, isPending: schemaPending } = useSchemaContext()

    // What the schema shows on this node: hidden settings are gone, disabled ones carry their reason.
    const allSpecs = useMemo(() => editorSpecs(schema), [schema])
    const availability = useMemo(
        () => availabilityMap(allSpecs, state, nodeId, schemaCtx),
        [allSpecs, state, nodeId, schemaCtx]
    )
    // The pages come from the schema (`schema.pages`), or the bundled copy. A page with nothing visible is gone.
    const pages = useMemo(
        () => pagesFor(schema, isGroup, allSpecs, availability),
        [schema, isGroup, allSpecs, availability]
    )
    const specs = useMemo(
        () => [
            ...new Map(
                pages
                    .flatMap((page) => page.specs)
                    .map((spec) => [spec.key, spec] as const)
            ).values(),
        ],
        [pages]
    )

    const page = parsePage(url.section, pages)
    const current = pages.find((entry) => entry.id === page)
    const needle = query.trim().toLowerCase()

    const choices = useMemo(() => lensChoices(state, nodeId), [state, nodeId])
    const lens: Lens = parseLens(url.env, choices)
    const scope = scopeOf(lens, state, nodeId)
    const lensName =
        lens.type === 'all' ? null : lensLabel(lens, choices).toLowerCase()
    const byEnvironment =
        choices.length > 0 && url.view === 'env' && current !== undefined

    const ctx: SchemaEditorContext = {
        state,
        apply,
        nodeId,
        isGroup,
        readOnly,
        schema,
        schemaCtx,
        schemaPending,
        lensValue: lens,
        lensChoices: choices,
        lensName,
        scope,
        lens: scope,
        specs,
        availability,
        showByEnvironment: () => {
            update({ view: 'env' })
        },
    }

    const setHere = useMemo(() => {
        const own = new Set(
            ownEntries(
                state,
                nodeId,
                new Set(specs.map((spec) => spec.key))
            ).map((entry) => entry.key)
        )
        return new Map(
            pages.map(
                (entry) =>
                    [
                        entry.id,
                        entry.specs.filter((spec) => own.has(spec.key)).length,
                    ] as const
            )
        )
    }, [state, nodeId, pages, specs])
    const entries = pageEntries(pages, setHere)

    const differing = useMemo(
        () =>
            choices.length === 0 || current === undefined
                ? []
                : differingSettings(state, nodeId, current.specs),
        [choices, current, state, nodeId]
    )

    const goPage = (id: string) => {
        setQuery('')
        update({ section: id === OVERVIEW_PAGE ? null : id })
    }

    const openKey = (pageId: string, key: string) => {
        setQuery('')
        setFocusKey(key)
        update({ section: pageId })
    }

    // Keyboard: "/" search, "[" and "]" previous and next page, "g" then "e" the environment pill.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                isTyping(event.target) ||
                inOverlay(event.target)
            )
                return
            if (event.key === '/') {
                const input = searchBox.current?.querySelector('input')
                if (input === null || input === undefined) return
                event.preventDefault()
                input.focus()
            } else if (event.key === 'g') {
                chordAt.current = Date.now()
            } else if (
                event.key === 'e' &&
                Date.now() - chordAt.current < 800
            ) {
                chordAt.current = 0
                const pill =
                    pillBox.current?.querySelector<HTMLElement>('button')
                if (pill === null || pill === undefined) return
                // Before a focused row sees the "e" and opens its editor.
                event.preventDefault()
                event.stopPropagation()
                pill.focus()
            } else if (event.key === '[' || event.key === ']') {
                const next = neighbourPage(
                    pages,
                    page,
                    event.key === ']' ? 1 : -1
                )
                if (next === null) return
                event.preventDefault()
                setQuery('')
                update({ section: next === OVERVIEW_PAGE ? null : next })
            }
        }
        window.addEventListener('keydown', onKey, true)
        return () => {
            window.removeEventListener('keydown', onKey, true)
        }
    }, [pages, page, update])

    // After a jump from the overview or from search, bring the row into view and focus it.
    useEffect(() => {
        if (focusKey === null || needle !== '') return
        const row = document.getElementById(`row-${focusKey}`)
        if (row === null) return
        row.scrollIntoView({ block: 'center' })
        row.focus()
        // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-shot focus request is consumed after scrolling
        setFocusKey(null)
    }, [focusKey, page, needle, byEnvironment])

    const results =
        needle === '' ? [] : specs.filter((spec) => matchesSpec(spec, needle))

    let body
    if (pages.length === 0) {
        body = (
            <div className="border-border bg-card rounded-lg border border-dashed">
                <EmptyState
                    title="No settings apply here"
                    hint={`The platform shows no settings for this ${isGroup ? 'group' : 'service'}.`}
                />
            </div>
        )
    } else if (needle !== '') {
        body =
            results.length === 0 ? (
                <div className="border-border bg-card rounded-lg border border-dashed">
                    <EmptyState
                        title="No settings match"
                        hint="Try a different word. Search looks at names and descriptions on every page."
                        action={
                            <Button
                                onClick={() => {
                                    setQuery('')
                                }}
                            >
                                Clear search
                            </Button>
                        }
                    />
                </div>
            ) : (
                <div className="space-y-3">
                    <h2 className="font-display text-xl font-semibold">
                        {results.length === 1
                            ? '1 result'
                            : `${String(results.length)} results`}
                    </h2>
                    <SettingList
                        ctx={ctx}
                        label="Search results"
                        activeKey={activeKey}
                        onActiveChange={setActiveKey}
                        items={results.map((spec) => ({
                            spec,
                            crumb: pages.find((entry) =>
                                entry.specs.some(
                                    (item) => item.key === spec.key
                                )
                            )?.label,
                        }))}
                    />
                </div>
            )
    } else if (current === undefined) {
        body = (
            <OverviewPage
                ctx={ctx}
                pages={pages}
                onOpen={openKey}
                onSelectPage={goPage}
            />
        )
    } else {
        const set = setHere.get(current.id) ?? 0
        body = (
            <div className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-3">
                            <h2 className="font-display text-xl font-semibold">
                                {current.label}
                            </h2>
                            {set > 0 ? (
                                <span className="text-muted-foreground text-xs">
                                    {set} set here
                                </span>
                            ) : null}
                        </div>
                        <p className="text-muted-foreground text-sm">
                            {current.description}
                        </p>
                    </div>
                    {choices.length > 0 &&
                    (differing.length > 0 || byEnvironment) ? (
                        <div className="flex items-center gap-3">
                            {differing.length > 0 && !byEnvironment ? (
                                <button
                                    type="button"
                                    className="text-muted-foreground hover:text-foreground rounded-sm text-sm underline-offset-2 hover:underline"
                                    onClick={() => {
                                        update({ view: 'env' })
                                    }}
                                >
                                    {differing.length} differ by environment
                                </button>
                            ) : null}
                            <SegmentedControl
                                aria-label="View"
                                size="sm"
                                value={byEnvironment ? 'env' : 'list'}
                                onValueChange={(next) => {
                                    update({
                                        view: next === 'env' ? 'env' : null,
                                    })
                                }}
                                options={[
                                    { value: 'list', label: 'List' },
                                    { value: 'env', label: 'By environment' },
                                ]}
                            />
                        </div>
                    ) : null}
                </div>
                {/* narrowing UI slot: the per-row "Limit choices" control and the violations list are added here and in the row's ladder (policy.ts). Not built yet. */}
                {byEnvironment ? (
                    <ByEnvironment
                        ctx={ctx}
                        specs={current.specs}
                        caption={current.label}
                    />
                ) : (
                    <SettingList
                        ctx={ctx}
                        label={current.label}
                        activeKey={activeKey}
                        onActiveChange={setActiveKey}
                        items={current.specs.map((spec) => ({ spec }))}
                    />
                )}
            </div>
        )
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div ref={searchBox} className="max-w-md min-w-48 flex-1">
                    <SearchInput
                        aria-label="Search settings"
                        placeholder="Search settings"
                        value={query}
                        onValueChange={setQuery}
                    />
                </div>
                <div ref={pillBox}>
                    <LensPill
                        choices={choices}
                        lens={lens}
                        onChange={(next) => {
                            update({
                                env:
                                    next.type === 'all'
                                        ? null
                                        : next.type === 'tier'
                                          ? next.tier
                                          : `name:${next.name}`,
                            })
                        }}
                    />
                </div>
            </div>
            {lensName !== null ? (
                <p
                    role="status"
                    className="bg-live-soft text-foreground flex flex-wrap items-center gap-x-2 rounded-lg px-3 py-2 text-sm"
                >
                    <span>
                        You are editing values for{' '}
                        <span className="font-medium">{lensName}</span>.
                        Anything you leave alone follows everywhere.
                    </span>
                    <button
                        type="button"
                        className="rounded-sm font-medium underline underline-offset-2"
                        onClick={() => {
                            update({ env: null })
                        }}
                    >
                        Back to everywhere
                    </button>
                </p>
            ) : null}
            {readOnly ? (
                <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
                    <Lock aria-hidden className="size-3.5" />
                    This group is reserved. Its settings are read-only.
                </p>
            ) : null}
            <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-8">
                <SettingsPageNav
                    entries={entries}
                    current={needle === '' ? page : ''}
                    onSelect={goPage}
                />
                <div
                    className={cn(
                        'min-w-0',
                        lensName !== null && 'border-live border-t-2 pt-4'
                    )}
                >
                    {body}
                </div>
            </div>
        </div>
    )
}

/**
 * The settings of one group or service, one short page at a time. The pages come from the platform
 * with the settings (`schema.pages`, the bundled copy as fallback); an overview page first shows
 * what this node sets, what is locked above and what is not available yet. Each setting is one line:
 * its state (inherited, set here, locked here, locked above), a control that is either the switch or
 * choice itself or a button that opens a small editor, and a ladder that shows every level. Controls
 * save as you commit, with an Undo toast. One pill at the top chooses the environment the page reads
 * and writes (`?env=`); "By environment" lays the page out as a table. Templates are for creation
 * only, so nothing here edits one.
 */
export function SettingsEditor({
    state,
    apply,
    nodeId,
    isGroup = true,
    readOnly = false,
}: {
    state: TreeState
    apply: Apply
    nodeId: string
    isGroup?: boolean
    readOnly?: boolean
}) {
    return (
        <Suspense fallback={<SettingsEditorSkeleton />}>
            <Editor
                state={state}
                apply={apply}
                nodeId={nodeId}
                isGroup={isGroup}
                readOnly={readOnly}
            />
        </Suspense>
    )
}
