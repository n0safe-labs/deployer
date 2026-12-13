import {
    BUILDER_KINDS,
    needsBuild,
    triggersFor,
    type BuilderKind,
    type Trigger,
} from '@/domains/source/model'
import {
    RUNNER_ENGINES,
    runnerSupports,
    type RestartPolicy,
    type RunnerEngine,
} from '@/domains/source/models/runner'
import { resolveSetting } from '@/domains/tree/settings-previews/settings'
import type { SettingValue, TreeState } from '@/domains/tree/core/types'

import { primitiveInfo, type RolloutStrategy } from '../../core/types'

import type { ComponentDraft } from '../../create/create-draft'

/**
 * What a new service starts with: the settings of the group it is created in, resolved down the
 * tree. A group has no template to edit; it has settings, and a new service reads them once.
 *
 * Nothing here writes back. The sheet applies these to the drafts, and when the person picks another
 * group it applies the new ones, but only to fields they have not edited by hand.
 */

export interface GroupDefaults {
    builder: BuilderKind | null
    trigger: Trigger | null
    engine: RunnerEngine | null
    restart: RestartPolicy | null
    nonRoot: boolean | null
    readOnlyRoot: boolean | null
    rollout: RolloutStrategy | null
}

const TRIGGERS: readonly Trigger[] = [
    'push',
    'tag',
    'new-image',
    'upstream',
    'manual',
]
const RESTARTS: readonly RestartPolicy[] = ['on-failure', 'always', 'never']
const ROLLOUTS: readonly RolloutStrategy[] = [
    'rolling',
    'recreate',
    'blue-green',
    'canary',
]

function choice<T extends string>(
    value: SettingValue | undefined,
    options: readonly T[]
): T | null {
    return options.find((entry) => entry === value) ?? null
}

function flag(value: SettingValue | undefined): boolean | null {
    return typeof value === 'boolean' ? value : null
}

/** The inherited values for a group. A null means no group above sets it, so the built-in value stays. */
export function groupDefaults(
    state: TreeState,
    groupId: string
): GroupDefaults {
    const read = (key: string) => resolveSetting(state, groupId, key)?.value
    return {
        builder: choice(
            read('source.builder'),
            BUILDER_KINDS.map((entry) => entry.value)
        ),
        trigger: choice(read('source.trigger'), TRIGGERS),
        engine: choice(
            read('runner.engine'),
            RUNNER_ENGINES.map((entry) => entry.value)
        ),
        restart: choice(read('runner.restart'), RESTARTS),
        nonRoot: flag(read('runner.nonRoot')),
        readOnlyRoot: flag(read('runner.readOnlyRoot')),
        rollout: choice(read('releases.rollout'), ROLLOUTS),
    }
}

/** The draft fields that follow group settings. */
export interface DraftFields {
    builder: BuilderKind
    trigger: Trigger
    engine: RunnerEngine
    restart: RestartPolicy
    nonRoot: boolean
    readOnlyRoot: boolean
    rollout: RolloutStrategy
}

const FIELD_KEYS = [
    'builder',
    'trigger',
    'engine',
    'restart',
    'nonRoot',
    'readOnlyRoot',
    'rollout',
] as const

export function fieldsOf(draft: ComponentDraft): DraftFields {
    return {
        builder: draft.build.builder,
        trigger: draft.source.trigger,
        engine: draft.runner.engine,
        restart: draft.runner.restart,
        nonRoot: draft.runner.nonRoot,
        readOnlyRoot: draft.runner.readOnlyRoot,
        rollout: draft.rollout,
    }
}

function withFields(
    draft: ComponentDraft,
    fields: DraftFields
): ComponentDraft {
    return {
        ...draft,
        build: { ...draft.build, builder: fields.builder },
        source: { ...draft.source, trigger: fields.trigger },
        runner: {
            ...draft.runner,
            engine: fields.engine,
            restart: fields.restart,
            nonRoot: fields.nonRoot,
            readOnlyRoot: fields.readOnlyRoot,
        },
        rollout: fields.rollout,
    }
}

/**
 * What the group's defaults mean for this component, falling back to `builtin` for anything that
 * does not apply: no builder for an image, no restart policy for a job, no hardening that would
 * break a database.
 */
function targetFields(
    draft: ComponentDraft,
    defaults: GroupDefaults,
    builtin: DraftFields
): DraftFields {
    const info = primitiveInfo(draft.primitive)
    const builds = needsBuild(draft.source) && draft.primitive !== 'static-site'
    return {
        builder:
            builds && defaults.builder !== null
                ? defaults.builder
                : builtin.builder,
        trigger:
            defaults.trigger !== null &&
            triggersFor(draft.source.provider).includes(defaults.trigger)
                ? defaults.trigger
                : builtin.trigger,
        engine: defaults.engine ?? builtin.engine,
        restart:
            defaults.restart !== null &&
            runnerSupports(draft.runner.kind).restart
                ? defaults.restart
                : builtin.restart,
        nonRoot:
            defaults.nonRoot !== null && !info.stateful
                ? defaults.nonRoot
                : builtin.nonRoot,
        readOnlyRoot:
            defaults.readOnlyRoot !== null && !info.stateful
                ? defaults.readOnlyRoot
                : builtin.readOnlyRoot,
        rollout:
            defaults.rollout !== null && !info.stateful
                ? defaults.rollout
                : builtin.rollout,
    }
}

/** What a draft started with and what the group last gave it, to tell an edit from a default. */
export interface Tracked {
    builtin: DraftFields
    applied: DraftFields
}

/** A fresh draft, given the group's defaults. */
export function startDraft(
    draft: ComponentDraft,
    defaults: GroupDefaults
): { draft: ComponentDraft; tracked: Tracked } {
    const builtin = fieldsOf(draft)
    const applied = targetFields(draft, defaults, builtin)
    return { draft: withFields(draft, applied), tracked: { builtin, applied } }
}

/**
 * The group changed: give the draft the new group's defaults, field by field, but only where the
 * person has not changed the field since the last defaults were applied.
 */
export function retargetDraft(
    draft: ComponentDraft,
    tracked: Tracked,
    defaults: GroupDefaults
): { draft: ComponentDraft; tracked: Tracked } {
    const current = fieldsOf(draft)
    const target = targetFields(draft, defaults, tracked.builtin)
    const next: Record<string, unknown> = { ...current }
    const applied: Record<string, unknown> = { ...tracked.applied }
    for (const key of FIELD_KEYS) {
        if (current[key] !== tracked.applied[key]) continue
        next[key] = target[key]
        applied[key] = target[key]
    }
    return {
        draft: withFields(draft, next as unknown as DraftFields),
        tracked: {
            builtin: tracked.builtin,
            applied: applied as unknown as DraftFields,
        },
    }
}
