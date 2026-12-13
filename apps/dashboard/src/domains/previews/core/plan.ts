import { globMatch } from '../../topology/detect-match/glob'

import { describeCondition, evaluate } from './condition'
import {
    resolveAll,
    resolveDependency,
    wireManually,
    type ResolveInput,
} from './resolve'

import type {
    Condition,
    GroupPolicy,
    PlannedPreview,
    PreviewContext,
    PreviewDeployment,
    PreviewGroup,
    PreviewPolicy,
    PreviewState,
    Resolution,
    ServiceRef,
    Wiring,
} from './types'

/**
 * Planning and changing previews. Everything here is a pure function from state (and an event)
 * to a plan or to new state, so a plan can be SHOWN before it runs, and a decision can always be
 * explained: each planned preview carries a one-sentence reason and the rule that decided it,
 * including the ones that were skipped ("this change does not touch the worker, so its preview
 * would be identical to staging").
 */

// ── names ────────────────────────────────────────────────────────────────────

export function slug(text: string, max = 40): string {
    return (
        text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, max)
            .replace(/-+$/g, '') || 'preview'
    )
}

export function renderUrl(
    pattern: string,
    vars: {
        pr: number | null
        branch: string
        service: string
        project: string
        domain: string
        commit: string
    }
): string {
    return pattern
        .replaceAll(
            '{pr}',
            vars.pr === null ? slug(vars.branch) : String(vars.pr)
        )
        .replaceAll(
            '{number}',
            vars.pr === null ? slug(vars.branch) : String(vars.pr)
        )
        .replaceAll('{branch}', slug(vars.branch))
        .replaceAll('{service}', slug(vars.service))
        .replaceAll('{project}', slug(vars.project))
        .replaceAll('{commit}', vars.commit.slice(0, 7))
        .replaceAll('{domain}', vars.domain)
}

// ── groups ───────────────────────────────────────────────────────────────────

function selfRef(ctx: PreviewContext): string {
    return ctx.prNumber === null
        ? `${ctx.repo}@${ctx.branch}`
        : `${ctx.repo}#${String(ctx.prNumber)}`
}

/**
 * The key previews of one change share. `linked` joins a change to the refs it says it needs, so
 * a pull request in one repository and its counterpart in another end up in the same group.
 */
export function groupKeyFor(
    policy: GroupPolicy,
    ctx: PreviewContext
): { key: string; refs: string[] } {
    switch (policy.by) {
        case 'branch':
            return {
                key: `branch:${ctx.branch}`,
                refs: [`branch:${ctx.branch}`],
            }
        case 'label': {
            const label = ctx.labels.find(
                (entry) =>
                    entry.startsWith(policy.labelPrefix) &&
                    policy.labelPrefix !== ''
            )
            if (label)
                return { key: `label:${label}`, refs: [`label:${label}`] }
            return ctx.prNumber === null
                ? {
                      key: `branch:${ctx.branch}`,
                      refs: [`branch:${ctx.branch}`],
                  }
                : {
                      key: `pr:${String(ctx.prNumber)}`,
                      refs: [`pr:${String(ctx.prNumber)}`],
                  }
        }
        case 'linked': {
            const refs = [...new Set([selfRef(ctx), ...ctx.linkedRefs])].sort()
            return { key: `linked:${refs.join('+')}`, refs }
        }
        case 'pr':
        default:
            return ctx.prNumber === null
                ? {
                      key: `branch:${ctx.branch}`,
                      refs: [`branch:${ctx.branch}`],
                  }
                : {
                      key: `pr:${String(ctx.prNumber)}`,
                      refs: [`pr:${String(ctx.prNumber)}`],
                  }
    }
}

function findGroup(
    state: PreviewState,
    refs: string[]
): PreviewGroup | undefined {
    return state.groups.find((group) => {
        const have = group.key.startsWith('linked:')
            ? group.key.slice(7).split('+')
            : [group.key]
        return refs.some((ref) => have.includes(ref) || group.key === ref)
    })
}

// ── baseline ─────────────────────────────────────────────────────────────────

export function pickBaseline(
    policy: PreviewPolicy,
    ctx: PreviewContext
): { environmentId: string; reason: string } | null {
    for (const rule of policy.baseline) {
        if (evaluate(rule.when, ctx))
            return {
                environmentId: rule.environmentId,
                reason: `${rule.name}: ${describeCondition(rule.when)}.`,
            }
    }
    return policy.defaultBaselineId
        ? {
              environmentId: policy.defaultBaselineId,
              reason: 'The default baseline.',
          }
        : null
}

// ── helpers over the state ───────────────────────────────────────────────────

const LIVE = (deployment: PreviewDeployment): boolean =>
    deployment.status !== 'destroying' && deployment.status !== 'failed'

export function previewsOf(
    state: PreviewState,
    serviceId: string
): PreviewDeployment[] {
    return state.deployments.filter(
        (deployment) => deployment.serviceId === serviceId
    )
}

export function groupDeployments(
    state: PreviewState,
    groupId: string
): PreviewDeployment[] {
    return state.deployments.filter(
        (deployment) => deployment.groupId === groupId
    )
}

function peersOf(state: PreviewState, groupId: string): Record<string, string> {
    const peers: Record<string, string> = {}
    for (const deployment of groupDeployments(state, groupId))
        if (LIVE(deployment)) peers[deployment.serviceId] = deployment.id
    return peers
}

export function contextOf(
    deployment: PreviewDeployment,
    event: PreviewContext['event'] = 'pr_updated'
): PreviewContext {
    return {
        event,
        repo: 'repo',
        branch: deployment.ref.branch,
        baseBranch: deployment.ref.baseBranch,
        commit: deployment.ref.commit,
        prNumber: deployment.ref.prNumber,
        title: deployment.ref.title,
        author: deployment.ref.author,
        teams: [],
        labels: deployment.ref.labels,
        draft: false,
        fork: false,
        changedPaths: [],
        comment: null,
        linkedRefs: [],
        now: deployment.updatedAt,
    }
}

// ── planning an event ────────────────────────────────────────────────────────

/** Does the change touch any of the service's watched paths? Unknown paths count as touching. */
export function touches(policy: PreviewPolicy, ctx: PreviewContext): boolean {
    if (
        ctx.changedPaths.length === 0 ||
        policy.instance.watchPaths.length === 0
    )
        return true
    return ctx.changedPaths.some((path) =>
        policy.instance.watchPaths.some((pattern) => globMatch(pattern, path))
    )
}

export function planEvent(
    state: PreviewState,
    ctx: PreviewContext
): PlannedPreview[] {
    const plan: PlannedPreview[] = []
    for (const service of state.services) {
        const policy = service.preview
        if (!policy?.enabled) continue
        const group = groupKeyFor(policy.group, ctx)
        const existing = state.deployments.find(
            (deployment) =>
                deployment.serviceId === service.id &&
                LIVE(deployment) &&
                findGroup(state, group.refs)?.id === deployment.groupId
        )
        const result = (
            patch: Partial<PlannedPreview> &
                Pick<PlannedPreview, 'action' | 'reason'>
        ): PlannedPreview => ({
            serviceId: service.id,
            rule: null,
            groupKey: group.key,
            baselineEnvironmentId: null,
            needs: null,
            evict: null,
            ...patch,
        })

        if (policy.exclude && evaluate(policy.exclude, ctx)) {
            plan.push(
                result({
                    action: 'skip',
                    rule: 'Exclusion',
                    reason: `Excluded: ${describeCondition(policy.exclude)}.`,
                })
            )
            continue
        }
        const closing = ctx.event === 'pr_closed' || ctx.event === 'pr_merged'
        const trigger = policy.triggers.find(
            (rule) => rule.on.includes(ctx.event) && evaluate(rule.when, ctx)
        )
        if (closing) {
            const lifecycle = policy.lifecycle.destroyOn.includes(
                ctx.event === 'pr_merged' ? 'merged' : 'closed'
            )
            if (
                existing &&
                (trigger?.action === 'destroy' ||
                    (trigger === undefined && lifecycle))
            ) {
                plan.push(
                    result({
                        action: 'destroy',
                        rule: trigger?.name ?? 'Lifecycle',
                        reason: trigger
                            ? `${trigger.name}: tear down.`
                            : `Previews are destroyed when the pull request is ${ctx.event === 'pr_merged' ? 'merged' : 'closed'}.`,
                    })
                )
            } else {
                plan.push(
                    result({
                        action: 'skip',
                        rule: trigger?.name ?? 'Lifecycle',
                        reason: existing
                            ? 'This service keeps its preview after the pull request ends.'
                            : 'There is no preview of this service for this change.',
                    })
                )
            }
            continue
        }
        if (!trigger) {
            plan.push(
                result({
                    action: 'skip',
                    rule: 'No trigger',
                    reason: `No trigger of this service reacts to “${ctx.event}” with these conditions.`,
                })
            )
            continue
        }
        if (trigger.action === 'destroy') {
            plan.push(
                result({
                    action: existing ? 'destroy' : 'skip',
                    rule: trigger.name,
                    reason: `${trigger.name}: ${existing ? 'tear down' : 'nothing to tear down'}.`,
                })
            )
            continue
        }
        if (trigger.action === 'pause') {
            plan.push(
                result({
                    action: existing ? 'pause' : 'skip',
                    rule: trigger.name,
                    reason: `${trigger.name}: ${existing ? 'put to sleep' : 'nothing to pause'}.`,
                })
            )
            continue
        }

        // The change would like a preview of this service. Can it have one?
        const manual =
            ctx.event === 'manual' ||
            ctx.event === 'comment' ||
            ctx.event === 'api'
        if (
            policy.instance.skipWhenUnchanged &&
            !manual &&
            !existing &&
            !touches(policy, ctx)
        ) {
            plan.push(
                result({
                    action: 'skip',
                    rule: 'Watch paths',
                    reason: `The change does not touch ${service.name} (${policy.instance.watchPaths.join(', ')}): its preview would be identical to the baseline, so everything else uses the baseline ${service.name}.`,
                })
            )
            continue
        }
        if (ctx.fork && policy.secrets.forks === 'deny') {
            plan.push(
                result({
                    action: 'skip',
                    rule: 'Fork policy',
                    reason: 'Pull requests from forks do not get previews of this service.',
                })
            )
            continue
        }
        const baseline = pickBaseline(policy, ctx)
        if (!baseline) {
            plan.push(
                result({
                    action: 'blocked',
                    rule: 'Baseline',
                    reason: 'No baseline environment is chosen for this change.',
                    needs: 'Choose a baseline environment in the policy.',
                })
            )
            continue
        }
        const needsApproval =
            (policy.approval.required ||
                (ctx.fork && policy.secrets.forks === 'approval')) &&
            !(policy.approval.unless && evaluate(policy.approval.unless, ctx))
        if (needsApproval && !existing) {
            plan.push(
                result({
                    action: 'blocked',
                    rule: 'Approval',
                    baselineEnvironmentId: baseline.environmentId,
                    reason: 'A person must approve the first deployment of this preview.',
                    needs: 'Approval',
                })
            )
            continue
        }
        if (existing) {
            plan.push(
                result({
                    action: 'update',
                    rule: trigger.name,
                    baselineEnvironmentId: existing.baselineEnvironmentId,
                    reason: `${trigger.name}: update the existing preview to ${ctx.commit.slice(0, 7)}.`,
                })
            )
            continue
        }
        const limit = limitCheck(state, service, ctx)
        if (limit) {
            plan.push(
                result({
                    ...limit,
                    baselineEnvironmentId: baseline.environmentId,
                })
            )
            continue
        }
        plan.push(
            result({
                action: 'create',
                rule: trigger.name,
                baselineEnvironmentId: baseline.environmentId,
                reason: `${trigger.name}. Cut from ${baseline.reason}`,
            })
        )
    }
    return plan
}

function limitCheck(
    state: PreviewState,
    service: ServiceRef,
    ctx: PreviewContext
): Pick<
    PlannedPreview,
    'action' | 'reason' | 'needs' | 'evict' | 'rule'
> | null {
    const policy = service.preview
    if (policy === null) return null
    const live = previewsOf(state, service.id)
        .filter(LIVE)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    const slotsFull =
        policy.instance.mode === 'slot' &&
        policy.instance.slots.every(
            (slot) => state.slots[`${service.id}:${slot}`] !== undefined
        )
    const overTotal =
        policy.limits.maxConcurrent !== null &&
        live.length >= policy.limits.maxConcurrent
    const overAuthor =
        policy.limits.perAuthor !== null &&
        live.filter((deployment) => deployment.ref.author === ctx.author)
            .length >= policy.limits.perAuthor
    if (!slotsFull && !overTotal && !overAuthor) return null
    const why = slotsFull
        ? 'every slot is taken'
        : overAuthor
          ? `${ctx.author} already has ${String(policy.limits.perAuthor)} previews of ${service.name}`
          : `${String(policy.limits.maxConcurrent)} previews of ${service.name} already run`
    if (policy.limits.onLimit === 'evict-oldest' && live[0]) {
        const oldest = overAuthor
            ? (live.find(
                  (deployment) => deployment.ref.author === ctx.author
              ) ?? live[0])
            : live[0]
        return {
            action: 'create',
            rule: 'Limit',
            reason: `The limit is reached (${why}): the oldest preview is removed to make room.`,
            needs: null,
            evict: oldest.id,
        }
    }
    if (policy.limits.onLimit === 'queue')
        return {
            action: 'blocked',
            rule: 'Limit',
            reason: `The limit is reached (${why}): this preview waits for a free place.`,
            needs: 'A free place',
            evict: null,
        }
    return {
        action: 'blocked',
        rule: 'Limit',
        reason: `The limit is reached (${why}).`,
        needs: 'A lower number of previews, or a higher limit',
        evict: null,
    }
}

// ── applying a plan ──────────────────────────────────────────────────────────

export interface ApplyOptions {
    baseDomain: string
    projectName: string
    image?: (serviceId: string, commit: string) => string
}

let counter = 0
function nextId(prefix: string): string {
    counter += 1
    return `${prefix}-${counter.toString(36)}${Math.abs(
        hash(prefix + String(counter))
    )
        .toString(36)
        .slice(0, 3)}`
}
function hash(text: string): number {
    let h = 0
    for (let index = 0; index < text.length; index += 1)
        h = (Math.imul(31, h) + text.charCodeAt(index)) | 0
    return h
}

function expiryOf(
    policy: PreviewPolicy,
    createdAt: string,
    lastActivityAt: string
): string | null {
    const hours = (value: number, from: string) =>
        new Date(new Date(from).getTime() + value * 3_600_000).toISOString()
    const base = policy.lifecycle.expiry
    const bound =
        policy.lifecycle.maxAgeHours === null
            ? null
            : hours(policy.lifecycle.maxAgeHours, createdAt)
    let at: string | null = null
    if (base.mode === 'absolute') at = hours(base.hours, createdAt)
    else if (base.mode === 'idle') at = hours(base.hours, lastActivityAt)
    if (bound !== null && (at === null || bound < at)) at = bound
    return at
}

export function applyPlan(
    state: PreviewState,
    plan: readonly PlannedPreview[],
    ctx: PreviewContext,
    options: ApplyOptions
): PreviewState {
    let next: PreviewState = {
        ...state,
        deployments: [...state.deployments],
        groups: [...state.groups],
        slots: { ...state.slots },
    }
    const now = ctx.now
    const touched: string[] = []

    for (const planned of plan) {
        const service = next.services.find(
            (entry) => entry.id === planned.serviceId
        )
        const policy = service?.preview
        if (!service || !policy) continue
        if (planned.action === 'destroy') {
            next = removeDeployments(
                next,
                next.deployments
                    .filter(
                        (deployment) =>
                            deployment.serviceId === service.id &&
                            deployment.groupId ===
                                findGroup(
                                    next,
                                    groupKeyFor(policy.group, ctx).refs
                                )?.id
                    )
                    .map((deployment) => deployment.id)
            )
            continue
        }
        if (planned.action === 'pause') {
            const group = findGroup(next, groupKeyFor(policy.group, ctx).refs)
            next = {
                ...next,
                deployments: next.deployments.map((deployment) =>
                    deployment.serviceId === service.id &&
                    deployment.groupId === group?.id
                        ? { ...deployment, status: 'paused', updatedAt: now }
                        : deployment
                ),
            }
            continue
        }
        if (planned.action !== 'create' && planned.action !== 'update') continue

        if (planned.evict) next = removeDeployments(next, [planned.evict])
        const keys = groupKeyFor(policy.group, ctx)
        let group = findGroup(next, keys.refs)
        if (!group) {
            group = {
                id: nextId('grp'),
                key: keys.key,
                by: policy.group.by,
                label:
                    ctx.prNumber === null
                        ? ctx.branch
                        : `#${String(ctx.prNumber)} ${ctx.title}`,
                prNumber: ctx.prNumber,
            }
            next = { ...next, groups: [...next.groups, group] }
        }
        const existing = next.deployments.find(
            (deployment) =>
                deployment.serviceId === service.id &&
                deployment.groupId === group.id &&
                LIVE(deployment)
        )
        if (existing) {
            next = {
                ...next,
                deployments: next.deployments.map((deployment) =>
                    deployment.id === existing.id
                        ? {
                              ...deployment,
                              ref: {
                                  ...deployment.ref,
                                  commit: ctx.commit,
                                  title: ctx.title,
                                  labels: ctx.labels,
                              },
                              status: 'building',
                              updatedAt: now,
                              lastActivityAt: now,
                              expiresAt: expiryOf(
                                  policy,
                                  deployment.createdAt,
                                  now
                              ),
                              image:
                                  options.image?.(service.id, ctx.commit) ??
                                  deployment.image,
                          }
                        : deployment
                ),
            }
            touched.push(existing.id)
            continue
        }
        const id = nextId('pv')
        const baselineEnvironmentId =
            planned.baselineEnvironmentId ?? policy.defaultBaselineId ?? ''
        let slot: string | null = null
        if (policy.instance.mode === 'slot') {
            slot =
                policy.instance.slots.find(
                    (entry) =>
                        next.slots[`${service.id}:${entry}`] === undefined
                ) ?? null
            if (slot)
                next = {
                    ...next,
                    slots: { ...next.slots, [`${service.id}:${slot}`]: id },
                }
        }
        const deployment: PreviewDeployment = {
            id,
            serviceId: service.id,
            groupId: group.id,
            ref: {
                branch: ctx.branch,
                commit: ctx.commit,
                prNumber: ctx.prNumber,
                title: ctx.title,
                author: ctx.author,
                baseBranch: ctx.baseBranch,
                labels: ctx.labels,
            },
            baselineEnvironmentId,
            status:
                policy.approval.required &&
                !(
                    policy.approval.unless &&
                    evaluate(policy.approval.unless, ctx)
                )
                    ? 'awaiting-approval'
                    : 'building',
            createdAt: now,
            updatedAt: now,
            lastActivityAt: now,
            expiresAt: expiryOf(policy, now, now),
            url: `https://${renderUrl(policy.traffic.urlPattern, { pr: ctx.prNumber, branch: ctx.branch, service: service.name, project: options.projectName, domain: options.baseDomain, commit: ctx.commit })}`,
            wiring: [],
            slot,
            image: options.image?.(service.id, ctx.commit) ?? null,
        }
        next = { ...next, deployments: [...next.deployments, deployment] }
        touched.push(id)
    }

    // Wire after every shell exists, so peers can find each other regardless of order.
    // A person's pinned wirings survive an update; a new deployment has none to keep.
    for (const id of touched) next = rewire(next, id, ctx, true)
    return next
}

function removeDeployments(state: PreviewState, ids: string[]): PreviewState {
    if (ids.length === 0) return state
    const gone = new Set(ids)
    const slots: Record<string, string> = {}
    for (const [key, value] of Object.entries(state.slots))
        if (!gone.has(value)) slots[key] = value
    const deployments = state.deployments
        .filter((deployment) => !gone.has(deployment.id))
        .map((deployment) => ({
            ...deployment,
            wiring: deployment.wiring.map((wiring) =>
                wiring.resolved.kind === 'preview' &&
                gone.has(wiring.resolved.previewId)
                    ? {
                          ...wiring,
                          health: 'missing' as const,
                          reason: `${wiring.reason} The preview it used is gone.`,
                      }
                    : wiring
            ),
        }))
    const used = new Set(deployments.map((deployment) => deployment.groupId))
    return {
        ...state,
        deployments,
        slots,
        groups: state.groups.filter((group) => used.has(group.id)),
    }
}

export function destroyPreview(
    state: PreviewState,
    previewId: string
): PreviewState {
    return removeDeployments(state, [previewId])
}

// ── wiring operations ────────────────────────────────────────────────────────

function inputFor(
    state: PreviewState,
    deployment: PreviewDeployment,
    ctx: PreviewContext
): ResolveInput | null {
    const service = state.services.find(
        (entry) => entry.id === deployment.serviceId
    )
    if (!service?.preview) return null
    return {
        state,
        service,
        policy: service.preview,
        ctx,
        baselineEnvironmentId: deployment.baselineEnvironmentId,
        peers: peersOf(state, deployment.groupId),
    }
}

/** Resolve a deployment's wiring from the policy. `keepPinned` keeps wirings a person pinned. */
export function rewire(
    state: PreviewState,
    previewId: string,
    ctx: PreviewContext,
    keepPinned = true
): PreviewState {
    const deployment = state.deployments.find((entry) => entry.id === previewId)
    if (!deployment) return state
    const input = inputFor(state, deployment, ctx)
    if (!input) return state
    const fresh = resolveAll(input)
    const wiring: Wiring[] = fresh.map((entry) => {
        const old = deployment.wiring.find(
            (candidate) => candidate.dependencyId === entry.dependencyId
        )
        return keepPinned && old?.pinned ? old : entry
    })
    return {
        ...state,
        deployments: state.deployments.map((entry) =>
            entry.id === previewId ? { ...entry, wiring } : entry
        ),
    }
}

export interface WiringChange {
    previewId: string
    dependencyId: string
    from: Wiring['resolved']
    to: Wiring['resolved']
}

/**
 * Re-runs the policy's conditions for a preview (a label was added, a peer appeared) and reports
 * what moved. Pinned wirings stay where a person put them.
 */
export function reevaluate(
    state: PreviewState,
    previewId: string,
    ctx?: PreviewContext
): { state: PreviewState; changes: WiringChange[] } {
    const deployment = state.deployments.find((entry) => entry.id === previewId)
    if (!deployment) return { state, changes: [] }
    const next = rewire(state, previewId, ctx ?? contextOf(deployment), true)
    const after = next.deployments.find((entry) => entry.id === previewId)
    const changes: WiringChange[] = []
    for (const wiring of after?.wiring ?? []) {
        const before = deployment.wiring.find(
            (entry) => entry.dependencyId === wiring.dependencyId
        )
        if (
            before &&
            JSON.stringify(before.resolved) !== JSON.stringify(wiring.resolved)
        ) {
            changes.push({
                previewId,
                dependencyId: wiring.dependencyId,
                from: before.resolved,
                to: wiring.resolved,
            })
        }
    }
    return { state: next, changes }
}

/** Point one dependency of one preview somewhere else, by hand. The wiring is pinned. */
export function repoint(
    state: PreviewState,
    previewId: string,
    dependencyId: string,
    resolution: Resolution,
    by: string
): PreviewState {
    const deployment = state.deployments.find((entry) => entry.id === previewId)
    if (!deployment) return state
    const input = inputFor(state, deployment, contextOf(deployment))
    if (!input) return state
    const wiring = wireManually(input, dependencyId, resolution, by)
    const rest = deployment.wiring.filter(
        (entry) => entry.dependencyId !== dependencyId
    )
    return {
        ...state,
        deployments: state.deployments.map((entry) =>
            entry.id === previewId
                ? {
                      ...entry,
                      wiring: [...rest, wiring],
                      updatedAt: entry.updatedAt,
                  }
                : entry
        ),
    }
}

export function unpin(
    state: PreviewState,
    previewId: string,
    dependencyId: string
): PreviewState {
    const deployment = state.deployments.find((entry) => entry.id === previewId)
    if (!deployment) return state
    const unpinned: PreviewState = {
        ...state,
        deployments: state.deployments.map((entry) =>
            entry.id === previewId
                ? {
                      ...entry,
                      wiring: entry.wiring.map((wiring) =>
                          wiring.dependencyId === dependencyId
                              ? { ...wiring, pinned: false }
                              : wiring
                      ),
                  }
                : entry
        ),
    }
    return reevaluate(unpinned, previewId).state
}

export interface RepointFilter {
    /** The previewed service whose deployments move; `*` for any. */
    serviceId: string
    dependencyId: string
    /** Evaluated against each deployment's own ref (branch, labels, author…). */
    when: Condition
    groupId?: string
}

/** The deployments a bulk move would touch, so the screen can show them before it runs. */
export function matchingDeployments(
    state: PreviewState,
    filter: RepointFilter
): PreviewDeployment[] {
    return state.deployments.filter((deployment) => {
        if (!LIVE(deployment)) return false
        if (
            filter.serviceId !== '*' &&
            deployment.serviceId !== filter.serviceId
        )
            return false
        if (filter.groupId && deployment.groupId !== filter.groupId)
            return false
        const service = state.services.find(
            (entry) => entry.id === deployment.serviceId
        )
        if (!service?.dependsOn.includes(filter.dependencyId)) return false
        return evaluate(filter.when, contextOf(deployment))
    })
}

export function repointWhere(
    state: PreviewState,
    filter: RepointFilter,
    resolution: Resolution,
    by: string
): { state: PreviewState; moved: string[] } {
    let next = state
    const moved: string[] = []
    for (const deployment of matchingDeployments(state, filter)) {
        next = repoint(next, deployment.id, filter.dependencyId, resolution, by)
        moved.push(deployment.id)
    }
    return { state: next, moved }
}

/** Move a preview to be cut from another environment: unpinned baseline wirings follow it. */
export function moveBaseline(
    state: PreviewState,
    previewId: string,
    environmentId: string
): { state: PreviewState; changes: WiringChange[] } {
    const moved: PreviewState = {
        ...state,
        deployments: state.deployments.map((entry) =>
            entry.id === previewId
                ? { ...entry, baselineEnvironmentId: environmentId }
                : entry
        ),
    }
    return reevaluate(moved, previewId)
}

// ── lifecycle ────────────────────────────────────────────────────────────────

export function extendPreview(
    state: PreviewState,
    previewId: string,
    hours: number
): PreviewState {
    return {
        ...state,
        deployments: state.deployments.map((entry) => {
            if (entry.id !== previewId) return entry
            const base = Math.max(
                Date.now(),
                entry.expiresAt
                    ? new Date(entry.expiresAt).getTime()
                    : Date.now()
            )
            return {
                ...entry,
                expiresAt: new Date(base + hours * 3_600_000).toISOString(),
            }
        }),
    }
}

export function setPreviewStatus(
    state: PreviewState,
    previewId: string,
    status: PreviewDeployment['status'],
    now: string
): PreviewState {
    return {
        ...state,
        deployments: state.deployments.map((entry) =>
            entry.id === previewId
                ? {
                      ...entry,
                      status,
                      updatedAt: now,
                      lastActivityAt:
                          status === 'live' ? now : entry.lastActivityAt,
                  }
                : entry
        ),
    }
}

/** Remove previews whose time is up. Returns what was removed so the screen can say so. */
export function expireDue(
    state: PreviewState,
    now: string
): { state: PreviewState; expired: PreviewDeployment[] } {
    const expired = state.deployments.filter(
        (deployment) =>
            deployment.expiresAt !== null &&
            deployment.expiresAt < now &&
            LIVE(deployment)
    )
    return {
        state: removeDeployments(
            state,
            expired.map((deployment) => deployment.id)
        ),
        expired,
    }
}

// ── routing a request by header ──────────────────────────────────────────────

/**
 * The baseline domain with `x-preview: pr-412`: which preview of this service does it reach?
 * Null when header routing is off, the header is absent, or nothing matches.
 */
export function matchHeaderRouting(
    state: PreviewState,
    serviceId: string,
    headers: Record<string, string>
): PreviewDeployment | null {
    const policy = state.services.find(
        (entry) => entry.id === serviceId
    )?.preview
    if (!policy?.enabled || !policy.traffic.headerRouting.enabled) return null
    const wanted = Object.entries(headers).find(
        ([key]) =>
            key.toLowerCase() ===
            policy.traffic.headerRouting.header.toLowerCase()
    )?.[1]
    if (!wanted) return null
    return (
        previewsOf(state, serviceId)
            .filter(
                (deployment) =>
                    LIVE(deployment) && deployment.status !== 'paused'
            )
            .find(
                (deployment) =>
                    wanted ===
                        (deployment.ref.prNumber === null
                            ? slug(deployment.ref.branch)
                            : `pr-${String(deployment.ref.prNumber)}`) ||
                    wanted === slug(deployment.ref.branch) ||
                    wanted === deployment.id
            ) ?? null
    )
}

export { resolveDependency }
