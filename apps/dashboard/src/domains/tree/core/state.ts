import { keyDef } from './catalog'
import {
    environmentProblem,
    type EnvironmentDraft,
} from '../environments/environments'
import { applyMove, moveProblem } from '../mutations/move'
import {
    ancestorChain,
    canNestUnder,
    depthOf,
    descendantGroups,
    groupById,
    nameProblem,
    servicesBelow,
    serviceById,
    slugOf,
} from './path'
import {
    constraintOf,
    nameOfNode,
    permits,
    type Constraint,
} from '../routing-policy/policy'
import { baseOptionsOf } from '../schema/availability'
import { specOf } from '../schema/default-schema'
import { EMPTY_CONTEXT, type SchemaContext } from '../schema/types'
import {
    hasValue,
    levelsOf,
    validateWrite,
} from '../settings-previews/settings'
import {
    ROOT_ID,
    type Allow,
    type Blueprint,
    type EnvKind,
    type NetworkPolicy,
    type ServiceBinding,
    type ServicePort,
    type SettingEntry,
    type SettingValue,
    type TreeState,
} from './types'

/**
 * Pure reducers over the tree. Each returns the next state, or the same state when the change is
 * refused; `*Problem` functions say why, so a screen can show it before the person submits.
 */

let counter = 0
export function treeId(_prefix: string): string {
    if (
        typeof crypto !== 'undefined' &&
        typeof crypto.randomUUID === 'function'
    )
        return crypto.randomUUID()
    counter += 1
    return `id:${Date.now().toString(36)}${counter.toString(36)}`
}

export function createGroupProblem(
    state: TreeState,
    parentId: string,
    name: string
): string | null {
    const parent = groupById(state, parentId)
    if (parent === undefined) return 'Choose a parent group.'
    if (parent.reserved) return 'Reserved groups cannot hold new groups.'
    if (!canNestUnder(state, parentId))
        return 'The tree can be 8 levels deep at most.'
    return nameProblem(state, parentId, slugOf(name))
}

export function createGroup(
    state: TreeState,
    parentId: string,
    name: string,
    description = '',
    projectId: string | null = null
): TreeState {
    if (createGroupProblem(state, parentId, name) !== null) return state
    const slug = slugOf(name)
    return {
        ...state,
        groups: [
            ...state.groups,
            {
                id: treeId('grp'),
                parentId,
                slug,
                name: name.trim(),
                description,
                projectId,
                reserved: false,
            },
        ],
    }
}

/** Why a group cannot be renamed here, or null when it can. */
export function renameGroupProblem(
    state: TreeState,
    groupId: string,
    name: string
): string | null {
    const group = groupById(state, groupId)
    if (group === undefined) return 'Unknown group.'
    if (group.reserved)
        return 'This group is reserved for the platform and cannot be renamed.'
    if (group.parentId === null) return 'The company group cannot be renamed.'
    if (group.projectId !== null)
        return 'This group is a real project. Rename it from the projects list.'
    return nameProblem(state, group.parentId, slugOf(name), groupId)
}

export function renameGroup(
    state: TreeState,
    groupId: string,
    name: string
): TreeState {
    if (renameGroupProblem(state, groupId, name) !== null) return state
    return {
        ...state,
        groups: state.groups.map((entry) =>
            entry.id === groupId
                ? { ...entry, name: name.trim(), slug: slugOf(name) }
                : entry
        ),
    }
}

export function describeGroup(
    state: TreeState,
    groupId: string,
    description: string
): TreeState {
    return {
        ...state,
        groups: state.groups.map((entry) =>
            entry.id === groupId ? { ...entry, description } : entry
        ),
    }
}

export function deleteGroupProblem(
    state: TreeState,
    groupId: string
): string | null {
    const group = groupById(state, groupId)
    if (group === undefined) return 'Unknown group.'
    if (group.parentId === null || group.reserved)
        return 'This group cannot be deleted.'
    if (group.projectId !== null)
        return 'This group is a real project. Delete it from the projects list.'
    if (
        state.groups.some((entry) => entry.parentId === groupId) ||
        state.services.some((entry) => entry.groupId === groupId)
    )
        return 'Move or delete what is inside first.'
    return null
}

/** Only an empty group can be deleted, the way an empty directory can. */
export function deleteGroup(state: TreeState, groupId: string): TreeState {
    if (deleteGroupProblem(state, groupId) !== null) return state
    return dropNode(
        {
            ...state,
            groups: state.groups.filter((entry) => entry.id !== groupId),
        },
        groupId
    )
}

function dropNode(state: TreeState, nodeId: string): TreeState {
    return {
        ...state,
        settings: state.settings.filter((entry) => entry.nodeId !== nodeId),
        environments: state.environments.filter(
            (entry) => entry.nodeId !== nodeId
        ),
        blueprints: state.blueprints.filter((entry) => entry.nodeId !== nodeId),
    }
}

export function assignService(
    state: TreeState,
    service: { id: string; name: string; projectId: string | null },
    groupId: string
): TreeState {
    const existing = serviceById(state, service.id)
    if (existing !== undefined) return state
    const group = groupById(state, groupId)
    if (group === undefined) return state
    const slug = slugOf(service.name)
    if (nameProblem(state, groupId, slug) !== null) return state
    return {
        ...state,
        services: [
            ...state.services,
            {
                id: service.id,
                groupId,
                slug,
                name: service.name,
                projectId: service.projectId,
            },
        ],
    }
}

export function removeService(state: TreeState, serviceId: string): TreeState {
    const { [serviceId]: _gone, ...rest } = state.serviceEnvironments
    return dropNode(
        {
            ...state,
            services: state.services.filter((entry) => entry.id !== serviceId),
            serviceEnvironments: rest,
        },
        serviceId
    )
}

export function moveNode(
    state: TreeState,
    nodeId: string,
    newParentId: string
): TreeState {
    return moveProblem(state, nodeId, newParentId) === null
        ? applyMove(state, nodeId, newParentId)
        : state
}

export function setSetting(
    state: TreeState,
    nodeId: string,
    key: string,
    value: SettingValue,
    options: { enforced?: boolean; envKind?: EnvKind | null } = {}
): TreeState {
    const envKind = options.envKind ?? null
    if (
        keyDef(key) === undefined ||
        validateWrite(state, nodeId, key, value, envKind) !== null
    )
        return state
    const enforced = options.enforced ?? false
    const existing = state.settings.find(
        (entry) =>
            entry.nodeId === nodeId &&
            entry.key === key &&
            entry.envKind === envKind
    )
    if (existing !== undefined) {
        return {
            ...state,
            settings: state.settings.map((entry) =>
                entry.id === existing.id ? { ...entry, value, enforced } : entry
            ),
        }
    }
    return {
        ...state,
        settings: [
            ...state.settings,
            { id: treeId('set'), nodeId, key, value, enforced, envKind },
        ],
    }
}

/**
 * Reset to inherited: remove this level's value so the value above shows through. An entry that
 * also narrows (`allow`) keeps its restriction and only loses its value.
 */
export function removeSetting(
    state: TreeState,
    nodeId: string,
    key: string,
    envKind: EnvKind | null = null
): TreeState {
    const same = (entry: SettingEntry) =>
        entry.nodeId === nodeId &&
        entry.key === key &&
        entry.envKind === envKind
    return {
        ...state,
        settings: state.settings.flatMap((entry) => {
            if (!same(entry)) return [entry]
            if (entry.allow === undefined || entry.allow === null) return []
            return [{ ...entry, value: null as never, enforced: false }]
        }),
    }
}

// ── narrowing ────────────────────────────────────────────────────────────────

/**
 * Why this restriction cannot be written, or null. A restriction must be a subset of what the
 * levels ABOVE allow (it never widens), never empty, must keep every value enforced at or above
 * this level, and a toggle is locked (enforced) instead of narrowed. Violations of an allow are
 * never a reason to refuse it: they are reported afterwards and block deploys.
 */
export function allowProblem(
    state: TreeState,
    nodeId: string,
    key: string,
    allow: Allow,
    ctx: SchemaContext,
    envKind: EnvKind | null = null
): string | null {
    const spec = specOf(key)
    if (spec === undefined) return 'Unknown setting.'
    if (
        groupById(state, nodeId) === undefined &&
        serviceById(state, nodeId) === undefined
    )
        return 'Unknown group or service.'
    const control = spec.control
    if (control.type === 'toggle')
        return 'A toggle cannot be narrowed. Lock it to on or off instead.'
    if (
        spec.narrowable === false ||
        control.type === 'text' ||
        control.type === 'map'
    )
        return 'The choices of this setting cannot be narrowed.'
    const wantsValues =
        control.type === 'select' || control.type === 'multiselect'
    if (wantsValues && allow.kind !== 'values')
        return 'Choose which options stay available.'
    if (!wantsValues && allow.kind !== 'range')
        return 'Set the lowest or highest value that stays available.'

    const above = constraintOf(state, nodeId, key, envKind, false)
    const by = (step: { nodeId: string } | undefined) =>
        step === undefined ? 'the group above' : nameOfNode(state, step.nodeId)
    if (allow.kind === 'values') {
        if (allow.values.length === 0) return 'Keep at least one choice.'
        const universe = baseOptionsOf(spec, state, nodeId, ctx).map(
            (option) => option.value
        )
        if (above.values !== null) {
            const parent = above.values
            const extra = allow.values.find((value) => !parent.includes(value))
            if (extra !== undefined)
                return `"${extra}" is not available here: ${by(above.steps.find((step) => step.allow.kind === 'values'))} already excludes it.`
        } else if (universe.length > 0) {
            const unknown = allow.values.find(
                (value) => !universe.includes(value)
            )
            if (unknown !== undefined)
                return `"${unknown}" is not one of the choices.`
        }
    } else {
        const { min, max } = allow
        if (min === undefined && max === undefined)
            return 'Set the lowest or highest value that stays available.'
        if (
            (min !== undefined && !Number.isFinite(min)) ||
            (max !== undefined && !Number.isFinite(max))
        )
            return 'Use numbers.'
        if (min !== undefined && max !== undefined && min > max)
            return 'The lowest value is above the highest.'
        const parent = above.range
        if (parent !== null) {
            if (
                min !== undefined &&
                parent.min !== undefined &&
                min < parent.min
            )
                return `${by(above.steps.find((step) => step.allow.kind === 'range'))} already requires at least ${String(parent.min)}.`
            if (
                max !== undefined &&
                parent.max !== undefined &&
                max > parent.max
            )
                return `${by(above.steps.find((step) => step.allow.kind === 'range'))} already allows at most ${String(parent.max)}.`
            const effectiveMin = Math.max(
                min ?? -Infinity,
                parent.min ?? -Infinity
            )
            const effectiveMax = Math.min(
                max ?? Infinity,
                parent.max ?? Infinity
            )
            if (effectiveMin > effectiveMax)
                return 'Nothing would be left between the group above and this range.'
        }
    }

    const levels = levelsOf(state, nodeId)
    const probe: Constraint = {
        values: allow.kind === 'values' ? allow.values : null,
        range:
            allow.kind === 'range' ? { min: allow.min, max: allow.max } : null,
        steps: [{ nodeId, allow }],
        empty: false,
    }
    for (const entry of state.settings) {
        const value = entry.value as SettingValue | null | undefined
        if (
            entry.key !== key ||
            !entry.enforced ||
            value === undefined ||
            value === null ||
            !levels.includes(entry.nodeId)
        )
            continue
        if (entry.envKind !== null && entry.envKind !== envKind) continue
        if (!permits(probe, spec, value))
            return `${nameOfNode(state, entry.nodeId)} enforces ${JSON.stringify(value)} here; it must stay allowed.`
    }
    return null
}

/** Narrow the choices below this level. Refused (same state) when `allowProblem` says so. Keeps the value this entry holds. */
export function setAllow(
    state: TreeState,
    nodeId: string,
    key: string,
    allow: Allow,
    envKind: EnvKind | null = null,
    ctx: SchemaContext = EMPTY_CONTEXT
): TreeState {
    if (allowProblem(state, nodeId, key, allow, ctx, envKind) !== null)
        return state
    const existing = state.settings.find(
        (entry) =>
            entry.nodeId === nodeId &&
            entry.key === key &&
            entry.envKind === envKind
    )
    if (existing !== undefined) {
        return {
            ...state,
            settings: state.settings.map((entry) =>
                entry.id === existing.id ? { ...entry, allow } : entry
            ),
        }
    }
    const created = {
        id: treeId('set'),
        nodeId,
        key,
        value: null as never,
        enforced: false,
        envKind,
        allow,
    } satisfies SettingEntry
    return { ...state, settings: [...state.settings, created] }
}

/** Remove this level's restriction. An entry that holds no value is removed whole. */
export function clearAllow(
    state: TreeState,
    nodeId: string,
    key: string,
    envKind: EnvKind | null = null
): TreeState {
    return {
        ...state,
        settings: state.settings.flatMap((entry) => {
            if (!(
                entry.nodeId === nodeId &&
                entry.key === key &&
                entry.envKind === envKind
            ))
                return [entry]
            return hasValue(entry) ? [{ ...entry, allow: null }] : []
        }),
    }
}

export function declareEnvironment(
    state: TreeState,
    nodeId: string,
    draft: EnvironmentDraft
): TreeState {
    if (environmentProblem(state, nodeId, draft) !== null) return state
    const here = state.environments.filter((entry) => entry.nodeId === nodeId)
    const order =
        draft.order ??
        (here.length === 0
            ? 0
            : Math.max(...here.map((entry) => entry.order)) + 1)
    return {
        ...state,
        environments: [
            ...state.environments,
            {
                id: treeId('env'),
                nodeId,
                name: draft.name.trim(),
                kind: draft.kind,
                order,
                enforced: draft.enforced ?? false,
            },
        ],
    }
}

export function removeEnvironment(
    state: TreeState,
    declarationId: string
): TreeState {
    const decl = state.environments.find((entry) => entry.id === declarationId)
    if (decl === undefined) return state
    const chosen = Object.fromEntries(
        Object.entries(state.serviceEnvironments).map(([id, ids]) => [
            id,
            ids.filter((entry) => entry !== declarationId),
        ])
    )
    return {
        ...state,
        environments: state.environments.filter(
            (entry) => entry.id !== declarationId
        ),
        serviceEnvironments: chosen,
    }
}

/** Change one declaration in place: its name, kind, order or enforcement. */
export function updateEnvironment(
    state: TreeState,
    declarationId: string,
    patch: { name?: string; kind?: EnvKind; order?: number; enforced?: boolean }
): TreeState {
    const row = state.environments.find((entry) => entry.id === declarationId)
    if (row === undefined) return state
    const name = patch.name === undefined ? row.name : patch.name.trim()
    if (name !== row.name) {
        const problem = environmentProblem(
            state,
            row.nodeId,
            { name, kind: patch.kind ?? row.kind },
            declarationId
        )
        if (problem !== null) return state
    }
    return {
        ...state,
        environments: state.environments.map((entry) =>
            entry.id === declarationId
                ? {
                      ...entry,
                      name,
                      kind: patch.kind ?? entry.kind,
                      order: patch.order ?? entry.order,
                      enforced: patch.enforced ?? entry.enforced,
                  }
                : entry
        ),
    }
}

export function setServiceEnvironments(
    state: TreeState,
    serviceId: string,
    declarationIds: string[]
): TreeState {
    if (serviceById(state, serviceId) === undefined) return state
    return {
        ...state,
        serviceEnvironments: {
            ...state.serviceEnvironments,
            [serviceId]: declarationIds,
        },
    }
}

export function setBlueprint(
    state: TreeState,
    blueprint: Blueprint
): TreeState {
    const rest = state.blueprints.filter(
        (entry) => entry.nodeId !== blueprint.nodeId
    )
    const empty = Object.values({ ...blueprint, nodeId: null }).every(
        (value) => value === null
    )
    return { ...state, blueprints: empty ? rest : [...rest, blueprint] }
}

export const BLUEPRINT_FIELDS = [
    'stack',
    'primitive',
    'builder',
    'runnerKind',
    'tier',
    'owner',
] as const
export type BlueprintField = (typeof BLUEPRINT_FIELDS)[number]

/**
 * The blueprint a new service here starts with. Fields are inherited one by one: the nearest
 * group that sets a field decides it, and a lower group can set one without freezing the rest.
 */
export function blueprintFor(
    state: TreeState,
    groupId: string
): Blueprint | null {
    const levels = ancestorChain(state, groupId).map((group) => group.id)
    let merged: Blueprint | null = null
    for (const level of levels) {
        const found = state.blueprints.find((entry) => entry.nodeId === level)
        if (found === undefined) continue
        merged ??= {
            nodeId: groupId,
            stack: null,
            primitive: null,
            builder: null,
            runnerKind: null,
            tier: null,
            owner: null,
        }
        for (const field of BLUEPRINT_FIELDS)
            if (found[field] !== null) merged[field] = found[field]
    }
    return merged
}

/** The group whose blueprint sets this field, or null when nobody sets it. */
export function blueprintSource(
    state: TreeState,
    groupId: string,
    field: BlueprintField
): string | null {
    const levels = ancestorChain(state, groupId).map((group) => group.id)
    for (const level of [...levels].reverse()) {
        const found = state.blueprints.find((entry) => entry.nodeId === level)
        if (found !== undefined && found[field] !== null) return level
    }
    return null
}

/** Counts shown in the browser: services in a group and below, and groups below. */
export function countsOf(
    state: TreeState,
    groupId: string
): { services: number; groups: number; depth: number } {
    return {
        services: servicesBelow(state, groupId).length,
        groups: descendantGroups(state, groupId).length,
        depth: depthOf(state, groupId),
    }
}

export { ROOT_ID }

// ── network ──────────────────────────────────────────────────────────────────

export function addPort(
    state: TreeState,
    port: Omit<ServicePort, 'id'>
): TreeState {
    if (
        state.ports.some(
            (entry) =>
                entry.serviceId === port.serviceId &&
                entry.number === port.number &&
                entry.protocol === port.protocol
        )
    )
        return state
    return {
        ...state,
        ports: [...state.ports, { ...port, id: treeId('port') }],
    }
}

export function removePort(state: TreeState, portId: string): TreeState {
    return {
        ...state,
        ports: state.ports.filter((entry) => entry.id !== portId),
        bindings: state.bindings.filter(
            (entry) => entry.providerPortId !== portId
        ),
    }
}

export function addBinding(
    state: TreeState,
    binding: Omit<ServiceBinding, 'id'>
): TreeState {
    const provider = state.ports.find(
        (port) => port.id === binding.providerPortId
    )
    if (provider === undefined || provider.serviceId === binding.consumerId)
        return state
    const exists = state.bindings.some(
        (entry) =>
            entry.consumerId === binding.consumerId &&
            entry.providerPortId === binding.providerPortId &&
            entry.alias === binding.alias
    )
    return exists
        ? state
        : {
              ...state,
              bindings: [...state.bindings, { ...binding, id: treeId('bind') }],
          }
}

export function removeBinding(state: TreeState, bindingId: string): TreeState {
    return {
        ...state,
        bindings: state.bindings.filter((entry) => entry.id !== bindingId),
    }
}

export function addPolicy(
    state: TreeState,
    policy: Omit<NetworkPolicy, 'id'>
): TreeState {
    return {
        ...state,
        policies: [...state.policies, { ...policy, id: treeId('policy') }],
    }
}

export function removePolicy(state: TreeState, policyId: string): TreeState {
    return {
        ...state,
        policies: state.policies.filter((entry) => entry.id !== policyId),
    }
}
