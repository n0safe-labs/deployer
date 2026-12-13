import {
    NetworkProviders,
    SettingsAlerts,
    SettingsIntegrations,
    SettingsRegistries,
} from '@/routes'

import { ancestorChain, groupById } from '../../core/path'
import { allowedSet } from '../../routing-policy/policy'
import {
    availabilityOf,
    optionsOf,
    validateValue,
} from '../../schema/availability'
import { specOf } from '../../schema/default-schema'
import {
    PROVIDER_KINDS,
    type Availability,
    type ProviderKind,
    type ResolvedOption,
    type SchemaContext,
    type SettingSpec,
    type SettingsSchema,
} from '../../schema/types'
import {
    resolveSetting,
    validateWrite,
    type Resolved,
} from '../../settings-previews/settings'

import type { SettingEntry, SettingValue, TreeState } from '../../core/types'

/**
 * What a group uses: the providers it declares (git host, container registry, DNS, secret
 * manager, alert channel), and the limits it puts on what groups below may choose. Pure: the
 * screens read these models, so the wording and the rules are tested without a browser.
 */

export interface UseRowDef {
    kind: ProviderKind
    /** The setting that holds the choice. */
    key: string
    /** The setting that holds the allow-list for this kind. */
    allowKey: string
    /** Finishes "Chose Cloudflare for ...". */
    purpose: string
    /** A page that exists in the app, where a provider of this kind is connected. */
    connectHref: string
    connectLabel: string
}

/** The rows, in the order the panel shows them. */
export const USE_ROWS: readonly UseRowDef[] = [
    {
        kind: 'git',
        key: 'providers.gitHost',
        allowKey: 'providers.allow.git',
        purpose: 'code',
        connectHref: SettingsIntegrations(),
        connectLabel: 'Open Integrations',
    },
    {
        kind: 'registry',
        key: 'providers.registry',
        allowKey: 'providers.allow.registry',
        purpose: 'images',
        connectHref: SettingsRegistries(),
        connectLabel: 'Open Registries',
    },
    {
        kind: 'dns',
        key: 'domains.dnsProvider',
        allowKey: 'providers.allow.dns',
        purpose: 'DNS',
        connectHref: NetworkProviders(),
        connectLabel: 'Open DNS accounts',
    },
    {
        kind: 'secrets',
        key: 'providers.secretManager',
        allowKey: 'providers.allow.secrets',
        purpose: 'secrets',
        connectHref: SettingsIntegrations(),
        connectLabel: 'Open Integrations',
    },
    {
        kind: 'notification',
        key: 'operations.alertChannel',
        allowKey: 'providers.allow.notification',
        purpose: 'alerts',
        connectHref: SettingsAlerts(),
        connectLabel: 'Open Alerts',
    },
]

function infoOf(kind: ProviderKind): {
    label: string
    plural: string
    connectHint: string
} {
    const found = PROVIDER_KINDS.find((entry) => entry.kind === kind)
    return found ?? { label: kind, plural: kind, connectHint: '' }
}

/** The name of a connected provider, or null when it is not (or no longer) connected. */
export function providerName(
    context: SchemaContext,
    kind: ProviderKind,
    id: string
): string | null {
    return (
        context.providers[kind].find((option) => option.value === id)?.label ??
        null
    )
}

// ── what is used ─────────────────────────────────────────────────────────────

export type UseSource = 'here' | 'inherited' | 'locked' | 'none'

export interface ResolvedUse {
    kind: ProviderKind
    /** The kind, as a person reads it: "Git host". */
    label: string
    key: string
    /** The provider's id, or null when nothing is chosen anywhere above. */
    value: string | null
    /** The provider's name. Falls back to the id when the provider is not in the connected list. */
    valueLabel: string | null
    source: UseSource
    fromGroupId: string | null
    fromGroupName: string | null
}

function resolveUseWith(
    state: TreeState,
    groupId: string,
    context: SchemaContext,
    def: UseRowDef,
    resolved: Resolved | null
): ResolvedUse {
    const label = infoOf(def.kind).label
    if (
        resolved === null ||
        typeof resolved.value !== 'string' ||
        resolved.value === ''
    ) {
        return {
            kind: def.kind,
            label,
            key: def.key,
            value: null,
            valueLabel: null,
            source: 'none',
            fromGroupId: null,
            fromGroupName: null,
        }
    }
    const source: UseSource =
        resolved.locked && resolved.enforcedBy !== null
            ? 'locked'
            : resolved.fromNodeId === groupId
              ? 'here'
              : 'inherited'
    return {
        kind: def.kind,
        label,
        key: def.key,
        value: resolved.value,
        valueLabel:
            providerName(context, def.kind, resolved.value) ?? resolved.value,
        source,
        fromGroupId: resolved.fromNodeId,
        fromGroupName: groupById(state, resolved.fromNodeId)?.name ?? null,
    }
}

export function resolveUse(
    state: TreeState,
    groupId: string,
    context: SchemaContext,
    def: UseRowDef
): ResolvedUse {
    return resolveUseWith(
        state,
        groupId,
        context,
        def,
        resolveSetting(state, groupId, def.key)
    )
}

/** The five providers the group ends up using, in panel order, with where each comes from. */
export function resolveUses(
    state: TreeState,
    groupId: string,
    context: SchemaContext
): ResolvedUse[] {
    return USE_ROWS.map((def) => resolveUse(state, groupId, context, def))
}

/** How many of the kinds have a provider. */
export function summaryCount(uses: readonly ResolvedUse[]): number {
    return uses.filter((entry) => entry.value !== null).length
}

/**
 * The text on the header button: the names in panel order, the same name once, at most `max` of
 * them and "+N" for the rest. "Nothing chosen" when no kind has a provider.
 */
export function summaryText(uses: readonly ResolvedUse[], max = 3): string {
    const names: string[] = []
    for (const entry of uses) {
        if (entry.value === null) continue
        const name = entry.valueLabel ?? entry.value
        if (!names.includes(name)) names.push(name)
    }
    if (names.length === 0) return 'Nothing chosen'
    const shown = names.slice(0, max).join(' · ')
    return names.length > max
        ? `${shown} +${String(names.length - max)}`
        : shown
}

// ── the rows of the panel ────────────────────────────────────────────────────

export interface AllowModel {
    key: string
    spec: SettingSpec
    availability: Availability
    /** What this group may allow below: the connected providers the groups above let through. */
    choices: ResolvedOption[]
    /** The providers currently allowed below (every choice while no limit is set here). */
    selected: string[]
    /** A limit is set on this group. */
    limited: boolean
    /** That limit is enforced from here, so it stays enforced when edited. */
    enforced: boolean
    /** The groups above already restrict this kind. */
    inherited: { allowed: number; total: number; by: string } | null
}

export type RowState = 'ready' | 'none-connected' | 'none-allowed'

export interface UseRow {
    def: UseRowDef
    kind: ProviderKind
    label: string
    plural: string
    connectHint: string
    key: string
    spec: SettingSpec
    availability: Availability
    resolved: Resolved | null
    use: ResolvedUse
    /** What the group would use if its own choice were removed, or null when nothing above sets one. */
    fromAbove: ResolvedUse | null
    choices: ResolvedOption[]
    /** Providers of this kind that are connected at all. */
    connected: number
    /** The group sets it itself (not only inherits it). */
    setHere: boolean
    /** The group's own choice is enforced on everything below. */
    enforcedHere: boolean
    state: RowState
    allow: AllowModel | null
}

function ownEntry(
    state: TreeState,
    nodeId: string,
    key: string
): SettingEntry | undefined {
    return state.settings.find(
        (entry) =>
            entry.nodeId === nodeId &&
            entry.key === key &&
            entry.envKind === null
    )
}

/** "Northwind allows 2 of 5" — which group narrows the list, and to how many. */
export function narrowingNote(inherited: {
    allowed: number
    total: number
    by: string
}): string {
    return `${inherited.by} ${String(inherited.allowed)} of ${String(inherited.total)}`
}

function allowModel(
    state: TreeState,
    groupId: string,
    schema: SettingsSchema,
    context: SchemaContext,
    def: UseRowDef
): AllowModel | null {
    const spec = specOf(def.allowKey, schema)
    if (spec === undefined) return null
    // Choices a group above has excluded are not offered here at all: this list can only narrow what is left.
    const consumer = specOf(def.key, schema)
    const left =
        consumer === undefined
            ? null
            : allowedSet(state, groupId, consumer, context, null, {
                  includeSelf: false,
              }).values
    const choices = optionsOf(spec, state, groupId, context).filter(
        (entry) => left === null || left.includes(entry.value)
    )
    const own = ownEntry(state, groupId, def.allowKey)
    const ownList =
        own !== undefined && Array.isArray(own.value) ? own.value : null
    const selected =
        ownList === null
            ? choices.map((entry) => entry.value)
            : choices
                  .filter((entry) => ownList.includes(entry.value))
                  .map((entry) => entry.value)

    let inherited: AllowModel['inherited'] = null
    const setters = ancestorChain(state, groupId).filter((group) => {
        if (group.id === groupId) return false
        const entry = ownEntry(state, group.id, def.allowKey)
        return entry !== undefined && Array.isArray(entry.value)
    })
    if (setters.length > 0) {
        const above = allowedSet(state, groupId, spec, context, null, {
            includeSelf: false,
        }).values
        if (above !== null) {
            const connected = context.providers[def.kind]
            const only = setters.length === 1 ? setters[0] : undefined
            inherited = {
                allowed: connected.filter((entry) =>
                    above.includes(entry.value)
                ).length,
                total: connected.length,
                by:
                    only === undefined
                        ? 'Groups above allow'
                        : `${only.name} allows`,
            }
        }
    }
    return {
        key: def.allowKey,
        spec,
        availability: availabilityOf(spec, state, groupId, context),
        choices,
        selected,
        limited: ownList !== null,
        enforced: own?.enforced ?? false,
        inherited,
    }
}

/** One row per provider kind the schema knows and the group may set. */
export function buildRows(
    state: TreeState,
    groupId: string,
    schema: SettingsSchema,
    context: SchemaContext
): UseRow[] {
    const rows: UseRow[] = []
    for (const def of USE_ROWS) {
        const spec = specOf(def.key, schema)
        if (spec === undefined) continue
        const availability = availabilityOf(spec, state, groupId, context)
        if (availability.state === 'hidden') continue
        const info = infoOf(def.kind)
        const resolved = resolveSetting(state, groupId, def.key)
        const own = ownEntry(state, groupId, def.key)
        // A provider the groups above exclude is not a choice for this group (the select says what is left).
        const allowedHere = allowedSet(state, groupId, spec, context).values
        const choices = optionsOf(spec, state, groupId, context).filter(
            (entry) => allowedHere === null || allowedHere.includes(entry.value)
        )
        const connected = context.providers[def.kind].length
        const without: TreeState =
            own === undefined
                ? state
                : {
                      ...state,
                      settings: state.settings.filter(
                          (entry) => entry.id !== own.id
                      ),
                  }
        const current = resolveUseWith(state, groupId, context, def, resolved)
        const above =
            own === undefined
                ? current
                : resolveUse(without, groupId, context, def)
        rows.push({
            def,
            kind: def.kind,
            label: info.label,
            plural: info.plural,
            connectHint: info.connectHint,
            key: def.key,
            spec,
            availability,
            resolved,
            use: current,
            fromAbove: above.value === null ? null : above,
            choices,
            connected,
            setHere: own !== undefined,
            enforcedHere: own?.enforced ?? false,
            state:
                connected === 0
                    ? 'none-connected'
                    : choices.length === 0
                      ? 'none-allowed'
                      : 'ready',
            allow: allowModel(state, groupId, schema, context, def),
        })
    }
    return rows
}

// ── choices and writes ───────────────────────────────────────────────────────

export interface SelectChoice {
    value: string
    label: string
    description?: string
    disabled?: boolean
}

/** The choices for the select. A disabled choice says why; a current value that is no longer offered stays visible, disabled. */
export function selectChoices(row: UseRow): SelectChoice[] {
    const items: SelectChoice[] = row.choices.map((option) => {
        const description = option.disabled
            ? (option.reason ?? 'Not available here.')
            : option.hint
        return description === undefined
            ? {
                  value: option.value,
                  label: option.label,
                  disabled: option.disabled,
              }
            : {
                  value: option.value,
                  label: option.label,
                  description,
                  disabled: option.disabled,
              }
    })
    const current = row.use.value
    if (current !== null && !items.some((entry) => entry.value === current)) {
        items.push({
            value: current,
            label: `${row.use.valueLabel ?? current} (not available here)`,
            description:
                'A group above no longer allows it, or it is no longer connected.',
            disabled: true,
        })
    }
    return items
}

/** Why a provider cannot be chosen here, or null when it can. Both the schema and the tree rules must agree. */
export function chooseProblem(
    spec: SettingSpec,
    value: SettingValue,
    state: TreeState,
    groupId: string,
    context: SchemaContext
): string | null {
    return (
        validateValue(spec, value, state, groupId, context) ??
        validateWrite(state, groupId, spec.key, value)
    )
}

export type AllowChange =
    | { action: 'remove' }
    | { action: 'set'; value: string[] }
    | { action: 'refuse'; reason: string }

/**
 * What to write when the allowed providers become `selected`: every choice allowed means no limit;
 * none allowed, or taking away the provider the group uses itself, is refused with a reason.
 */
export function nextAllowList(
    row: UseRow,
    selected: readonly string[]
): AllowChange {
    const allow = row.allow
    if (allow === null)
        return { action: 'refuse', reason: 'This limit is not available.' }
    const wanted = allow.choices
        .map((entry) => entry.value)
        .filter((value) => selected.includes(value))
    if (wanted.length === 0)
        return {
            action: 'refuse',
            reason: 'Keep at least one provider, or remove the limit.',
        }
    if (wanted.length === allow.choices.length) return { action: 'remove' }
    const current = row.use.value
    if (current !== null && !wanted.includes(current)) {
        return {
            action: 'refuse',
            reason: `${row.use.valueLabel ?? current} is this group's ${row.label}. Choose another one before taking it away.`,
        }
    }
    return { action: 'set', value: wanted }
}
