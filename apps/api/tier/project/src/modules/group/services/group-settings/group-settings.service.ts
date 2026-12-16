import { Context, Effect } from 'effect'

import { canonicalJson } from '@deployer/capabilities'
import type {
    GroupSettingView,
    GroupTreeView,
} from '@deployer/project-contracts'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectInvalid as GroupInvalid } from '../../../project/domain/project/project.errors'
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
 * `setSetting`/`resetSetting`, which enforce the ancestor rule and own the rows.
 */

export type GroupSettingLevel = {
    readonly groupId: string
    readonly name: string
    readonly depth: number
    readonly rows: GroupSettingView[]
}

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
    readonly etag: string
}

export type GroupSettingsExplain = {
    readonly key: string
    readonly value: unknown
    readonly sourceGroupId: string | null
    readonly steps: {
        readonly groupId: string
        readonly name: string
        readonly action: 'set' | 'enforced' | 'skip-locked' | 'unset'
        readonly value?: unknown
    }[]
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
            readonly expectedEtag?: string
        }
    ) => Effect.Effect<GroupSettingsView, unknown, GroupStore | DatabasePort>
    readonly explain: (
        ownerId: string,
        groupId: string,
        key: string,
        envKind?: string | null
    ) => Effect.Effect<GroupSettingsExplain, unknown, GroupStore | DatabasePort>
}

function lineageOf(
    tree: GroupTreeView,
    groupId: string
): { id: string; name: string; parentId: string | null }[] {
    const byId = new Map(tree.groups.map((group) => [group.id, group]))
    const lineage: { id: string; name: string; parentId: string | null }[] = []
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
        })
        current = group.parentId
    }
    return lineage
}

function etagOf(
    rows: readonly GroupSettingView[],
    lineageIds: readonly string[]
): string {
    const relevant = rows
        .filter((row) => lineageIds.includes(row.groupId))
        .map(
            (row) =>
                [row.id, row.key, row.value, row.enforced, row.envKind] as const
        )
        .sort((left, right) => left[0].localeCompare(right[0]))
    return canonicalJson(relevant)
}

function computeEffective(
    tree: GroupTreeView,
    lineage: readonly { id: string; name: string }[],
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
    const effective = new Map<string, GroupEffectiveValue>()
    const enforced = new Map<string, GroupSettingView>()

    for (const row of rows) {
        if (row.enforced) enforced.set(row.key, row)
        if (enforced.has(row.key)) continue
        effective.set(row.key, {
            key: row.key,
            value: row.value,
            sourceGroupId: row.groupId,
            sourceGroupName: names.get(row.groupId) ?? '',
            enforced: false,
            enforcedByGroupId: null,
        })
    }
    for (const row of enforced.values()) {
        effective.set(row.key, {
            key: row.key,
            value: row.value,
            sourceGroupId: row.groupId,
            sourceGroupName: names.get(row.groupId) ?? '',
            enforced: true,
            enforcedByGroupId: row.groupId,
        })
    }
    return [...effective.values()].sort((left, right) =>
        left.key < right.key ? -1 : left.key > right.key ? 1 : 0
    )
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
                return {
                    groupId,
                    levels,
                    values: computeEffective(tree, lineage, envKind),
                    etag: etagOf(tree.settings, lineageIds),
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
                if (
                    input.expectedEtag !== undefined &&
                    input.expectedEtag !== etagOf(before.settings, lineageIds)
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

                const after = yield* store.sync(ownerId)
                const afterLineage = lineageOf(after, groupId)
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
                    values: computeEffective(after, afterLineage),
                    etag: etagOf(
                        after.settings,
                        afterLineage.map((entry) => entry.id)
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
                const order = new Map(
                    lineage.map((entry, depth) => [entry.id, depth])
                )
                const rows = tree.settings
                    .filter(
                        (row) =>
                            row.key === key &&
                            row.envKind === envKind &&
                            order.has(row.groupId)
                    )
                    .sort(
                        (left, right) =>
                            (order.get(left.groupId) ?? 0) -
                            (order.get(right.groupId) ?? 0)
                    )
                let selected: GroupSettingView | null = null
                const steps: GroupSettingsExplain['steps'] = []
                for (const row of rows) {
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
                    selected = row
                    steps.push({
                        groupId: row.groupId,
                        name,
                        action: row.enforced ? 'enforced' : 'set',
                        value: row.value,
                    })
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
                return {
                    key,
                    value: selected?.value ?? null,
                    sourceGroupId: selected?.groupId ?? null,
                    steps,
                }
            })
        }
    }
}
