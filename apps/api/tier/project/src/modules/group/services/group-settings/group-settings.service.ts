import { Context, Effect } from 'effect'

import { canonicalJson } from '@deployer/capabilities'
import type {
    GroupSettingAllowView,
    GroupSettingAllowViolation,
    GroupTreeView,
} from '@deployer/project-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectInvalid as GroupInvalid } from '../../../project/domain/project/project.errors'
import {
    constraintFor,
    groupSettingViolations,
    parseAllow,
    summarizeConstraint,
    validateGroupSettingsPatch,
    valueMatchesAllow,
    type AllowLineageEntry,
    type AllowRowInput,
    type SettingRowInput,
} from '../../group-settings-validation/group-setting-allows'
import {
    GroupSettingAllowViolationError,
    GroupSettingEnforcedError,
} from '../../group-settings-validation/group-setting.errors'
import {
    validateGroupSettingRows,
    validateGroupSettingValues,
} from '../../group-settings-validation/group-settings-validation'
import { GroupStore } from '../../repositories/group.repository'

/**
 * A group's own settings, with the ladder and the effective value (`20e-group-settings.md`).
 *
 * Read-only composition over `GroupStore.sync`: the tree already carries every group and every
 * setting row, so the service just walks the lineage. Writes go through the store's own
 * `setSetting`/`resetSetting` or the single transactional `patchSettings`, which enforce the
 * ancestor and allow rules and own the rows.
 */

export type GroupSettingLevel = {
    readonly groupId: string
    readonly name: string
    readonly depth: number
    readonly rows: GroupSettingView[]
}

type GroupSettingView = GroupTreeView['settings'][number]

export type GroupEffectiveValue = {
    readonly key: string
    readonly value: unknown
    readonly sourceGroupId: string
    readonly sourceGroupName: string
    readonly enforced: boolean
    readonly enforcedByGroupId: string | null
}

export type GroupSettingsView = {
    readonly groupId: string
    readonly levels: GroupSettingLevel[]
    readonly values: GroupEffectiveValue[]
    readonly allows?: GroupSettingAllowView[]
    readonly violations?: GroupSettingAllowViolation[]
    readonly etag: string
}

export type GroupSettingsExplainAction =
    'set' | 'enforced' | 'skip-locked' | 'skip-excluded' | 'narrowed' | 'unset'

export type GroupSettingsExplain = {
    readonly key: string
    readonly value: unknown
    readonly sourceGroupId: string | null
    readonly steps: {
        readonly groupId: string
        readonly name: string
        readonly action: GroupSettingsExplainAction
        readonly value?: unknown
        readonly allow?: GroupTreeView['allows'][number]['allow']
    }[]
    readonly allow?: GroupTreeView['allows'][number]['allow'] | null
    readonly allowed?: GroupTreeView['allows'][number]['allow'] | null
    readonly violations?: GroupSettingAllowViolation[]
}

export type GroupSettingsShape = {
    readonly read: (
        ownerId: string,
        groupId: string,
        envKind?: string | null
    ) => Effect.Effect<GroupSettingsView, unknown, GroupStore | DatabasePort>
    readonly patch: (
        ownerId: string,
        groupId: string,
        input: {
            readonly set: Readonly<Record<string, unknown>>
            readonly unset: readonly string[]
            readonly enforced: boolean
            readonly envKind?: string | null
            readonly expectedEtag?: string
        }
    ) => Effect.Effect<GroupSettingsView, unknown, GroupStore | DatabasePort>
    readonly explain: (
        ownerId: string,
        groupId: string,
        key: string,
        envKind?: string | null
    ) => Effect.Effect<GroupSettingsExplain, unknown, GroupStore | DatabasePort>
    readonly violations: (
        ownerId: string,
        groupId: string,
        envKind?: string | null
    ) => Effect.Effect<
        { readonly items: GroupSettingAllowViolation[] },
        unknown,
        GroupStore | DatabasePort
    >
}

function lineageOf(
    tree: GroupTreeView,
    groupId: string
): (AllowLineageEntry & { depth: number })[] {
    const byId = new Map(tree.groups.map((group) => [group.id, group]))
    const lineage: (AllowLineageEntry & { depth: number })[] = []
    let current: string | null = groupId
    const seen = new Set<string>()
    while (current !== null && !seen.has(current)) {
        seen.add(current)
        const group = byId.get(current)
        if (group === undefined) break
        lineage.unshift({
            id: group.id,
            name: group.name,
            parentId: group.parentId,
            depth: 0,
        })
        current = group.parentId
    }
    return lineage.map((entry, depth) => ({ ...entry, depth }))
}

function etagOf(
    rows: readonly GroupSettingView[],
    allows: readonly GroupSettingAllowView[],
    lineageIds: readonly string[]
): string {
    const relevant = rows
        .filter((row) => lineageIds.includes(row.groupId))
        .map(
            (row) =>
                [row.id, row.key, row.value, row.enforced, row.envKind] as const
        )
        .sort((left, right) => left[0].localeCompare(right[0]))
    const relevantAllows = allows
        .filter((row) => lineageIds.includes(row.groupId))
        .map(
            (row) =>
                [row.id, row.groupId, row.key, row.allow, row.envKind] as const
        )
        .sort((left, right) => left[0].localeCompare(right[0]))
    return canonicalJson([relevant, relevantAllows])
}

function allowRowsOf(
    tree: GroupTreeView
): readonly (AllowRowInput & { id: string })[] {
    return tree.allows.map((row) => ({
        id: row.id,
        groupId: row.groupId,
        key: row.key,
        envKind: row.envKind,
        allow: row.allow,
    }))
}

function settingRowsOf(
    tree: GroupTreeView
): readonly (SettingRowInput & { id: string })[] {
    return tree.settings.map((row) => ({
        id: row.id,
        groupId: row.groupId,
        key: row.key,
        value: row.value,
        enforced: row.enforced,
        envKind: row.envKind,
    }))
}

function computeEffective(
    tree: GroupTreeView,
    lineage: readonly AllowLineageEntry[],
    environmentKind: string | null = null
): GroupEffectiveValue[] {
    const order = new Map(lineage.map((entry, depth) => [entry.id, depth]))
    const names = new Map(lineage.map((entry) => [entry.id, entry.name]))
    const rows = tree.settings
        .filter(
            (row) =>
                order.has(row.groupId) &&
                (row.envKind === null ||
                    (environmentKind !== null &&
                        row.envKind === environmentKind))
        )
        .sort(
            (left, right) =>
                (order.get(left.groupId) ?? 0) -
                    (order.get(right.groupId) ?? 0) ||
                Number(left.envKind !== null) - Number(right.envKind !== null)
        )
    const byKey = new Map<string, typeof rows>()
    for (const row of rows) {
        byKey.set(row.key, [...(byKey.get(row.key) ?? []), row])
    }
    const effective = new Map<string, GroupEffectiveValue>()
    const targetId = lineage.at(-1)?.id ?? null
    for (const [key, keyRows] of byKey) {
        const constraint = constraintFor({
            lineage,
            allows: tree.allows,
            key,
            envKind: environmentKind,
        })
        const enforced = keyRows.filter((row) => row.enforced).reverse()
        const nearest = [...keyRows].reverse()
        let chosen: (typeof rows)[number] | undefined
        for (const row of enforced) {
            if (valueMatchesAllow(constraint, row.value)) {
                chosen = row
                break
            }
            if (row.groupId === targetId) {
                chosen = row
                break
            }
        }
        if (chosen === undefined) {
            for (const row of nearest) {
                if (valueMatchesAllow(constraint, row.value)) {
                    chosen = row
                    break
                }
                if (row.groupId === targetId) {
                    chosen = row
                    break
                }
            }
        }
        if (chosen === undefined) continue
        effective.set(key, {
            key,
            value: chosen.value,
            sourceGroupId: chosen.groupId,
            sourceGroupName: names.get(chosen.groupId) ?? '',
            enforced: chosen.enforced,
            enforcedByGroupId: chosen.enforced ? chosen.groupId : null,
        })
    }
    return [...effective.values()].sort((left, right) =>
        left.key < right.key ? -1 : left.key > right.key ? 1 : 0
    )
}

function violationsFor(
    tree: GroupTreeView,
    groupId: string,
    envKind: string | null
): GroupSettingAllowViolation[] {
    return groupSettingViolations({
        groups: tree.groups,
        settings: settingRowsOf(tree),
        allows: allowRowsOf(tree),
        targetGroupId: groupId,
        envKind,
    })
}

export class GroupSettingsService extends Context.Service<
    GroupSettingsService,
    GroupSettingsShape
>()('project/GroupSettingsService') {
    static readonly live = class GroupSettingsServiceImpl implements GroupSettingsShape {
        read(
            ownerId: string,
            groupId: string,
            envKind: string | null = null
        ): ReturnType<GroupSettingsShape['read']> {
            return Effect.gen(function* () {
                const store = yield* GroupStore
                const tree = yield* store.sync(ownerId)
                const lineage = lineageOf(tree, groupId)
                if (lineage.length === 0) {
                    return yield* Effect.fail(
                        new GroupInvalid({
                            reason: `Group '${groupId}' was not found`,
                        })
                    )
                }
                const lineageIds = lineage.map((entry) => entry.id)
                const levels: GroupSettingLevel[] = lineage.map(
                    (entry, depth) => ({
                        groupId: entry.id,
                        name: entry.name,
                        depth,
                        rows: tree.settings.filter(
                            (row) => row.groupId === entry.id
                        ),
                    })
                )
                const allowRows = allowRowsOf(tree)
                const allowedIds = new Set(lineageIds)
                const allows = allowRows
                    .filter(
                        (row) =>
                            allowedIds.has(row.groupId) &&
                            parseAllow(row.allow).ok
                    )
                    .map((row): GroupSettingAllowView => {
                        const parsed = parseAllow(row.allow)
                        return {
                            id: row.id,
                            groupId: row.groupId,
                            key: row.key,
                            envKind: row.envKind,
                            allow: parsed.ok
                                ? parsed.allow
                                : { kind: 'values', values: [] },
                        }
                    })
                return {
                    groupId,
                    levels,
                    values: computeEffective(tree, lineage, envKind),
                    allows,
                    violations: violationsFor(tree, groupId, envKind),
                    etag: etagOf(tree.settings, allows, lineageIds),
                }
            })
        }

        patch(
            ownerId: string,
            groupId: string,
            input: {
                readonly set: Readonly<Record<string, unknown>>
                readonly unset: readonly string[]
                readonly enforced: boolean
                readonly envKind?: string | null
                readonly expectedEtag?: string
            }
        ): ReturnType<GroupSettingsShape['patch']> {
            return Effect.gen(function* () {
                const store = yield* GroupStore
                const before = yield* store.sync(ownerId)
                const lineage = lineageOf(before, groupId)
                if (lineage.length === 0) {
                    return yield* Effect.fail(
                        new GroupInvalid({
                            reason: `Group '${groupId}' was not found`,
                        })
                    )
                }
                const lineageIds = lineage.map((entry) => entry.id)
                const beforeAllows = allowRowsOf(before)
                const beforeAllView: GroupSettingAllowView[] = before.allows
                if (
                    input.expectedEtag !== undefined &&
                    input.expectedEtag !==
                        etagOf(before.settings, beforeAllView, lineageIds)
                ) {
                    return yield* Effect.fail(
                        new GroupInvalid({
                            reason: 'These settings changed since you loaded them; reload before saving.',
                        })
                    )
                }

                const envKind = input.envKind ?? null
                const problems = validateGroupSettingRows(
                    Object.keys(input.set).map((key) => ({
                        groupId,
                        key,
                        envKind,
                    }))
                )
                if (problems.length > 0) {
                    return yield* Effect.fail(
                        new GroupInvalid({
                            reason: problems[0] ?? 'Invalid group settings.',
                        })
                    )
                }

                // The key is declared; now the VALUE must satisfy its control and rules. A group
                // default flows to every service below it, so accepting a wrong type here hides
                // the mistake until a descendant deploy.
                const valueProblems = validateGroupSettingValues(input.set)
                if (valueProblems.length > 0) {
                    return yield* Effect.fail(
                        new GroupInvalid({
                            reason: valueProblems.slice(0, 3).join(' '),
                        })
                    )
                }

                // Validate the whole proposed change before touching a row: a rejected patch
                // must leave every stored value, enforcement and etag unchanged.
                const rejection = validateGroupSettingsPatch({
                    lineage,
                    settings: settingRowsOf(before),
                    allows: beforeAllows,
                    groupId,
                    groupName: lineage.at(-1)?.name ?? groupId,
                    envKind,
                    set: input.set,
                    unset: input.unset,
                })
                if (rejection !== null) {
                    return yield* Effect.fail(
                        rejection.kind === 'allow'
                            ? new GroupSettingAllowViolationError({
                                  violation: rejection.violation,
                              })
                            : new GroupSettingEnforcedError({
                                  enforced: rejection.enforced,
                              })
                    )
                }

                const storeWithPatch = store as typeof store & {
                    patchSettings?: (
                        owner: string,
                        patch: {
                            groupId: string
                            set: Readonly<Record<string, unknown>>
                            unset: readonly string[]
                            enforced: boolean
                            envKind: string | null
                        }
                    ) => Effect.Effect<unknown, unknown, DatabasePort>
                }
                if (typeof storeWithPatch.patchSettings === 'function') {
                    yield* storeWithPatch.patchSettings(ownerId, {
                        groupId,
                        set: input.set,
                        unset: input.unset,
                        enforced: input.enforced,
                        envKind,
                    })
                } else {
                    for (const [key, value] of Object.entries(input.set)) {
                        yield* store.setSetting(ownerId, {
                            groupId,
                            key,
                            value,
                            enforced: input.enforced,
                            envKind,
                        })
                    }
                    for (const key of input.unset) {
                        const row = before.settings.find(
                            (entry) =>
                                entry.groupId === groupId &&
                                entry.key === key &&
                                entry.envKind === envKind
                        )
                        if (row === undefined) continue
                        yield* store.resetSetting(ownerId, row.id)
                    }
                }

                const after = yield* store.sync(ownerId)
                const afterLineage = lineageOf(after, groupId)
                const afterLineageIds = afterLineage.map((entry) => entry.id)
                const afterAllowView: GroupSettingAllowView[] = after.allows
                return {
                    groupId,
                    levels: afterLineage.map((entry, depth) => ({
                        groupId: entry.id,
                        name: entry.name,
                        depth,
                        rows: after.settings.filter(
                            (row) => row.groupId === entry.id
                        ),
                    })),
                    values: computeEffective(after, afterLineage, envKind),
                    allows: afterAllowView,
                    violations: violationsFor(after, groupId, envKind),
                    etag: etagOf(
                        after.settings,
                        afterAllowView,
                        afterLineageIds
                    ),
                }
            })
        }

        explain(
            ownerId: string,
            groupId: string,
            key: string,
            envKind: string | null = null
        ): ReturnType<GroupSettingsShape['explain']> {
            return Effect.gen(function* () {
                const store = yield* GroupStore
                const tree = yield* store.sync(ownerId)
                const lineage = lineageOf(tree, groupId)
                if (lineage.length === 0) {
                    return yield* Effect.fail(
                        new GroupInvalid({
                            reason: `Group '${groupId}' was not found`,
                        })
                    )
                }
                const order = new Map(
                    lineage.map((entry, depth) => [entry.id, depth])
                )
                const rows = tree.settings
                    .filter(
                        (row) =>
                            row.key === key &&
                            order.has(row.groupId) &&
                            (row.envKind === null ||
                                (envKind !== null && row.envKind === envKind))
                    )
                    .sort(
                        (left, right) =>
                            (order.get(left.groupId) ?? 0) -
                                (order.get(right.groupId) ?? 0) ||
                            Number(left.envKind !== null) -
                                Number(right.envKind !== null)
                    )
                const constraint = constraintFor({
                    lineage,
                    allows: tree.allows,
                    key,
                    envKind,
                })
                const targetId = lineage.at(-1)?.id ?? groupId
                let selected: GroupSettingView | null = null
                const steps: GroupSettingsExplain['steps'] = []
                for (const group of lineage) {
                    const allowsHere = constraint.steps.filter(
                        (step) => step.groupId === group.id
                    )
                    if (allowsHere.length > 0) {
                        const groupConstraint = constraintFor({
                            lineage: [group],
                            allows: tree.allows,
                            key,
                            envKind,
                        })
                        const allow = summarizeConstraint(groupConstraint)
                        if (allow !== null) {
                            steps.push({
                                groupId: group.id,
                                name: group.name,
                                action: 'narrowed',
                                allow,
                            })
                        }
                    }
                    for (const row of rows.filter(
                        (entry) => entry.groupId === group.id
                    )) {
                        const name =
                            lineage.find((entry) => entry.id === row.groupId)
                                ?.name ?? row.groupId
                        if (selected?.enforced) {
                            steps.push({
                                groupId: row.groupId,
                                name,
                                action: 'skip-locked',
                            })
                            continue
                        }
                        const permitted = valueMatchesAllow(
                            constraint,
                            row.value
                        )
                        if (!permitted && row.groupId !== targetId) {
                            steps.push({
                                groupId: row.groupId,
                                name,
                                action: 'skip-excluded',
                                value: row.value,
                            })
                            continue
                        }
                        selected = row
                        steps.push({
                            groupId: row.groupId,
                            name,
                            action: row.enforced ? 'enforced' : 'set',
                            value: row.value,
                        })
                    }
                }
                if (rows.length === 0) {
                    steps.push({
                        groupId,
                        name:
                            lineage.find((entry) => entry.id === groupId)
                                ?.name ?? groupId,
                        action: 'unset',
                    })
                }
                const allowSummary = summarizeConstraint(constraint)
                const violations = violationsFor(tree, groupId, envKind).filter(
                    (violation) => violation.key === key
                )
                return {
                    key,
                    value: selected?.value ?? null,
                    sourceGroupId: selected?.groupId ?? null,
                    steps,
                    ...(allowSummary === null
                        ? {}
                        : { allow: allowSummary, allowed: allowSummary }),
                    violations,
                }
            })
        }

        violations(
            ownerId: string,
            groupId: string,
            envKind: string | null = null
        ): ReturnType<GroupSettingsShape['violations']> {
            return Effect.gen(function* () {
                const store = yield* GroupStore
                const tree = yield* store.sync(ownerId)
                const lineage = lineageOf(tree, groupId)
                if (lineage.length === 0) {
                    return yield* Effect.fail(
                        new GroupInvalid({
                            reason: `Group '${groupId}' was not found`,
                        })
                    )
                }
                return { items: violationsFor(tree, groupId, envKind) }
            })
        }
    }
}
