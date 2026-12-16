import { describeCondition, evaluate } from './condition'

import type {
    Access,
    DependencyPolicy,
    EnvRef,
    NamespaceBy,
    PreviewContext,
    PreviewDeployment,
    PreviewPolicy,
    PreviewProvides,
    PreviewState,
    Resolution,
    Resolved,
    ServiceRef,
    Violation,
    Wiring,
    WiringHealth,
} from './types'

/**
 * Wiring a preview: for each service the previewed one depends on, decide where that dependency
 * comes from, check the dependency's own rules about being used by a preview, and write down why.
 *
 * Two parties always have a say. The PREVIEWED service says what it wants (its dependency rules);
 * the DEPENDENCY says what it allows (`provides`). A rule may ask for read-write access to a
 * staging database, but if the database only provides a schema of its own to previews, the wiring
 * is degraded to that and says so. A rule may ask for a peer preview, but if the dependency has
 * preview mode off, the rule's fallback applies. Nothing is silently granted.
 */

export interface ResolveInput {
    state: PreviewState
    service: ServiceRef
    policy: PreviewPolicy
    ctx: PreviewContext
    baselineEnvironmentId: string
    /** Previews of the same group that exist, by the service they are a preview of. */
    peers: Record<string, string>
}

const MAX_FALLBACK_DEPTH = 4

/** Strongest first. A request is degraded down this ladder until the dependency allows it. */
const LADDER: Record<Access, Access[]> = {
    'read-write': ['read-write', 'namespaced', 'read-only'],
    namespaced: ['namespaced', 'read-only'],
    'read-only': ['read-only'],
}

export function envOf(
    state: PreviewState,
    environmentId: string
): EnvRef | undefined {
    return state.environments.find((env) => env.id === environmentId)
}

/** The access a dependency allows previews in this kind of environment, from strongest request downward. */
export function allowedAccess(
    provides: PreviewProvides,
    env: EnvRef,
    requested: Access,
    namespace: NamespaceBy | null
): { access: Access; namespace: NamespaceBy | null; degraded: boolean } | null {
    const allowed =
        provides.shared.find((entry) => entry.environmentKind === env.kind)
            ?.access ?? []
    for (const candidate of LADDER[requested]) {
        if (!allowed.includes(candidate)) continue
        if (candidate === 'namespaced') {
            const by = namespace ?? provides.namespaceBy
            if (by === null) continue
            return {
                access: candidate,
                namespace: by,
                degraded: requested !== candidate,
            }
        }
        return {
            access: candidate,
            namespace: null,
            degraded: requested !== candidate,
        }
    }
    return null
}

interface Realized {
    resolved: Resolved
    health: WiringHealth
    reason: string
    /** Set when a fallback was taken: the kind that could not be honoured. */
    fellBackFrom: string | null
}

function realize(
    resolution: Resolution,
    dependency: ServiceRef,
    input: ResolveInput,
    depth: number
): Realized {
    const { state } = input
    switch (resolution.kind) {
        case 'baseline':
        case 'environment': {
            const environmentId =
                resolution.kind === 'baseline'
                    ? input.baselineEnvironmentId
                    : resolution.environmentId
            const env = envOf(state, environmentId)
            if (!env)
                return denied(
                    `The environment ${environmentId} does not exist.`
                )
            if (!dependency.environmentIds.includes(environmentId)) {
                return denied(`${dependency.name} does not run in ${env.name}.`)
            }
            const granted = allowedAccess(
                dependency.provides,
                env,
                resolution.access,
                resolution.namespace
            )
            if (!granted) {
                return denied(
                    `${dependency.name} does not let previews use it in ${env.name} (${env.kind}).`
                )
            }
            const verb =
                resolution.kind === 'baseline'
                    ? `the one in ${env.name}, the environment this preview is cut from`
                    : `the one in ${env.name}`
            return {
                resolved: {
                    kind: 'instance',
                    serviceId: dependency.id,
                    environmentId,
                    access: granted.access,
                    namespace: granted.namespace,
                },
                health: granted.degraded ? 'degraded' : 'ok',
                reason: granted.degraded
                    ? `Uses ${verb}, but only with ${accessWords(granted.access, granted.namespace)}: ${dependency.name} does not allow ${accessWords(resolution.access, resolution.namespace)} for previews.`
                    : `Uses ${verb}, with ${accessWords(granted.access, granted.namespace)}.`,
                fellBackFrom: null,
            }
        }
        case 'peer': {
            const peerId = input.peers[dependency.id]
            if (!dependency.preview?.enabled) {
                return fallback(
                    resolution.fallback,
                    dependency,
                    input,
                    depth,
                    `${dependency.name} has preview mode turned off`
                )
            }
            if (!dependency.provides.peer) {
                return fallback(
                    resolution.fallback,
                    dependency,
                    input,
                    depth,
                    `${dependency.name} does not let other previews use its preview`
                )
            }
            if (!peerId) {
                return fallback(
                    resolution.fallback,
                    dependency,
                    input,
                    depth,
                    `This change has no preview of ${dependency.name}`
                )
            }
            return {
                resolved: { kind: 'preview', previewId: peerId },
                health: 'ok',
                reason: `Uses the preview of ${dependency.name} from the same change.`,
                fellBackFrom: null,
            }
        }
        case 'own': {
            if (!dependency.provides.own) {
                return denied(
                    `${dependency.name} does not allow a dedicated copy for a preview.`
                )
            }
            return {
                resolved: { kind: 'own', data: resolution.data },
                health: 'ok',
                reason: `Gets its own copy of ${dependency.name}, ${dataWords(resolution.data)}.`,
                fellBackFrom: null,
            }
        }
        case 'stub':
            return {
                resolved: { kind: 'stub', stubId: resolution.stubId },
                health: 'ok',
                reason: `Talks to the stub “${resolution.stubId}” instead of ${dependency.name}.`,
                fellBackFrom: null,
            }
        case 'external':
            return {
                resolved: { kind: 'external', url: resolution.url },
                health: 'ok',
                reason: `Calls ${resolution.url} instead of ${dependency.name}.`,
                fellBackFrom: null,
            }
        case 'deny':
            return denied(resolution.reason)
    }
}

function fallback(
    next: Resolution,
    dependency: ServiceRef,
    input: ResolveInput,
    depth: number,
    because: string
): Realized {
    if (depth >= MAX_FALLBACK_DEPTH)
        return denied(`${because}, and the fallbacks run too deep.`)
    const inner = realize(next, dependency, input, depth + 1)
    return {
        ...inner,
        health: inner.health === 'ok' ? 'degraded' : inner.health,
        reason: `${because}. ${inner.reason}`,
        fellBackFrom: 'peer',
    }
}

function denied(reason: string): Realized {
    return {
        resolved: { kind: 'denied', reason },
        health: 'missing',
        reason,
        fellBackFrom: null,
    }
}

export function accessWords(
    access: Access,
    namespace: NamespaceBy | null
): string {
    if (access === 'namespaced') return `its own ${namespace ?? 'namespace'}`
    return access === 'read-only' ? 'read-only access' : 'read and write access'
}

export function dataWords(
    data: Extract<Resolution, { kind: 'own' }>['data']
): string {
    switch (data.mode) {
        case 'clone':
            return `cloned from the baseline${data.copyOnWrite ? ' (copy on write)' : ''}${data.anonymize ? ', anonymised' : ', not anonymised'}`
        case 'snapshot':
            return `restored from the snapshot “${data.snapshot}”`
        case 'seed':
            return `seeded with ${data.script}`
        case 'empty':
            return data.migrate ? 'empty and migrated' : 'empty'
        case 'branch':
            return 'as a database branch'
    }
}

export const DEFAULT_DEPENDENCY: DependencyPolicy = {
    dependencyId: '*',
    rules: [],
    otherwise: { kind: 'baseline', access: 'read-only', namespace: null },
}

/** Resolves one dependency of a preview. Always returns a wiring; a refusal is a `denied` one. */
export function resolveDependency(
    input: ResolveInput,
    dependencyId: string
): Wiring {
    const dependency = input.state.services.find(
        (entry) => entry.id === dependencyId
    )
    if (!dependency) {
        return {
            dependencyId,
            resolved: {
                kind: 'denied',
                reason: 'This service no longer exists.',
            },
            chosenBy: { type: 'default' },
            reason: 'This service no longer exists.',
            pinned: false,
            health: 'missing',
        }
    }
    const dependencyPolicy =
        input.policy.dependencies.find(
            (entry) => entry.dependencyId === dependencyId
        ) ??
        input.policy.dependencies.find((entry) => entry.dependencyId === '*') ??
        DEFAULT_DEPENDENCY
    const index = dependencyPolicy.rules.findIndex((rule) =>
        evaluate(rule.when, input.ctx)
    )
    const rule = index >= 0 ? dependencyPolicy.rules[index] : undefined
    const resolution = rule ? rule.use : dependencyPolicy.otherwise
    const realized = realize(resolution, dependency, input, 0)
    return {
        dependencyId,
        resolved: realized.resolved,
        chosenBy: realized.fellBackFrom
            ? { type: 'fallback', from: realized.fellBackFrom }
            : rule
              ? {
                    type: 'rule',
                    index,
                    name: `${rule.name} (${describeCondition(rule.when)})`,
                }
              : { type: 'default' },
        reason: realized.reason,
        pinned: false,
        health: realized.health,
    }
}

/**
 * Wires a dependency to something a person chose. The result is PINNED: re-evaluating the
 * policy's conditions later leaves it alone, until someone unpins it. The dependency's own rules
 * still apply: a person cannot wire a preview to production if production does not allow it.
 */
export function wireManually(
    input: ResolveInput,
    dependencyId: string,
    resolution: Resolution,
    by: string
): Wiring {
    const dependency = input.state.services.find(
        (entry) => entry.id === dependencyId
    )
    if (!dependency) {
        return {
            dependencyId,
            resolved: {
                kind: 'denied',
                reason: 'This service no longer exists.',
            },
            chosenBy: { type: 'manual', by },
            reason: 'This service no longer exists.',
            pinned: true,
            health: 'missing',
        }
    }
    const realized = realize(resolution, dependency, input, 0)
    return {
        dependencyId,
        resolved: realized.resolved,
        chosenBy: { type: 'manual', by },
        reason: `Set by ${by}. ${realized.reason}`,
        pinned: true,
        health: realized.health,
    }
}

export function resolveAll(input: ResolveInput): Wiring[] {
    return input.service.dependsOn.map((dependencyId) =>
        resolveDependency(input, dependencyId)
    )
}

// ── violations ───────────────────────────────────────────────────────────────

/**
 * What an operator should be told about a live preview: reaching production, writing to shared
 * data, cloning real data without anonymising it, inheriting production secrets, a wiring whose
 * target is gone. Computed from the state, never stored.
 */
export function violationsFor(
    state: PreviewState,
    deployment: PreviewDeployment
): Violation[] {
    const out: Violation[] = []
    const service = state.services.find(
        (entry) => entry.id === deployment.serviceId
    )
    if (!service) return out
    const baseline = envOf(state, deployment.baselineEnvironmentId)
    const add = (severity: Violation['severity'], message: string) =>
        out.push({
            severity,
            serviceId: service.id,
            previewId: deployment.id,
            message,
        })
    const dependencyName = (id: string) =>
        state.services.find((entry) => entry.id === id)?.name ?? id

    for (const wiring of deployment.wiring) {
        const name = dependencyName(wiring.dependencyId)
        const resolved = wiring.resolved
        if (resolved.kind === 'instance') {
            const env = envOf(state, resolved.environmentId)
            if (env?.kind === 'production') {
                add(
                    resolved.access === 'read-only' ? 'warn' : 'danger',
                    resolved.access === 'read-only'
                        ? `${service.name}’s preview reads ${name} in production.`
                        : `${service.name}’s preview can change ${name} in production.`
                )
            } else if (
                resolved.access === 'read-write' &&
                dataMatters(state, wiring.dependencyId)
            ) {
                add(
                    'warn',
                    `${service.name}’s preview writes to the shared ${name} in ${env?.name ?? resolved.environmentId}: other previews and testers see its changes.`
                )
            }
        }
        if (
            resolved.kind === 'own' &&
            resolved.data.mode === 'clone' &&
            !resolved.data.anonymize &&
            baseline?.kind === 'production'
        ) {
            add(
                'danger',
                `${service.name}’s preview gets a copy of ${name} cloned from production without anonymising it.`
            )
        }
        if (
            resolved.kind === 'preview' &&
            !state.deployments.some((entry) => entry.id === resolved.previewId)
        ) {
            add(
                'warn',
                `${service.name}’s preview is wired to a preview of ${name} that no longer exists.`
            )
        }
        if (resolved.kind === 'denied')
            add(
                'warn',
                `${service.name}’s preview cannot reach ${name}: ${resolved.reason}`
            )
    }

    const policy = service.preview
    if (policy) {
        if (
            baseline?.kind === 'production' &&
            policy.secrets.source === 'inherit-baseline'
        ) {
            add(
                'danger',
                `${service.name}’s previews inherit production secrets.`
            )
        }
        if (
            policy.jobs.consumers === 'on' &&
            deployment.wiring.some(
                (wiring) =>
                    wiring.resolved.kind === 'instance' &&
                    wiring.resolved.access === 'read-write'
            )
        ) {
            add(
                'warn',
                `${service.name}’s preview runs queue consumers against shared infrastructure: it can take real jobs.`
            )
        }
        if (policy.jobs.schedulers === 'on')
            add(
                'info',
                `${service.name}’s preview runs its schedulers: expect duplicate scheduled work.`
            )
        if (policy.traffic.protection === 'none' && !policy.traffic.noIndex)
            add(
                'info',
                `${service.name}’s previews are public and indexable by search engines.`
            )
    }
    return out
}

function dataMatters(state: PreviewState, serviceId: string): boolean {
    return (
        state.services.find((entry) => entry.id === serviceId)?.stateful ===
        true
    )
}

export function allViolations(state: PreviewState): Violation[] {
    const rank = { danger: 0, warn: 1, info: 2 } as const
    return state.deployments
        .filter((deployment) => deployment.status !== 'destroying')
        .flatMap((deployment) => violationsFor(state, deployment))
        .sort(
            (a, b) =>
                rank[a.severity] - rank[b.severity] ||
                a.message.localeCompare(b.message)
        )
}

// ── policy checks (before anything runs) ─────────────────────────────────────

/** Problems a policy has on its own, shown beside the editor. */
export function policyProblems(
    policy: PreviewPolicy,
    service: ServiceRef,
    state: PreviewState
): string[] {
    const problems: string[] = []
    if (!policy.enabled) return problems
    if (policy.triggers.length === 0)
        problems.push(
            'Preview mode is on but nothing starts a preview. Add a trigger.'
        )
    if (policy.defaultBaselineId === null && policy.baseline.length === 0)
        problems.push('Choose the environment previews are cut from.')
    for (const rule of policy.baseline)
        if (!envOf(state, rule.environmentId))
            problems.push(
                `The baseline rule “${rule.name}” points at an environment that does not exist.`
            )
    if (
        policy.defaultBaselineId !== null &&
        !envOf(state, policy.defaultBaselineId)
    )
        problems.push('The default baseline environment does not exist.')
    if (policy.instance.mode === 'slot' && policy.instance.slots.length === 0)
        problems.push('Slot mode needs at least one slot.')
    if (
        policy.instance.skipWhenUnchanged &&
        policy.instance.watchPaths.length === 0 &&
        service.stateful
    )
        problems.push(
            'A stateful service cannot skip previews when unchanged without watch paths: it would never be redeployed.'
        )
    if (policy.group.by === 'label' && policy.group.labelPrefix.trim() === '')
        problems.push('Grouping by label needs a label prefix.')
    if (
        policy.secrets.inheritance.mode === 'allow-list' &&
        policy.secrets.inheritance.allowKeys.length === 0 &&
        !Object.values(policy.secrets.classification).some(
            (value) => value === 'non-secret'
        )
    )
        problems.push(
            'Baseline secret inheritance is allow-list with no keys allowed: previews cannot inherit any baseline secret.'
        )
    if (
        policy.lifecycle.expiry.mode !== 'until-closed' &&
        policy.lifecycle.expiry.mode !== 'until-merged' &&
        policy.lifecycle.expiry.hours <= 0
    )
        problems.push('The lifetime must be more than zero hours.')
    for (const dependency of policy.dependencies) {
        if (
            dependency.dependencyId !== '*' &&
            !service.dependsOn.includes(dependency.dependencyId)
        ) {
            problems.push(
                `A rule is written for ${state.services.find((entry) => entry.id === dependency.dependencyId)?.name ?? dependency.dependencyId}, which this service does not depend on.`
            )
        }
        for (const resolution of [
            dependency.otherwise,
            ...dependency.rules.map((rule) => rule.use),
        ]) {
            const production = (id: string) =>
                envOf(state, id)?.kind === 'production'
            if (
                resolution.kind === 'environment' &&
                production(resolution.environmentId) &&
                resolution.access !== 'read-only'
            ) {
                problems.push(
                    'A rule gives previews write access to production. Previews should never change production.'
                )
            }
        }
    }
    const missing = service.dependsOn.filter(
        (id) =>
            !policy.dependencies.some((entry) => entry.dependencyId === id) &&
            !policy.dependencies.some((entry) => entry.dependencyId === '*')
    )
    if (missing.length > 0) {
        problems.push(
            `No rule for ${missing.map((id) => state.services.find((entry) => entry.id === id)?.name ?? id).join(', ')}: they will use the baseline read-only.`
        )
    }
    return problems
}

export function summarizeResolved(
    resolved: Resolved,
    state: PreviewState
): string {
    switch (resolved.kind) {
        case 'instance': {
            const env = envOf(state, resolved.environmentId)
            return `${state.services.find((entry) => entry.id === resolved.serviceId)?.name ?? resolved.serviceId} in ${env?.name ?? resolved.environmentId}`
        }
        case 'preview': {
            const deployment = state.deployments.find(
                (entry) => entry.id === resolved.previewId
            )
            const service = state.services.find(
                (entry) => entry.id === deployment?.serviceId
            )
            return deployment
                ? `${service?.name ?? 'service'} preview${deployment.ref.prNumber ? ` #${String(deployment.ref.prNumber)}` : ` ${deployment.ref.branch}`}`
                : 'a preview that is gone'
        }
        case 'own':
            return 'its own copy'
        case 'stub':
            return `stub ${resolved.stubId}`
        case 'external':
            return resolved.url
        case 'denied':
            return 'nothing: refused'
    }
}
