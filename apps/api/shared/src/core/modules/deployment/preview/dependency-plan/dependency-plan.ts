/**
 * PROJ-164 — per-dependency resolution for a preview run.
 *
 * Input: a service's manifest `preview` strategy (the same
 * `PreviewSourceTemplate` the dry-run topology resolver reads) plus the
 * project's service instances. Output: one `PlannedDependency` per linked
 * dependency — target, `mode`, `action`, `seed`, ownership — and the env
 * REFS to inject into the dependent service.
 *
 * Invariants this module exists to enforce:
 *  - `shared`/`staging` REUSE long-lived instances (never owned, never torn
 *    down); `isolated`/`ephemeral` CREATE one resource per run, owned by it;
 *    `external` only LINKS.
 *  - Two concurrent runs can never own the same resource: created keys embed
 *    the run id, and reusing an instance another run owns is refused.
 *  - Links are refs (`from` + `field`), so no plaintext URL/credential is
 *    ever part of a plan; unknown or duplicate link targets fail.
 *  - Missing targets and dependency cycles fail instead of producing a plan
 *    with a silent hole.
 *  - `production` and any environment outside the allow-list is refused.
 *
 * Pure: no ports, no clock, no I/O. The preview provisioning agent persists
 * the plan, claims the created resources and passes the links to the env
 * resolver. Database data decisions delegate to `planDatabaseBranch`.
 */
import type {
    ManagedDatabaseEngine,
    PreviewLinkedService,
    PreviewSourceTemplate,
} from '@deployer/contracts-entities'

import {
    planDatabaseBranch,
    type DatabaseBranchBackup,
    type DatabaseBranchStrategy,
    type EnvLink,
    type SeedPolicy,
} from '../db-branching/db-branching'

/** The five dependency modes PROJ-164 defines. */
export type DependencyMode =
    'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'

export type DependencyAction = 'reuse' | 'create' | 'link'

export type DependencyKind = 'service' | 'database' | 'cache'

/** One service INSTANCE, i.e. a (service, environment) pair. */
export type DependencyPlanTarget = {
    serviceId: string
    name: string
    projectId: string
    /** Environment of this instance (`staging`, `preview`, a custom name…). */
    environment: string
    /** Runtime class used by the allow-list filter (`swarm`, `docker`, …). */
    runtime: string
    kind?: DependencyKind
    /** Required when `kind === 'database'`. */
    engine?: ManagedDatabaseEngine
    /** Run that owns this instance, when it is a per-run resource. */
    ownedBy?: string | null
}

export type DependencyEdge = { from: string; to: string }

export type DependencyQuotaLimits = {
    readonly maxCreated?: number
    readonly maxQuotaUnits?: number
}

export type DependencyPlanInput = {
    /** Preview run (one per PR / TTL environment). */
    runId: string
    /** The dependent service receiving the links. */
    service: DependencyPlanTarget
    /** Manifest preview strategy; null means "no preview config". */
    preview: PreviewSourceTemplate | null
    /** Every known instance in the project (possibly several environments). */
    targets: readonly DependencyPlanTarget[]
    /** Project service graph; cycles among planned targets are refused. */
    edges?: readonly DependencyEdge[]
    /** Environments a preview may attach to (production is always refused). */
    allowedEnvironments?: readonly string[]
    /** Runtime filter, e.g. only `swarm` dependencies. */
    allowedRuntimes?: readonly string[]
    /** Project filter: dependencies outside it are refused. */
    allowedProjectIds?: readonly string[]
    limits?: DependencyQuotaLimits
    /** Runtime inputs, for legacy `derive` resolution. */
    input?: { readonly pullRequestNumber?: number; readonly branch?: string }
    /** Newest-first or not; the newest completed backup wins. */
    backups?: Readonly<Record<string, readonly DatabaseBranchBackup[]>>
    /** Schema/init-script REF per dependency, for `seed: schema`. */
    schemas?: Readonly<Record<string, { readonly ref: string }>>
}

/** The backup fields branching reads (subset of `DatabaseBackupExecution`). */
export type { DatabaseBranchBackup } from '../db-branching/db-branching'

export type PlannedDependency = {
    dependencyId: string
    target: {
        readonly serviceId: string
        readonly name: string
        readonly projectId: string
        readonly environment: string
        readonly runtime: string
        readonly kind: DependencyKind
    }
    mode: DependencyMode
    action: DependencyAction
    seed: SeedPolicy
    /** `owner` is the only run allowed to tear the resource down. */
    ownership: {
        readonly owner: string | null
        readonly teardown: 'on-run-destroy' | 'never'
    }
    /** Deterministic key of a created resource; null when reused/linked. */
    resourceKey: string | null
    quotaUnits: number
}

export type DependencyQuotaUsage = {
    created: number
    reused: number
    linked: number
    quotaUnits: number
    byMode: Record<DependencyMode, number>
}

export type DependencyPlan = {
    runId: string
    serviceId: string
    environment: string
    entries: PlannedDependency[]
    /** Env refs for the dependent service, one per linked dependency. */
    links: EnvLink[]
    usage: DependencyQuotaUsage
}

export type DependencyPlanIssueCode =
    | 'missing_target'
    | 'dependency_cycle'
    | 'duplicate_dependency'
    | 'duplicate_link'
    | 'missing_engine'
    | 'unsafe_cross_environment'
    | 'cross_project'
    | 'runtime_not_allowed'
    | 'environment_not_allowed'
    | 'resource_conflict'
    | 'quota_exceeded'
    | 'no_schema'
    | 'no_backup'
    | 'backup_not_restorable'

export type DependencyPlanIssue = {
    readonly code: DependencyPlanIssueCode
    readonly detail: string
    readonly dependencyId?: string
}

export type DependencyPlanResult =
    | { ok: true; plan: DependencyPlan }
    | { ok: false; issues: DependencyPlanIssue[] }

/** A created resource claimed by a run; the registry rejects duplicates. */
export type ResourceClaim = {
    readonly runId: string
    readonly resourceKey: string
}

const DATABASE_ENV_VARS: Partial<Record<DependencyKind, string>> = {
    database: 'DATABASE_URL',
    cache: 'REDIS_URL',
}

const snake = (name: string): string =>
    name
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .toUpperCase() || 'DEPENDENCY'

/** Default env var for a dependency: DB and cache have conventional names. */
function defaultEnvVar(target: DependencyPlanTarget): string {
    const kind = target.kind ?? 'service'
    return DATABASE_ENV_VARS[kind] ?? `${snake(target.name)}_URL`
}

/**
 * Map the manifest vocabulary onto the five modes, keeping the legacy forms
 * (`linked-preview`, `fixed`, `derive`, `mock`) resolvable:
 *  - linked-preview → isolated (a fresh instance per preview),
 *  - fixed/derive    → staging (reuse the named long-lived environment),
 *  - mock            → shared (a mock service is an already-running instance).
 */
function resolveMode(
    requested: PreviewLinkedService['mode'],
    backend: PreviewSourceTemplate['backendResolution']
): DependencyMode {
    const mode: string = requested === 'inherit' ? backend.mode : requested
    switch (mode) {
        case 'shared':
        case 'staging':
        case 'isolated':
        case 'ephemeral':
        case 'external':
            return mode
        case 'fixed':
        case 'derive':
            return 'staging'
        case 'mock':
            return 'shared'
        default:
            return 'isolated'
    }
}

/** Backend-level environment for legacy `fixed` / `derive` resolutions. */
function backendEnvironment(
    backend: PreviewSourceTemplate['backendResolution'],
    input: DependencyPlanInput['input']
): string | undefined {
    if (backend.mode === 'fixed') return backend.targetEnvironment
    if (backend.mode === 'derive') {
        const fromInput =
            backend.fromInputKey === 'pullRequestNumber'
                ? input?.pullRequestNumber
                : backend.fromInputKey === 'branch'
                  ? input?.branch
                  : undefined
        return fromInput === undefined
            ? backend.fallbackEnvironment
            : String(fromInput)
    }
    return undefined
}

function backendDatabase(
    backend: PreviewSourceTemplate['backendResolution']
): PreviewLinkedService['database'] | undefined {
    if (backend.mode === 'staging') return backend.database
    if (backend.mode === 'isolated') return backend.database
    if (backend.mode === 'ephemeral') return backend.database
    return undefined
}

/** Manifest database strategy → one of the four branching strategies. */
export function databaseBranchStrategy(
    mode: DependencyMode,
    strategy: PreviewLinkedService['database'] | undefined
): DatabaseBranchStrategy {
    switch (strategy?.mode) {
        case 'staging':
            return 'reuse-staging'
        case 'empty':
            return 'create-empty'
        case 'seeded':
            return strategy.seed.kind === 'schema'
                ? 'create-seeded'
                : 'restore-latest-backup'
        case undefined:
            if (mode === 'external') return 'external'
            return mode === 'shared' || mode === 'staging'
                ? 'reuse-staging'
                : 'create-empty'
    }
}

/** Depth-first cycle path (`a → b → a`), or null. */
function findCycle(
    nodes: ReadonlySet<string>,
    edges: readonly DependencyEdge[]
): string[] | null {
    const adjacency = new Map<string, string[]>()
    for (const edge of edges) {
        if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue
        const list = adjacency.get(edge.from) ?? []
        list.push(edge.to)
        adjacency.set(edge.from, list)
    }
    const state = new Map<string, 'visiting' | 'done'>()
    const stack: string[] = []

    const visit = (node: string): string[] | null => {
        state.set(node, 'visiting')
        stack.push(node)
        for (const next of adjacency.get(node) ?? []) {
            if (state.get(next) === 'visiting') {
                return [...stack.slice(stack.indexOf(next)), next]
            }
            if (state.get(next) !== 'done') {
                const cycle = visit(next)
                if (cycle !== null) return cycle
            }
        }
        stack.pop()
        state.set(node, 'done')
        return null
    }

    for (const node of nodes) {
        if (state.get(node) === undefined) {
            const cycle = visit(node)
            if (cycle !== null) return cycle
        }
    }
    return null
}

function unsafeEnvironment(environment: string): boolean {
    return environment === 'production'
}

export function resolveDependencyPlan(
    input: DependencyPlanInput
): DependencyPlanResult {
    const issues: DependencyPlanIssue[] = []
    const entries: PlannedDependency[] = []
    const links: EnvLink[] = []
    const byMode: Record<DependencyMode, number> = {
        shared: 0,
        staging: 0,
        isolated: 0,
        ephemeral: 0,
        external: 0,
    }
    const backed = input.preview?.backendResolution ?? null
    const linked = input.preview?.linkedServices ?? []
    const runEnvironment = input.service.environment

    const targetRef = (ref: string): DependencyPlanTarget | null =>
        input.targets.find((t) => t.serviceId === ref || t.name === ref) ?? null

    const instanceOf = (
        ref: string,
        environment: string
    ): DependencyPlanTarget | null =>
        input.targets.find(
            (t) =>
                (t.serviceId === ref || t.name === ref) &&
                t.environment === environment
        ) ?? null

    const cycle = findCycle(
        new Set<string>([
            input.service.serviceId,
            ...linked.map((l) => l.serviceId),
        ]),
        input.edges ?? []
    )
    if (cycle !== null) {
        issues.push({
            code: 'dependency_cycle',
            detail: `dependency cycle: ${cycle.join(' -> ')}`,
            dependencyId: cycle[0],
        })
    }

    const usedEnvVars = new Set<string>()
    const plannedIds = new Set<string>()

    for (const dependency of linked) {
        if (plannedIds.has(dependency.serviceId)) {
            issues.push({
                code: 'duplicate_dependency',
                detail: `dependency "${dependency.serviceId}" is listed twice`,
                dependencyId: dependency.serviceId,
            })
            continue
        }
        plannedIds.add(dependency.serviceId)

        const requestedMode = resolveMode(
            dependency.mode,
            backed ?? { mode: 'linked-preview' }
        )
        const reuse = requestedMode === 'shared' || requestedMode === 'staging'
        const creates =
            requestedMode === 'isolated' || requestedMode === 'ephemeral'

        // `shared` may point at another long-lived service; otherwise the
        // dependency itself is the target.
        const reuseServiceId =
            requestedMode === 'shared' &&
            backed?.mode === 'shared' &&
            backed.targetServiceId !== undefined
                ? backed.targetServiceId
                : dependency.serviceId
        const lookupRef = reuse ? reuseServiceId : dependency.serviceId

        const base = targetRef(lookupRef)
        if (base === null) {
            issues.push({
                code: 'missing_target',
                detail: `dependency "${lookupRef}" is not a service in project ${input.service.projectId}`,
                dependencyId: dependency.serviceId,
            })
            continue
        }

        const targetEnvironment =
            dependency.fixedEnvironment ??
            (reuse
                ? (backendEnvironment(
                      backed ?? { mode: 'linked-preview' },
                      input.input
                  ) ??
                  (requestedMode === 'staging' ? 'staging' : runEnvironment))
                : runEnvironment)

        const instance = reuse ? instanceOf(lookupRef, targetEnvironment) : base
        if (reuse && instance === null) {
            issues.push({
                code: 'missing_target',
                detail: `dependency "${lookupRef}" has no "${targetEnvironment}" instance to reuse`,
                dependencyId: dependency.serviceId,
            })
            continue
        }
        const resolved = instance ?? base

        if (
            resolved.projectId !== input.service.projectId &&
            !(input.allowedProjectIds ?? []).includes(resolved.projectId)
        ) {
            issues.push({
                code: 'cross_project',
                detail: `dependency "${resolved.name}" lives in project ${resolved.projectId}, outside the filter`,
                dependencyId: dependency.serviceId,
            })
        }

        if (
            input.allowedRuntimes !== undefined &&
            !input.allowedRuntimes.includes(resolved.runtime)
        ) {
            issues.push({
                code: 'runtime_not_allowed',
                detail: `dependency "${resolved.name}" runs on ${resolved.runtime}, outside the runtime filter`,
                dependencyId: dependency.serviceId,
            })
        }

        if (
            input.allowedEnvironments !== undefined &&
            !input.allowedEnvironments.includes(targetEnvironment)
        ) {
            issues.push({
                code: 'environment_not_allowed',
                detail: `dependency "${resolved.name}" targets environment "${targetEnvironment}", outside the allow-list`,
                dependencyId: dependency.serviceId,
            })
        }

        if (
            requestedMode !== 'external' &&
            unsafeEnvironment(targetEnvironment)
        ) {
            issues.push({
                code: 'unsafe_cross_environment',
                detail: `preview run "${input.runId}" may not attach to "${targetEnvironment}" (${requestedMode})`,
                dependencyId: dependency.serviceId,
            })
        }

        if (
            reuse &&
            resolved.ownedBy !== null &&
            resolved.ownedBy !== undefined &&
            resolved.ownedBy !== input.runId
        ) {
            issues.push({
                code: 'resource_conflict',
                detail: `"${resolved.name}" is owned by run ${resolved.ownedBy}; run ${input.runId} cannot reuse it`,
                dependencyId: dependency.serviceId,
            })
        }

        const envVar = dependency.envVar ?? defaultEnvVar(resolved)
        if (usedEnvVars.has(envVar)) {
            issues.push({
                code: 'duplicate_link',
                detail: `two dependencies inject ${envVar}; declare an explicit envVar`,
                dependencyId: dependency.serviceId,
            })
        }
        usedEnvVars.add(envVar)

        const kind = resolved.kind ?? 'service'
        const database =
            kind === 'database'
                ? (dependency.database ??
                  backendDatabase(backed ?? { mode: 'linked-preview' }))
                : undefined
        const strategy = databaseBranchStrategy(requestedMode, database)

        let action: DependencyAction
        let seed: SeedPolicy = 'none'
        let ownership: PlannedDependency['ownership'] = {
            owner: null,
            teardown: 'never',
        }
        let quotaUnits = 0

        if (kind === 'database' && resolved.engine !== undefined) {
            const branch = planDatabaseBranch({
                runId: input.runId,
                dependencyId: resolved.serviceId,
                dependencyName: resolved.name,
                engine: resolved.engine,
                strategy,
                environment: targetEnvironment,
                allowedEnvironments: input.allowedEnvironments,
                schema: input.schemas?.[resolved.serviceId],
                backups: input.backups?.[resolved.serviceId],
                limits: input.limits,
            })
            if (!branch.ok) {
                for (const issue of branch.issues) {
                    issues.push({
                        code:
                            issue.code === 'unsafe_environment'
                                ? 'unsafe_cross_environment'
                                : issue.code,
                        detail: issue.detail,
                        dependencyId: dependency.serviceId,
                    })
                }
                continue
            }
            action = branch.plan.action
            seed = branch.plan.seed
            ownership = branch.plan.ownership
            quotaUnits = branch.plan.quotaUnits
        } else if (kind === 'database') {
            issues.push({
                code: 'missing_engine',
                detail: `database dependency "${resolved.name}" declares no engine`,
                dependencyId: dependency.serviceId,
            })
            continue
        } else {
            action = creates
                ? 'create'
                : requestedMode === 'external'
                  ? 'link'
                  : 'reuse'
            if (action === 'create') {
                ownership = {
                    owner: input.runId,
                    teardown: 'on-run-destroy',
                }
                quotaUnits = 1
            }
        }

        entries.push({
            dependencyId: dependency.serviceId,
            target: {
                serviceId: resolved.serviceId,
                name: resolved.name,
                projectId: resolved.projectId,
                environment: targetEnvironment,
                runtime: resolved.runtime,
                kind,
            },
            mode: requestedMode,
            action,
            seed,
            ownership,
            resourceKey:
                action === 'create'
                    ? `${input.runId}:${resolved.serviceId}`
                    : null,
            quotaUnits,
        })
        links.push({ envVar, from: resolved.name, field: 'url' })
        byMode[requestedMode] += 1
    }

    const usage: DependencyQuotaUsage = {
        created: entries.filter((e) => e.action === 'create').length,
        reused: entries.filter((e) => e.action === 'reuse').length,
        linked: entries.filter((e) => e.action === 'link').length,
        quotaUnits: entries.reduce((sum, e) => sum + e.quotaUnits, 0),
        byMode,
    }

    if (
        input.limits?.maxCreated !== undefined &&
        usage.created > input.limits.maxCreated
    ) {
        issues.push({
            code: 'quota_exceeded',
            detail: `plan creates ${String(usage.created)} resource(s), limit is ${String(input.limits.maxCreated)}`,
        })
    }
    if (
        input.limits?.maxQuotaUnits !== undefined &&
        usage.quotaUnits > input.limits.maxQuotaUnits
    ) {
        issues.push({
            code: 'quota_exceeded',
            detail: `plan needs ${String(usage.quotaUnits)} quota unit(s), limit is ${String(input.limits.maxQuotaUnits)}`,
        })
    }

    if (issues.length > 0) return { ok: false, issues }

    return {
        ok: true,
        plan: {
            runId: input.runId,
            serviceId: input.service.serviceId,
            environment: runEnvironment,
            entries,
            links,
            usage,
        },
    }
}

/** The created resources a run must register; reused/linked ones are absent. */
export function claimsFor(plan: DependencyPlan): ResourceClaim[] {
    return plan.entries.flatMap((entry) =>
        entry.resourceKey === null
            ? []
            : [{ runId: plan.runId, resourceKey: entry.resourceKey }]
    )
}

/**
 * Resources this run may destroy: created BY it, and only those. Reused
 * staging/shared instances and external links are never returned.
 */
export function planTeardown(
    plan: DependencyPlan,
    runId: string = plan.runId
): PlannedDependency[] {
    return plan.entries.filter(
        (entry) =>
            entry.action === 'create' &&
            entry.ownership.owner === runId &&
            entry.ownership.teardown === 'on-run-destroy'
    )
}
