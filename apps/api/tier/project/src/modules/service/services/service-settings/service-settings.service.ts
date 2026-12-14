import { Context, Effect } from 'effect'

import { capabilitiesOfRole } from '@deployer/auth/authz'
import {
    ABSENT,
    availabilityOf,
    canonicalJson,
    approvalItem,
    diffWorkloads,
    containsSettingValue,
    explainSetting,
    resolveSettings,
    validateSettings,
    type CapabilityFacts,
    type MaybeValue,
    type ResolutionIssue,
    type BlockedItem,
    type ImpactReport,
    type ResolutionStep,
    type SettingLayer,
    type WorkloadArtifacts,
    type SettingLayerId,
} from '@deployer/capabilities'
import type { SettingSpec } from '@deployer/capabilities'
import {
    SETTING_SPECS,
    SETTING_SPEC_BY_KEY,
    PROMOTION_ROLE_VALUES,
    evaluatePromotion,
    resolvePromotionPolicy,
    type PromotionRole,
    type PromotionTargetKind,
} from '@deployer/contracts-entities'

import {
    ProjectConflict,
    ProjectForbidden,
    ProjectInvalid,
} from '@/modules/project/domain/project/project.errors'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ServiceSettingsRepository,
    type ServiceSettingsContext,
} from '../../repositories/service-settings.repository'

/** One key in the read model. A secret reports presence only. */
export type ServiceSettingView = {
    readonly key: string
    /** False when `appliesWhen` does not hold: the form does not render it. */
    readonly visible: boolean
    /** Set when the field is visible but the current profile cannot honour it. */
    readonly disabledReason?: string
    readonly set: boolean
    readonly value?: unknown
    readonly secret: boolean
    readonly source: SettingLayerId | null
    /** The level's display name (a group's name, "This service", the environment kind). */
    readonly sourceLabel?: string
    readonly sourceLevelId?: string
    readonly locked: boolean
    readonly lockedBy?: SettingLayerId
}

export type ServiceSettingsView = {
    readonly values: ServiceSettingView[]
    readonly issues: ResolutionIssue[]
    readonly etag: string
    /** The promotion gate as the server resolves it; the UI reads this, never the raw keys. */
    readonly promotion?: ServicePromotionPolicyView
}

/** One caller's answer to "may I promote?", built from the resolved policy. */
export type ServicePromotionPolicyView = {
    readonly enabled: boolean
    readonly allowedRoles: PromotionRole[]
    readonly targetKinds: PromotionTargetKind[]
    readonly viewerRole: PromotionRole | null
    readonly canPromote: boolean
    /** Why `canPromote` is false; absent when the caller may promote. */
    readonly disabledReason?: string
}

export type ServiceSettingsReadOptions = {
    /** The environment KIND whose overrides apply (production, staging…). Null reads service scope. */
    readonly environmentKind?: string | null
    /** The caller, so the view can answer `canPromote` for THIS account. */
    readonly requesterId?: string | null
}

export type ServiceSettingsPatchOptions = ServiceSettingsReadOptions & {
    readonly set: Readonly<Record<string, unknown>>
    readonly unset: readonly string[]
    /** The etag the operator read; a mismatch is a conflict, not a silent last-write-wins. */
    readonly expectedEtag?: string
}

export type ServiceSettingsServiceShape = {
    readonly read: (
        serviceId: string,
        options?: ServiceSettingsReadOptions
    ) => Effect.Effect<
        ServiceSettingsView,
        unknown,
        DatabasePort | ServiceSettingsRepository
    >
    readonly patch: (
        serviceId: string,
        options: ServiceSettingsPatchOptions
    ) => Effect.Effect<
        ServiceSettingsView,
        unknown,
        DatabasePort | ServiceSettingsRepository
    >
    readonly preview: (
        serviceId: string,
        options: ServiceSettingsPatchOptions
    ) => Effect.Effect<
        ImpactReport,
        unknown,
        DatabasePort | ServiceSettingsRepository
    >
    readonly explain: (
        serviceId: string,
        key: string,
        options?: ServiceSettingsReadOptions
    ) => Effect.Effect<
        {
            readonly key: string
            readonly value?: unknown
            readonly source: SettingLayerId | null
            readonly steps: {
                readonly layer: SettingLayerId
                readonly action: ResolutionStep['action']
                readonly value?: unknown
                readonly why: string
            }[]
        },
        unknown,
        DatabasePort | ServiceSettingsRepository
    >
}

const specs: readonly SettingSpec[] = SETTING_SPECS

const OWNER_ONLY_PROMOTION_REASON =
    'Only a project owner can change the promotion policy.'

/** A stored role is data: only a declared promotion role can answer the gate. */
const asPromotionRole = (role: string | null): PromotionRole | null =>
    role !== null && PROMOTION_ROLE_VALUES.some((value) => value === role)
        ? (role as PromotionRole)
        : null

const etagOf = (context: ServiceSettingsContext): string =>
    `${String(context.maxVersion)}:${String(context.values.length)}`

const factsOf = (
    context: ServiceSettingsContext,
    environmentKind: string | null
): CapabilityFacts => ({
    runner: context.blueprint?.runnerKind ?? 'swarm',
    builder: context.service?.builderId ?? 'dockerfile',
    stack: context.blueprint?.stack ?? null,
    primitive: (context.blueprint?.primitive ??
        'api') as CapabilityFacts['primitive'],
    // No environment selected must not evaluate as production; 'custom' is
    // the neutral kind with no production-only capability assumptions.
    environmentKind: (environmentKind ??
        'custom') as CapabilityFacts['environmentKind'],
    swarm: (context.blueprint?.runnerKind ?? 'swarm') === 'swarm',
    tls: true,
    traefikVersion: '3.6',
    nodeCount: 1,
    providers: context.service === null ? [] : [context.service.providerId],
    requesterRole: null,
    soleMember: false,
})

/**
 * Build the layers the resolver reads.
 *
 * Root group is the project; the groups below it merge nearest-wins into one `group` layer, with
 * `enforced` unioned. Service rows and the selected environment's rows come last.
 */
function layersOf(
    context: ServiceSettingsContext,
    environmentKind: string | null
): readonly SettingLayer[] {
    const defaults: Record<string, MaybeValue> = {}
    for (const spec of specs) {
        if (spec.default !== undefined) defaults[spec.key] = spec.default
    }

    // One layer per group in the lineage: the ladder stays visible in provenance and explain
    // instead of collapsing every group into one anonymous layer.
    const allowsByDepth = new Map<
        number,
        Record<string, NonNullable<SettingLayer['allows']>[string]>
    >()
    for (const row of context.allows) {
        const at = allowsByDepth.get(row.depth) ?? {}
        at[row.key] = row.allow as NonNullable<SettingLayer['allows']>[string]
        allowsByDepth.set(row.depth, at)
    }
    const depths = [
        ...new Set(context.groupSettings.map((row) => row.depth)),
    ].sort((left, right) => left - right)
    const groupLayers: SettingLayer[] = depths.map((depth) => {
        const rows = context.groupSettings
            .filter(
                (row) =>
                    row.depth === depth &&
                    // An environment-specific group default applies to that environment only;
                    // with no environment selected only the unscoped rows are in play.
                    (row.envKind === null ||
                        (environmentKind !== null &&
                            row.envKind === environmentKind))
            )
            // Unscoped first, the environment row last: inside one group the specific value wins.
            .sort(
                (left, right) =>
                    Number(left.envKind !== null) -
                    Number(right.envKind !== null)
            )
        const values: Record<string, MaybeValue> = {}
        for (const row of rows) values[row.key] = row.value as MaybeValue
        const allows = allowsByDepth.get(depth)
        return {
            id: depth === 0 ? 'project' : 'group',
            ...(rows[0]?.groupName === undefined
                ? {}
                : { label: rows[0].groupName }),
            ...(rows[0]?.groupId === undefined
                ? {}
                : { levelId: rows[0].groupId }),
            values,
            enforced: rows.filter((row) => row.enforced).map((row) => row.key),
            ...(allows === undefined ? {} : { allows }),
        }
    })

    const service: Record<string, MaybeValue> = {}
    for (const row of context.values.filter(
        (entry) => entry.envKind === null
    )) {
        service[row.key] = row.value as MaybeValue
    }
    const environment: Record<string, MaybeValue> = {}
    if (environmentKind !== null) {
        for (const row of context.values.filter(
            (entry) => entry.envKind === environmentKind
        )) {
            environment[row.key] = row.value as MaybeValue
        }
    }

    return [
        { id: 'default', values: defaults },
        ...groupLayers,
        { id: 'service', label: 'This service', values: service },
        {
            id: 'environment',
            label: environmentKind ?? 'Environment',
            values: environment,
        },
    ]
}

function viewOf(
    context: ServiceSettingsContext,
    environmentKind: string | null
): { view: ServiceSettingsView; resolvedValues: Record<string, unknown> } {
    const facts = factsOf(context, environmentKind)
    const resolved = resolveSettings({
        specs,
        layers: layersOf(context, environmentKind),
    })
    // Availability reads the RESOLVED values: a cross-key `appliesWhen` ("retry limit only on
    // on-failure") must see the policy, not an empty map.
    const resolvedValues: Record<string, unknown> = {}
    for (const [key, entry] of resolved.settings) {
        if (entry.value !== ABSENT) resolvedValues[key] = entry.value
    }
    const evaluation = {
        values: resolvedValues as never,
        facts,
        service: true,
        group: false,
    } as const
    const values: ServiceSettingView[] = []
    for (const spec of specs) {
        const availability = availabilityOf(spec, evaluation)
        const visible = availability.visible
        const disabledReason =
            availability.visible && !availability.enabled
                ? availability.reason
                : undefined
        const entry = resolved.settings.get(spec.key)
        const set = entry !== undefined && entry.value !== ABSENT
        if (spec.secret) {
            values.push({
                key: spec.key,
                visible,
                ...(disabledReason === undefined ? {} : { disabledReason }),
                set,
                secret: true,
                source: entry?.source ?? null,
                ...(entry?.sourceLabel === undefined
                    ? {}
                    : { sourceLabel: entry.sourceLabel }),
                ...(entry?.sourceLevelId === undefined
                    ? {}
                    : { sourceLevelId: entry.sourceLevelId }),
                locked: entry?.locked ?? false,
                ...(entry?.lockedBy === undefined
                    ? {}
                    : { lockedBy: entry.lockedBy }),
            })
            continue
        }
        values.push({
            key: spec.key,
            visible,
            ...(disabledReason === undefined ? {} : { disabledReason }),
            set,
            ...(set ? { value: entry.value } : {}),
            secret: false,
            source: entry?.source ?? null,
            ...(entry?.sourceLabel === undefined
                ? {}
                : { sourceLabel: entry.sourceLabel }),
            ...(entry?.sourceLevelId === undefined
                ? {}
                : { sourceLevelId: entry.sourceLevelId }),
            locked: entry?.locked ?? false,
            ...(entry?.lockedBy === undefined
                ? {}
                : { lockedBy: entry.lockedBy }),
        })
    }
    return {
        view: { values, issues: [...resolved.issues], etag: etagOf(context) },
        resolvedValues,
    }
}

/** The one promotion answer the UI gets: policy, viewer role and the decision. */
function promotionViewOf(
    values: Readonly<Record<string, unknown>>,
    viewerRole: PromotionRole | null
): ServicePromotionPolicyView {
    const policy = resolvePromotionPolicy(values)
    const decision = evaluatePromotion({
        policy,
        actor: {
            role: viewerRole,
            capabilities:
                viewerRole === null ? [] : capabilitiesOfRole(viewerRole),
        },
    })
    return {
        enabled: policy.enabled,
        allowedRoles: [...policy.allowedRoles],
        targetKinds: [...policy.targetKinds],
        viewerRole,
        canPromote: decision.allowed,
        ...(decision.allowed ? {} : { disabledReason: decision.reason }),
    }
}

/**
 * Add the promotion block and the owner-only note on the form's promotion rows.
 *
 * Only the project owner may write `promotion.*`, so a non-owner is told why instead of
 * meeting a control that refuses at save time; a more specific availability reason wins.
 */
function viewWithPromotion(
    context: ServiceSettingsContext,
    environmentKind: string | null,
    viewerRole: PromotionRole | null
): ServiceSettingsView {
    const { view, resolvedValues } = viewOf(context, environmentKind)
    const values = view.values.map((entry) =>
        viewerRole === 'owner' ||
        !entry.visible ||
        !entry.key.startsWith('promotion.') ||
        entry.disabledReason !== undefined
            ? entry
            : { ...entry, disabledReason: OWNER_ONLY_PROMOTION_REASON }
    )
    return {
        ...view,
        values,
        promotion: promotionViewOf(resolvedValues, viewerRole),
    }
}

function enforcedFor(
    context: ServiceSettingsContext,
    key: string,
    environmentKind: string | null
): { value: unknown; depth: number } | null {
    const enforced = context.groupSettings
        .filter(
            (row) =>
                row.key === key &&
                row.enforced &&
                (row.envKind === null ||
                    (environmentKind !== null &&
                        row.envKind === environmentKind))
        )
        .sort(
            (left, right) =>
                right.depth - left.depth ||
                Number(right.envKind !== null) - Number(left.envKind !== null)
        )
    const nearest = enforced[0]
    return nearest === undefined
        ? null
        : { value: nearest.value, depth: nearest.depth }
}

/**
 * The artifact projection the impact engine compares (`21b-impact-algorithm.md`).
 *
 * It maps the DECLARED settings to workload artifacts. Settings the registry does not carry yet
 * (image, env, mounts, ports, routes) contribute nothing, so the report can under-state a change
 * but never invent one. When the resolver extraction lands (S3), this function is replaced by the
 * one that reads the real `SwarmServiceSpecInput`; the diff itself does not change.
 */
function artifactsOf(
    values: Readonly<Record<string, unknown>>,
    facts: CapabilityFacts
): WorkloadArtifacts {
    const asNumber = (key: string): number | undefined =>
        typeof values[key] === 'number' ? values[key] : undefined
    const asString = (key: string): string | undefined =>
        typeof values[key] === 'string' ? values[key] : undefined
    const startCommand = asString('runtime.startCommand')
    return {
        runner: facts.runner,
        image: null,
        command: startCommand === undefined ? null : [startCommand],
        replicas: asNumber('runtime.replicas') ?? null,
        resources: {
            ...(asNumber('runtime.cpuCores') === undefined
                ? {}
                : { cpu: asNumber('runtime.cpuCores') }),
            ...(asNumber('runtime.memoryMiB') === undefined
                ? {}
                : { memory: asNumber('runtime.memoryMiB') }),
        },
        env: {},
        mounts: [],
        ports: [],
        health:
            values['runtime.health.enabled'] === false
                ? { enabled: false }
                : {
                      enabled: true,
                      ...(asString('runtime.health.path') === undefined
                          ? {}
                          : { path: asString('runtime.health.path') }),
                      ...(asNumber('runtime.health.intervalSeconds') ===
                      undefined
                          ? {}
                          : {
                                intervalSeconds: asNumber(
                                    'runtime.health.intervalSeconds'
                                ),
                            }),
                      ...(asNumber('runtime.health.timeoutSeconds') ===
                      undefined
                          ? {}
                          : {
                                timeoutSeconds: asNumber(
                                    'runtime.health.timeoutSeconds'
                                ),
                            }),
                  },
        placement: null,
        routes: [],
    }
}

const reasonOf = (issues: readonly { message: string }[]): string =>
    issues.map((issue) => issue.message).join(' ')

export class ServiceSettingsService extends Context.Service<
    ServiceSettingsService,
    ServiceSettingsServiceShape
>()('project/ServiceSettingsService') {
    static readonly live = class ServiceSettingsServiceImpl implements ServiceSettingsServiceShape {
        read(
            serviceId: string,
            options: ServiceSettingsReadOptions = {}
        ): ReturnType<ServiceSettingsServiceShape['read']> {
            const environmentKind = options.environmentKind ?? null
            const requesterId = options.requesterId ?? null
            return Effect.gen(function* () {
                const repository = yield* ServiceSettingsRepository
                const context = yield* repository.read(
                    serviceId,
                    environmentKind
                )
                if (context.service === null) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Service '${serviceId}' was not found`,
                        })
                    )
                }
                const rawRole =
                    requesterId === null
                        ? null
                        : yield* repository.roleOf(
                              context.service.projectId,
                              requesterId
                          )
                return viewWithPromotion(
                    context,
                    environmentKind,
                    asPromotionRole(rawRole)
                )
            })
        }

        preview(
            serviceId: string,
            options: ServiceSettingsPatchOptions
        ): ReturnType<ServiceSettingsServiceShape['preview']> {
            const environmentKind = options.environmentKind ?? null
            return Effect.gen(function* () {
                const repository = yield* ServiceSettingsRepository
                const context = yield* repository.read(
                    serviceId,
                    environmentKind
                )
                if (context.service === null) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Service '${serviceId}' was not found`,
                        })
                    )
                }

                const resolveProposed = () => {
                    const current = resolveSettings({
                        specs,
                        layers: layersOf(context, environmentKind),
                    })
                    const values: Record<string, unknown> = {}
                    for (const spec of specs) {
                        const value = current.settings.get(spec.key)?.value
                        if (value !== undefined && value !== ABSENT) {
                            values[spec.key] = value
                        }
                    }
                    for (const [key, value] of Object.entries(options.set)) {
                        values[key] = value
                    }
                    for (const key of options.unset) {
                        Reflect.deleteProperty(values, key)
                    }
                    return values
                }

                const currentValues = resolveProposed()
                const beforeValues = resolveSettings({
                    specs,
                    layers: layersOf(context, environmentKind),
                })
                const before: Record<string, unknown> = {}
                for (const spec of specs) {
                    const value = beforeValues.settings.get(spec.key)?.value
                    if (value !== undefined && value !== ABSENT) {
                        before[spec.key] = value
                    }
                }

                const facts = factsOf(context, environmentKind)
                const issues = validateSettings({
                    specs,
                    values: currentValues as never,
                    context: {
                        values: currentValues as never,
                        facts,
                        service: true,
                        group: false,
                    },
                })
                const blocked: BlockedItem[] = issues.map((issue) => ({
                    path: issue.path,
                    code:
                        issue.code === 'not-supported'
                            ? ('capability' as const)
                            : issue.code === 'not-settable' ||
                                issue.code === 'unknown-key'
                              ? ('no-consumer' as const)
                              : ('invalid' as const),
                    message: issue.message,
                }))
                for (const key of [
                    ...Object.keys(options.set),
                    ...options.unset,
                ]) {
                    const enforced = enforcedFor(context, key, environmentKind)
                    if (enforced === null) continue
                    const nextValue = currentValues[key]
                    if (
                        nextValue === undefined ||
                        !containsSettingValue(enforced.value, nextValue)
                    ) {
                        blocked.push({
                            path: key,
                            code: 'enforced',
                            message: `'${key}' is enforced by a group above.`,
                        })
                    }
                }

                const items = [
                    ...diffWorkloads(
                        artifactsOf(before, facts),
                        artifactsOf(currentValues, facts)
                    ),
                ]
                const changed = items.some((item) => item.severity !== 'noop')
                const approval = changed ? approvalItem(facts) : null
                if (approval !== null) items.push(approval)

                return {
                    items,
                    blocked,
                    confirmations: items
                        .filter((item) => item.confirmation === true)
                        .map((item) => item.path),
                    notices: [],
                    readyToSave: blocked.length === 0,
                    impactHash: canonicalJson({
                        before,
                        after: currentValues,
                        facts,
                    }),
                    truncated: false,
                }
            })
        }

        explain(
            serviceId: string,
            key: string,
            options: ServiceSettingsReadOptions = {}
        ): ReturnType<ServiceSettingsServiceShape['explain']> {
            const environmentKind = options.environmentKind ?? null
            return Effect.gen(function* () {
                const repository = yield* ServiceSettingsRepository
                const context = yield* repository.read(
                    serviceId,
                    environmentKind
                )
                if (context.service === null) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Service '${serviceId}' was not found`,
                        })
                    )
                }
                const explanation = explainSetting(
                    key,
                    layersOf(context, environmentKind),
                    specs
                )
                const spec = SETTING_SPEC_BY_KEY.get(key)
                const secret = spec?.secret === true
                return {
                    key,
                    ...(secret || explanation.value === ABSENT
                        ? {}
                        : { value: explanation.value }),
                    source: explanation.source,
                    steps: explanation.steps.map((step) => ({
                        layer: step.layer,
                        action: step.action,
                        ...(secret || step.value === undefined
                            ? {}
                            : { value: step.value }),
                        why: step.why,
                    })),
                }
            })
        }

        patch(
            serviceId: string,
            options: ServiceSettingsPatchOptions
        ): ReturnType<ServiceSettingsServiceShape['patch']> {
            const environmentKind = options.environmentKind ?? null
            const requesterId = options.requesterId ?? null
            return Effect.gen(function* () {
                const repository = yield* ServiceSettingsRepository
                const context = yield* repository.read(
                    serviceId,
                    environmentKind
                )
                if (context.service === null) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Service '${serviceId}' was not found`,
                        })
                    )
                }

                const rawRole =
                    requesterId === null
                        ? null
                        : yield* repository.roleOf(
                              context.service.projectId,
                              requesterId
                          )
                const viewerRole = asPromotionRole(rawRole)
                // The policy is the owner's to set: refuse before any validation or write.
                if (
                    viewerRole !== 'owner' &&
                    [...Object.keys(options.set), ...options.unset].some(
                        (key) => key.startsWith('promotion.')
                    )
                ) {
                    return yield* Effect.fail(
                        new ProjectForbidden({
                            reason: OWNER_ONLY_PROMOTION_REASON,
                        })
                    )
                }

                if (
                    options.expectedEtag !== undefined &&
                    options.expectedEtag !== etagOf(context)
                ) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: 'These settings changed since you loaded them; reload before saving.',
                        })
                    )
                }

                for (const key of Object.keys(options.set)) {
                    if (!SETTING_SPEC_BY_KEY.has(key)) {
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: `'${key}' is not a setting.`,
                            })
                        )
                    }
                }
                for (const key of options.unset) {
                    if (!SETTING_SPEC_BY_KEY.has(key)) {
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: `'${key}' is not a setting.`,
                            })
                        )
                    }
                }

                const current = resolveSettings({
                    specs,
                    layers: layersOf(context, environmentKind),
                })
                const proposed: Record<string, unknown> = {}
                for (const spec of specs) {
                    const value = current.settings.get(spec.key)?.value
                    if (value !== undefined && value !== ABSENT) {
                        proposed[spec.key] = value
                    }
                }
                for (const [key, value] of Object.entries(options.set)) {
                    proposed[key] = value
                }
                for (const key of options.unset) {
                    Reflect.deleteProperty(proposed, key)
                }

                const facts = factsOf(context, environmentKind)
                const issues = validateSettings({
                    specs,
                    values: proposed as never,
                    context: {
                        values: proposed as never,
                        facts,
                        service: true,
                        group: false,
                    },
                })
                if (issues.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({ reason: reasonOf(issues) })
                    )
                }

                for (const key of [
                    ...Object.keys(options.set),
                    ...options.unset,
                ]) {
                    const enforced = enforcedFor(context, key, environmentKind)
                    if (enforced === null) continue
                    const nextValue = proposed[key]
                    if (
                        nextValue === undefined ||
                        !containsSettingValue(enforced.value, nextValue)
                    ) {
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: `'${key}' is enforced by a group above; it cannot be removed or reduced.`,
                            })
                        )
                    }
                }

                yield* repository.apply(serviceId, environmentKind, {
                    set: options.set,
                    unset: options.unset,
                })

                const after = yield* repository.read(serviceId, environmentKind)
                return viewWithPromotion(after, environmentKind, viewerRole)
            })
        }
    }
}
