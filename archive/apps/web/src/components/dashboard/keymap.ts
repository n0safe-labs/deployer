'use client'

import { useEffect, useSyncExternalStore } from 'react'

import { can, type Permission } from '@deployer/auth/authz'

import { visibleHomeRows, visibleSections, type Destination } from './sections'
import { copyViewLink } from './view-link'

/**
 * The shell keymap — ONE registry for every keyboard binding and palette verb.
 *
 * ── WHY ONE FILE ────────────────────────────────────────────────────────────
 * The `?` sheet, the `g` HUD, the palette footer and the keydown listener each
 * used to carry their own table. They disagreed: the sheet listed eight jumps
 * the listener did not all bind, advertised `esc` that nothing owned, and the
 * palette advertised chords no surface handled. Everything a keyboard can do is
 * declared here as data; the surfaces render it and the listener executes it.
 *
 * Labels, URLs and capability gates for navigation stay owned by `./sections`.
 * This file only attaches chords to those destinations, so renaming a page never
 * needs a keymap edit.
 */

/** Anything the sheet can show: a chord, a single key, or a documented binding. */
export interface KeyBinding {
    /** Stable id, e.g. `global.palette`, `nav:nodes`. */
    id: string
    /** Display form, e.g. `⌘K`, `g p`, `?`. */
    keys: string
    /** Second key of a `g` chord (`g` + `p` → `p`). */
    chord?: string
    label: string
    /** `global` = anywhere; `page` = only where `pages` matches. */
    scope: 'global' | 'page'
    capability?: Permission
    /** Route a jump binding navigates to. */
    href?: string
    /** Path prefixes a page binding applies to. */
    pages?: readonly string[]
}

/**
 * A palette verb and, when it declares `keys`, a layer-3 object binding.
 *
 * A verb the gate forbids is ABSENT from the palette with its reason, never a
 * disabled row: the operator should not learn about an action they cannot take.
 */
export interface ActionDef {
    id: string
    label: string
    description?: string
    /** Extra palette match terms: synonyms, the object kind, an env name. */
    keywords?: readonly string[]
    capability?: Permission
    /** Single key that runs this on the page it is registered from (`r`, `c`, `y`…). */
    keys?: string
    /** Path prefixes where the verb is offered; absent = every page. */
    pages?: readonly string[]
    /** Opens the confirm instead of running on select. */
    destructive?: boolean
    /** What is lost, printed by the confirm. Falls back to `description`. */
    consequence?: string
    run: () => void | Promise<void>
}

/** Prefix that switches the palette to verb mode. */
export const CHORD_PREFIX = 'g'

/** How long a `g` chord waits for its second key. */
export const CHORD_WINDOW_MS = 600

/**
 * Global bindings, in sheet order. `⌘B` is bound by `SidebarProvider`; `⌘.`
 * is executed by the keydown listener (`focus-mode.tsx` owns the state).
 */
export const GLOBAL_BINDINGS: readonly KeyBinding[] = [
    {
        id: 'global.palette',
        keys: '⌘K',
        label: 'Open the command palette',
        scope: 'global',
    },
    {
        id: 'global.rail',
        keys: '⌘B',
        label: 'Toggle the sidebar',
        scope: 'global',
    },
    {
        id: 'global.focus',
        keys: '⌘.',
        label: 'Toggle focus mode (Esc exits)',
        scope: 'global',
    },
    {
        id: 'global.copy-view',
        keys: 'y',
        label: 'Copy this view’s link',
        scope: 'global',
    },
    {
        id: 'global.help',
        keys: '?',
        label: 'Show keyboard shortcuts',
        scope: 'global',
    },
]

/**
 * Shell verbs that need no page and no backend, so `>` is never an empty mode.
 * Page verbs arrive through `usePaletteActions`.
 */
export const SHELL_ACTIONS: readonly ActionDef[] = [
    {
        id: 'shell.copy-link',
        label: 'Copy link to this view',
        description: 'Copies the current URL, filters and panes included.',
        keywords: ['copy', 'url', 'share', 'link'],
        run: async () => {
            await copyViewLink()
        },
    },
]

/** Every destination the session may open, home rows first. */
export function visibleDestinations(
    capabilities: readonly Permission[]
): Destination[] {
    return [
        ...visibleHomeRows(capabilities),
        ...visibleSections(capabilities).flatMap((section) => section.items),
    ]
}

/** The `g`-chords the rail catalogue declares, as bindings. */
export function navigationBindings(
    capabilities: readonly Permission[]
): KeyBinding[] {
    return visibleDestinations(capabilities).flatMap((destination) => {
        const shortcut = destination.shortcut
        if (!shortcut?.startsWith(`${CHORD_PREFIX} `)) return []
        return [
            {
                id: `nav:${destination.id}`,
                keys: shortcut,
                chord: shortcut.slice(CHORD_PREFIX.length + 1),
                label: `Go to ${destination.label}`,
                scope: 'global' as const,
                href: destination.href,
                capability: destination.capability,
            },
        ]
    })
}

/** Where a keymap entry applies. `pathname` comes from `usePathname()`. */
export interface KeymapContext {
    pathname: string
    /** The session's capability set (`useCapabilities()`). Empty = ungated rows only. */
    capabilities: readonly Permission[]
}

function pageApplies(
    pages: readonly string[] | undefined,
    pathname: string
): boolean {
    if (!pages || pages.length === 0) return true
    return pages.some(
        (page) => pathname === page || pathname.startsWith(`${page}/`)
    )
}

/** False when the entry names a capability the session lacks. */
export function isAvailable(
    entry: Pick<KeyBinding, 'capability'>,
    ctx: KeymapContext
): boolean {
    return (
        entry.capability === undefined ||
        can(ctx.capabilities, entry.capability)
    )
}

/** Bindings the global listener executes (`g` chords + globals). */
export function chordBindings(ctx: KeymapContext): KeyBinding[] {
    return [...GLOBAL_BINDINGS, ...navigationBindings(ctx.capabilities)].filter(
        (binding) => binding.chord !== undefined && isAvailable(binding, ctx)
    )
}

/** `{ chord → binding }` for the keydown handler. */
export function chordIndex(ctx: KeymapContext): Map<string, KeyBinding> {
    const entries: [string, KeyBinding][] = []
    for (const binding of chordBindings(ctx)) {
        if (binding.chord !== undefined) entries.push([binding.chord, binding])
    }
    return new Map(entries)
}

/** The display form of one binding, for a trigger that must not hardcode it. */
export function bindingKeys(id: string): string | undefined {
    return GLOBAL_BINDINGS.find((binding) => binding.id === id)?.keys
}

/** Verbs the session may run, on the current page. */
export function availableActions(
    actions: readonly ActionDef[],
    ctx: KeymapContext
): ActionDef[] {
    return offeredActions(actions, ctx).filter((action) =>
        isAvailable(action, ctx)
    )
}

/**
 * Verbs offered on the current page, INCLUDING ones the session cannot run.
 *
 * The palette prints those with the capability they need (an unavailable verb
 * is a fact about the page); the keyboard listener uses `availableActions`, so
 * a key never runs something the session lacks.
 */
export function offeredActions(
    actions: readonly ActionDef[],
    ctx: KeymapContext
): ActionDef[] {
    return actions.filter((action) => pageApplies(action.pages, ctx.pathname))
}

/** A page action's single-key binding, projected for the `?` sheet. */
function actionBinding(action: ActionDef): KeyBinding | null {
    if (!action.keys) return null
    return {
        id: action.id,
        keys: action.keys,
        label: action.label,
        scope: 'page',
        capability: action.capability,
        pages: action.pages,
    }
}

export interface ShortcutSections {
    global: KeyBinding[]
    page: KeyBinding[]
}

/**
 * The `?` sheet, derived — never a second table. Global rows are the registry
 * plus the rail's chords; "On this page" rows are what mounted surfaces
 * registered, filtered by pathname and capability.
 */
export function shortcutSections(
    ctx: KeymapContext,
    registered: {
        actions: readonly ActionDef[]
        bindings: readonly KeyBinding[]
    }
): ShortcutSections {
    const global = [
        ...GLOBAL_BINDINGS,
        ...navigationBindings(ctx.capabilities),
    ].filter((binding) => isAvailable(binding, ctx))
    const page = [
        ...registered.bindings.filter(
            (binding) =>
                binding.scope === 'page' &&
                pageApplies(binding.pages, ctx.pathname) &&
                isAvailable(binding, ctx)
        ),
        ...availableActions(registered.actions, ctx).flatMap((action) => {
            const binding = actionBinding(action)
            return binding ? [binding] : []
        }),
    ]
    return { global, page }
}

// ─── runtime registration ───────────────────────────────────────────────────
// Pages register their verbs and page-scoped bindings while mounted; the sheet
// and the palette read the union. Two hooks, one store, so an unmounted page
// never leaves a row behind.

interface RegistryEntry {
    actions: readonly ActionDef[]
    bindings: readonly KeyBinding[]
}

export interface RegisteredKeymap {
    actions: readonly ActionDef[]
    bindings: readonly KeyBinding[]
}

const EMPTY: readonly never[] = []
const NO_REGISTRATION: RegisteredKeymap = { actions: EMPTY, bindings: EMPTY }

const owners = new Map<string, RegistryEntry>()
const listeners = new Set<() => void>()
let snapshot: RegisteredKeymap = NO_REGISTRATION

function rebuild(): void {
    const entries = [...owners.values()]
    snapshot = {
        actions: entries.flatMap((entry) => entry.actions),
        bindings: entries.flatMap((entry) => entry.bindings),
    }
    listeners.forEach((listener) => {
        listener()
    })
}

function setEntry(
    owner: string,
    patch: Partial<RegistryEntry>,
    fallback: RegistryEntry
): void {
    const previous = owners.get(owner) ?? fallback
    owners.set(owner, { ...previous, ...patch })
    rebuild()
}

function clearEntry(owner: string, key: keyof RegistryEntry): void {
    const entry = owners.get(owner)
    if (!entry) return
    const next: RegistryEntry =
        key === 'actions'
            ? { actions: EMPTY, bindings: entry.bindings }
            : { actions: entry.actions, bindings: EMPTY }
    if (next.actions.length === 0 && next.bindings.length === 0) {
        owners.delete(owner)
    } else {
        owners.set(owner, next)
    }
    rebuild()
}

export function subscribeKeymap(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** The registered union, for non-React callers. */
export function registeredKeymap(): RegisteredKeymap {
    return snapshot
}

/** Everything mounted pages registered. */
export function useRegisteredKeymap(): RegisteredKeymap {
    return useSyncExternalStore(
        subscribeKeymap,
        registeredKeymap,
        () => NO_REGISTRATION
    )
}

/**
 * Register palette verbs (and their layer-3 keys) while a page is mounted.
 * `actions` must be stable — wrap it in `useMemo` or hoist it to module scope,
 * otherwise every render re-registers and re-renders the palette.
 */
export function usePaletteActions(
    owner: string,
    actions: readonly ActionDef[]
): void {
    useEffect(() => {
        setEntry(owner, { actions }, { actions: EMPTY, bindings: EMPTY })
        return () => {
            clearEntry(owner, 'actions')
        }
    }, [owner, actions])
}

/**
 * Register page-scoped bindings the page itself handles (list cursor, log
 * stepping…). Shown in the `?` sheet under "On this page"; the keymap does not
 * execute them.
 */
export function usePageKeymap(
    owner: string,
    bindings: readonly KeyBinding[]
): void {
    useEffect(() => {
        setEntry(owner, { bindings }, { actions: EMPTY, bindings: EMPTY })
        return () => {
            clearEntry(owner, 'bindings')
        }
    }, [owner, bindings])
}
