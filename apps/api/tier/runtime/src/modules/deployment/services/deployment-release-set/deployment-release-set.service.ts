import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import type { PlatformRole } from '@deployer/auth'
import type { DeploymentStatus } from '@deployer/contracts-entities'
import type { EffectHostShape } from '@deployer/nest-effect'
import type {
    DeploymentReleaseSet,
    DeploymentReleaseSetCreateInput,
    DeploymentReleaseSetListInput,
    DeploymentReleaseSetListResult,
    DeploymentReleaseSetMember,
    DeploymentReleaseSetStatus,
    DeploymentReleaseSetSummary,
    DeploymentReleaseSetWave,
} from '@deployer/runtime-contracts/modules/deployment/cascade'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { attempt } from '@deployer/shared/core/utils/effects'
import {
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

import {
    planDeploymentReleaseSet,
    type CascadeDependencyEdge,
    type DeploymentReleaseSetPlan,
} from '../deployment-cascade/deployment-cascade.policy'

import type { ProjectActivityClientShape } from '../../activity/project-activity.client'
import type { DeploymentServiceShape } from '../deployment/deployment.service'
import type {
    DeploymentRun,
    DeploymentRunRepositoryShape,
} from '../../repositories/deployment-run.repository'
import type { DeploymentRepository } from '../../repositories/deployment.repository'

/** The idempotency record lives this long; a retry after that is a new release, not a replay. */
const RELEASE_SET_IDEMPOTENCY_TTL_MS = 10 * 60 * 1_000

/** The deployment-core calls a release set makes, and nothing else. */
export type DeploymentReleaseSetDeployments = Pick<
    DeploymentServiceShape,
    | 'deployCascade'
    | 'assertServiceWriteAccess'
    | 'assertReadAccess'
    | 'getDeploymentById'
>

type PlannedReleaseSetMember = {
    readonly serviceId: string
    readonly serviceName: string | null
    readonly deploymentId: string | null
    readonly requested: boolean
    readonly isRequired: boolean
}

type PlannedReleaseSetWave = {
    readonly index: number
    readonly members: readonly PlannedReleaseSetMember[]
}

/**
 * What the wrapper run row persists as its plan. It is also the release set's data model: the
 * wrapper row is the set's identity, and each member names the deployment the run created for it.
 */
type ReleaseSetPlan = {
    readonly releaseSet: true
    readonly projectId: string
    readonly requestedServiceIds: readonly string[]
    readonly waves: readonly PlannedReleaseSetWave[]
    readonly services: readonly PlannedReleaseSetMember[]
}

type CachedReleaseSet = {
    readonly fingerprint: string
    readonly releaseSet: DeploymentReleaseSet
    readonly expiresAt: number
}

const TERMINAL_MEMBER_STATUSES: readonly DeploymentStatus[] = [
    'success',
    'failed',
    'cancelled',
]

/** Members that have not started yet (an approval-parked member has not started either). */
const NOT_STARTED_MEMBER_STATUSES: readonly DeploymentStatus[] = [
    'pending',
    'awaiting_approval',
    'queued',
]

function uniqueServiceIds(serviceIds: readonly string[]): string[] {
    return [...new Set(serviceIds)]
}

function fingerprintOf(input: {
    readonly serviceIds: readonly string[]
    readonly environment: string
    readonly environmentId: string | null
}): string {
    return JSON.stringify({
        serviceIds: input.serviceIds,
        environment: input.environment,
        environmentId: input.environmentId,
    })
}

function failureMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/** A refusal to read one project, which `list` skips instead of failing the whole page. */
function isAccessRefusal(error: unknown): boolean {
    return (
        error instanceof RuntimeNotFound ||
        error instanceof RuntimeInvalid ||
        error instanceof RuntimeForbidden
    )
}

function memberOf(value: unknown): PlannedReleaseSetMember | null {
    if (!isRecord(value) || typeof value.serviceId !== 'string') return null
    return {
        serviceId: value.serviceId,
        serviceName:
            typeof value.serviceName === 'string' ? value.serviceName : null,
        deploymentId:
            typeof value.deploymentId === 'string' ? value.deploymentId : null,
        requested: value.requested === true,
        isRequired: value.isRequired === true,
    }
}

/**
 * Read the wrapper plan a run row carries, or `null` when it is not a release set. The plan is
 * written by this service and stored as JSONB, so it is validated structurally rather than trusted
 * blindly: a row written by an older shape is a 404 for this surface, never a crash.
 */
function readReleaseSetPlan(
    plan: Record<string, unknown>
): ReleaseSetPlan | null {
    if (plan.releaseSet !== true || typeof plan.projectId !== 'string') {
        return null
    }
    if (!Array.isArray(plan.waves) || !Array.isArray(plan.services)) {
        return null
    }

    const waves: PlannedReleaseSetWave[] = []
    for (const [index, rawWave] of plan.waves.entries()) {
        if (!isRecord(rawWave) || !Array.isArray(rawWave.members)) return null
        const members: PlannedReleaseSetMember[] = []
        for (const rawMember of rawWave.members) {
            const parsed = memberOf(rawMember)
            if (parsed === null) return null
            members.push(parsed)
        }
        waves.push({ index, members })
    }

    const services: PlannedReleaseSetMember[] = []
    for (const rawMember of plan.services) {
        const parsed = memberOf(rawMember)
        if (parsed === null) return null
        services.push(parsed)
    }

    const requestedServiceIds = Array.isArray(plan.requestedServiceIds)
        ? plan.requestedServiceIds.filter(
              (serviceId): serviceId is string => typeof serviceId === 'string'
          )
        : []

    return {
        releaseSet: true,
        projectId: plan.projectId,
        requestedServiceIds,
        waves,
        services,
    }
}

/**
 * The set-level verdict over its members. Order matters:
 * running (something is moving) → queued (nothing started yet) → succeeded → cancelled →
 * partial (some released, some did not) → failed.
 */
function aggregateStatus(
    members: readonly DeploymentReleaseSetMember[]
): DeploymentReleaseSetStatus {
    if (members.length === 0) return 'failed'
    const statuses = members.map((member) => member.status)
    if (statuses.some((status) => !TERMINAL_MEMBER_STATUSES.includes(status))) {
        return statuses.every((status) =>
            NOT_STARTED_MEMBER_STATUSES.includes(status)
        )
            ? 'queued'
            : 'running'
    }
    const succeeded = statuses.filter((status) => status === 'success').length
    const cancelled = statuses.filter((status) => status === 'cancelled').length
    const failed = statuses.length - succeeded - cancelled
    if (succeeded === statuses.length) return 'succeeded'
    if (succeeded === 0 && cancelled === statuses.length) return 'cancelled'
    if (succeeded > 0 && failed + cancelled > 0) return 'partial'
    return 'failed'
}

function terminalFailureMessage(
    status: DeploymentReleaseSetStatus,
    members: readonly DeploymentReleaseSetMember[]
): string {
    const succeeded = members.filter(
        (member) => member.status === 'success'
    ).length
    if (status === 'partial') {
        return `Release set finished partially: ${String(succeeded)} of ${String(members.length)} services succeeded.`
    }
    if (status === 'cancelled') {
        return 'Release set was cancelled before any service succeeded.'
    }
    return `Release set failed: none of ${String(members.length)} services succeeded.`
}

function summaryStatusOf(run: DeploymentRun): DeploymentReleaseSetStatus {
    if (run.status === 'succeeded') return 'succeeded'
    if (run.status === 'failed') return 'failed'
    if (run.status === 'torn_down') return 'cancelled'
    return 'running'
}

/**
 * Multi-service release sets: name several services in one project and deploy their dependency
 * closure as ordered waves.
 *
 * The wrapper `deployment_runs` row is the set's identity (`releaseSetId`); the per-member
 * deployments are read by the ids stored on that row. Execution reuses the single-root cascade
 * (`DeploymentService.deployCascade`) once per requested root that no other requested service
 * depends on. A dependency shared by two roots is therefore triggered by both cascades — a reported
 * limitation of composing the existing single-root executor; a single-run multi-root executor would
 * have to live in `deployment.service.ts`, which this service deliberately does not change.
 *
 * Idempotency is process-local (a Map keyed by actor + key, with a 10-minute TTL): it deduplicates a
 * client retry inside one runtime process, not across replicas or restarts. Durable dedupe would
 * need a unique constraint on the run row.
 */
export type DeploymentReleaseSetServiceShape = {
    readonly create: (
        input: DeploymentReleaseSetCreateInput,
        requesterId: string,
        requesterPlatformRole: PlatformRole | null
    ) => Effect.Effect<DeploymentReleaseSet, unknown>
    readonly get: (
        releaseSetId: string,
        requesterId: string,
        requesterPlatformRole: PlatformRole | null
    ) => Effect.Effect<DeploymentReleaseSet, unknown>
    readonly list: (
        input: DeploymentReleaseSetListInput,
        requesterId: string,
        requesterPlatformRole: PlatformRole | null
    ) => Effect.Effect<DeploymentReleaseSetListResult, unknown>
}

export class DeploymentReleaseSetService extends Context.Service<
    DeploymentReleaseSetService,
    DeploymentReleaseSetServiceShape
>()('runtime/DeploymentReleaseSetService') {
    static readonly live = class DeploymentReleaseSetServiceImpl implements DeploymentReleaseSetServiceShape {
        private readonly idempotency = new Map<string, CachedReleaseSet>()

        constructor(
            private readonly deployments: DeploymentReleaseSetDeployments,
            private readonly repository: DeploymentRepository,
            private readonly runs: DeploymentRunRepositoryShape,
            private readonly host: EffectHostShape,
            /**
             * Optional by design: the deployment module binds the D05
             * project-activity client so a created set stamps
             * `release_created` on the project feed; without it nothing is
             * recorded. Recording never fails creation (see the anchor).
             */
            private readonly activityClient?: ProjectActivityClientShape
        ) {}

        create(
            input: DeploymentReleaseSetCreateInput,
            requesterId: string,
            requesterPlatformRole: PlatformRole | null
        ): ReturnType<DeploymentReleaseSetServiceShape['create']> {
            return attempt(async () => {
                const requested = uniqueServiceIds(input.serviceIds)
                const firstRequested = requested[0]
                if (firstRequested === undefined) {
                    throw new RuntimeInvalid({
                        reason: 'A release set must name at least one service',
                    })
                }
                const fingerprint = fingerprintOf({
                    serviceIds: requested,
                    environment: input.environment,
                    environmentId: input.environmentId ?? null,
                })
                if (input.idempotencyKey !== undefined) {
                    const cached = this.readIdempotent(
                        requesterId,
                        input.idempotencyKey
                    )
                    if (cached !== null) {
                        if (cached.fingerprint !== fingerprint) {
                            throw new RuntimeInvalid({
                                reason: `Idempotency key '${input.idempotencyKey}' was already used for a different release set`,
                            })
                        }
                        return cached.releaseSet
                    }
                }

                // One project per set: every requested service must resolve, and they must agree.
                let projectId: string | null = null
                for (const serviceId of requested) {
                    const serviceProjectId =
                        await this.repository.getServiceProjectId(serviceId)
                    if (serviceProjectId === null) {
                        throw new RuntimeNotFound({
                            reason: `Service '${serviceId}' not found`,
                        })
                    }
                    if (projectId === null) {
                        projectId = serviceProjectId
                        continue
                    }
                    if (serviceProjectId !== projectId) {
                        throw new RuntimeInvalid({
                            reason: `Release set services must belong to one project: '${firstRequested}' is in project '${projectId}', but '${serviceId}' is in project '${serviceProjectId}'`,
                        })
                    }
                }
                if (projectId === null) {
                    throw new RuntimeNotFound({
                        reason: `Service '${firstRequested}' not found`,
                    })
                }

                const edges = await this.collectDependencyEdges(
                    requested,
                    projectId
                )
                for (const serviceId of requested) {
                    await this.host.runUnwrapped(
                        this.deployments.assertServiceWriteAccess(
                            serviceId,
                            requesterId,
                            requesterPlatformRole
                        )
                    )
                }

                const plan = planDeploymentReleaseSet({
                    serviceIds: requested,
                    edges,
                })
                if (plan.waves.length === 0) {
                    throw new RuntimeInvalid({
                        reason: 'A release set must name at least one deployable service',
                    })
                }

                const names = await this.resolveServiceNames(plan)
                const plannedWaves: PlannedReleaseSetWave[] = plan.waves.map(
                    (wave, index) => ({
                        index,
                        members: wave.map((node) => ({
                            serviceId: node.serviceId,
                            serviceName: names.get(node.serviceId) ?? null,
                            deploymentId: null,
                            requested: node.requested,
                            isRequired: node.isRequired,
                        })),
                    })
                )

                const releaseSetId = randomUUID()
                const initialPlan: ReleaseSetPlan = {
                    releaseSet: true,
                    projectId,
                    requestedServiceIds: requested,
                    waves: plannedWaves,
                    services: plannedWaves.flatMap((wave) => [...wave.members]),
                }
                // THE identity row, written before anything is queued: a crash after this point still
                // leaves a set the caller can read and a run the ledger can reconcile.
                const run = await this.host.runUnwrapped(
                    this.runs.createRun({
                        id: releaseSetId,
                        kind: 'cascade',
                        rootServiceId: firstRequested,
                        environment: input.environment,
                        plan: initialPlan,
                        actor: { userId: requesterId },
                    })
                )

                const deploymentsByService = new Map<string, string>()
                try {
                    for (const root of this.executionRoots(
                        requested,
                        edges,
                        plan
                    )) {
                        const trigger: DeploymentTriggerInput = {
                            serviceId: root,
                            environment: input.environment,
                            ...(input.environmentId === undefined
                                ? {}
                                : { environmentId: input.environmentId }),
                        }
                        const result = await this.host.runUnwrapped(
                            this.deployments.deployCascade(
                                trigger,
                                requesterId,
                                requesterPlatformRole
                            )
                        )
                        for (const wave of result.waves) {
                            for (const entry of wave.deployments) {
                                // First cascade wins: a shared dependency is reported by the first
                                // root that triggered it (see the class JSDoc limitation).
                                if (
                                    !deploymentsByService.has(entry.serviceId)
                                ) {
                                    deploymentsByService.set(
                                        entry.serviceId,
                                        entry.deploymentId
                                    )
                                }
                            }
                        }
                    }
                } catch (error) {
                    // The trigger failed; the waves it already queued keep running. The wrapper row
                    // says "failed" so a later read reports what actually happened per member.
                    const reason = failureMessage(error)
                    try {
                        await this.host.runUnwrapped(
                            this.runs.updateRun(releaseSetId, {
                                status: 'failed',
                                error: reason,
                            })
                        )
                    } catch {
                        // The trigger failure is the one the caller sees.
                    }
                    throw error
                }

                const waves = plannedWaves.map((wave) => ({
                    index: wave.index,
                    members: wave.members.map((member) => ({
                        ...member,
                        deploymentId:
                            deploymentsByService.get(member.serviceId) ?? null,
                    })),
                }))
                const services = waves.flatMap((wave) => [...wave.members])
                await this.host.runUnwrapped(
                    this.runs.updateRun(releaseSetId, {
                        plan: {
                            ...initialPlan,
                            waves,
                            services,
                        },
                    })
                )

                const releaseSet: DeploymentReleaseSet = {
                    releaseSetId,
                    projectId,
                    environment: input.environment,
                    status: 'queued',
                    waves: waves.map((wave) => ({
                        index: wave.index,
                        members: wave.members.map((member) =>
                            this.toContractMember(member, {
                                status: 'queued',
                                error: null,
                            })
                        ),
                    })),
                    services: services.map((member) =>
                        this.toContractMember(member, {
                            status: 'queued',
                            error: null,
                        })
                    ),
                    createdAt: run.createdAt,
                    finishedAt: null,
                }
                if (input.idempotencyKey !== undefined) {
                    this.writeIdempotent(requesterId, input.idempotencyKey, {
                        fingerprint,
                        releaseSet,
                        expiresAt: Date.now() + RELEASE_SET_IDEMPOTENCY_TTL_MS,
                    })
                }

                // D05 §g: stamp `release_created` on the project feed,
                // once per set actually created. The anchor is here — after
                // the wrapper run row exists, its cascades are triggered
                // and the plan is persisted — so a trigger failure (which
                // rethrows above) records nothing, and an idempotent replay
                // (which returns the cached set near the top of `create`)
                // never reaches this line a second time. Recording is a
                // side fact: the client never fails by contract, and this
                // guard keeps even a misbehaving client from failing a
                // creation that already succeeded.
                if (this.activityClient !== undefined) {
                    const activityClient = this.activityClient
                    try {
                        await this.host.runUnwrapped(
                            activityClient.record({
                                projectId,
                                actorKind: 'system',
                                kind: 'release_created',
                                resourceKind: 'release',
                                resourceId: releaseSetId,
                                resourceLabel: `Release set in ${input.environment}`,
                                href: `/releases/sets/${releaseSetId}`,
                                detail: `Release set created in ${input.environment} for ${String(requested.length)} requested service(s)`,
                                metadata: {
                                    releaseSetId,
                                    environment: input.environment,
                                    serviceIds: requested,
                                    serviceCount: requested.length,
                                },
                            })
                        )
                    } catch (cause) {
                        await this.host.runUnwrapped(
                            Effect.logWarning(
                                `project activity "release_created" for release set ${releaseSetId} (project ${projectId}) was not recorded: ${
                                    cause instanceof Error
                                        ? cause.message
                                        : String(cause)
                                }`
                            )
                        )
                    }
                }
                return releaseSet
            })
        }

        get(
            releaseSetId: string,
            requesterId: string,
            requesterPlatformRole: PlatformRole | null
        ): ReturnType<DeploymentReleaseSetServiceShape['get']> {
            return attempt(async () => {
                const run = await this.host.runUnwrapped(
                    this.runs.findRun(releaseSetId)
                )
                const plan = run === null ? null : readReleaseSetPlan(run.plan)
                if (run === null || plan === null) {
                    throw new RuntimeNotFound({
                        reason: `Release set '${releaseSetId}' not found`,
                    })
                }
                await this.host.runUnwrapped(
                    this.deployments.assertReadAccess(
                        { projectId: plan.projectId },
                        requesterId,
                        requesterPlatformRole
                    )
                )

                const { waves, members } = await this.resolvePlanMembers(plan)
                const status = aggregateStatus(members)

                let finishedRun = run
                if (
                    status !== 'queued' &&
                    status !== 'running' &&
                    run.status !==
                        (status === 'succeeded' ? 'succeeded' : 'failed')
                ) {
                    const desired =
                        status === 'succeeded' ? 'succeeded' : 'failed'
                    try {
                        const updated = await this.host.runUnwrapped(
                            this.runs.updateRun(releaseSetId, {
                                status: desired,
                                error:
                                    status === 'succeeded'
                                        ? null
                                        : terminalFailureMessage(
                                              status,
                                              members
                                          ),
                            })
                        )
                        if (updated !== null) finishedRun = updated
                    } catch {
                        // Reading the set must answer even when its bookkeeping cannot.
                    }
                }

                const terminal = status !== 'queued' && status !== 'running'
                return {
                    releaseSetId,
                    projectId: plan.projectId,
                    environment: run.environment,
                    status,
                    waves,
                    services: members,
                    createdAt: run.createdAt,
                    finishedAt: terminal ? finishedRun.updatedAt : null,
                }
            })
        }

        list(
            input: DeploymentReleaseSetListInput,
            requesterId: string,
            requesterPlatformRole: PlatformRole | null
        ): ReturnType<DeploymentReleaseSetServiceShape['list']> {
            return attempt(async () => {
                const runs = await this.host.runUnwrapped(
                    this.runs.listReleaseSetRuns({
                        ...(input.environment === undefined
                            ? {}
                            : { environment: input.environment }),
                        limit: input.limit,
                        offset: input.offset,
                    })
                )
                const items: DeploymentReleaseSetSummary[] = []
                for (const run of runs) {
                    const plan = readReleaseSetPlan(run.plan)
                    if (plan === null) continue
                    try {
                        await this.host.runUnwrapped(
                            this.deployments.assertReadAccess(
                                { projectId: plan.projectId },
                                requesterId,
                                requesterPlatformRole
                            )
                        )
                    } catch (error) {
                        // A page is the caller's projects only; one unreadable project is skipped.
                        if (isAccessRefusal(error)) continue
                        throw error
                    }

                    let status = summaryStatusOf(run)
                    let finishedAt =
                        run.status === 'running' ? null : run.updatedAt
                    if (run.status === 'running') {
                        // The wrapper row only flips when something reads the set; a completed set
                        // nobody opened would otherwise be listed as running forever. Resolve the
                        // members here, sequentially, for the rows that are still open.
                        try {
                            const { members } =
                                await this.resolvePlanMembers(plan)
                            const aggregate = aggregateStatus(members)
                            if (
                                aggregate !== 'queued' &&
                                aggregate !== 'running'
                            ) {
                                status = aggregate
                                let finishedRun = run
                                try {
                                    const updated =
                                        await this.host.runUnwrapped(
                                            this.runs.updateRun(run.id, {
                                                status:
                                                    aggregate === 'succeeded'
                                                        ? 'succeeded'
                                                        : 'failed',
                                                error:
                                                    aggregate === 'succeeded'
                                                        ? null
                                                        : terminalFailureMessage(
                                                              aggregate,
                                                              members
                                                          ),
                                            })
                                        )
                                    if (updated !== null) finishedRun = updated
                                } catch {
                                    // Bookkeeping is best effort: the computed status still stands,
                                    // and the row's existing timestamp is the best finish time.
                                }
                                finishedAt = finishedRun.updatedAt
                            }
                        } catch {
                            // A member read failed. The list is a screen: keep the stored status for
                            // this row and keep going rather than blanking the page.
                        }
                    }

                    items.push({
                        releaseSetId: run.id,
                        projectId: plan.projectId,
                        environment: run.environment,
                        status,
                        serviceCount: new Set(
                            plan.services.map((member) => member.serviceId)
                        ).size,
                        createdAt: run.createdAt,
                        finishedAt,
                    })
                }
                return { items }
            })
        }

        /**
         * Every dependency edge reachable from the requested services, with the cascade's persisted
         * policy: a cross-project edge is refused, and a reused/linked target is not deployed by the
         * set (it still travels on the edge, `deployable: false`, exactly as the cascade collects it).
         */
        private async collectDependencyEdges(
            serviceIds: readonly string[],
            projectId: string
        ): Promise<CascadeDependencyEdge[]> {
            const edges: CascadeDependencyEdge[] = []
            const seen = new Set<string>(serviceIds)
            const pending = [...serviceIds]
            while (pending.length > 0) {
                const current = pending.shift()
                if (current === undefined) continue
                for (const dependency of await this.repository.getServiceDependencies(
                    current
                )) {
                    if (dependency.dependsOnProjectId !== projectId) {
                        throw new RuntimeInvalid({
                            reason: `Service '${current}' depends on '${dependency.dependsOnServiceId}' in another project; a release set cannot deploy across project boundaries`,
                        })
                    }
                    const targetConfig = isRecord(dependency.targetConfig)
                        ? dependency.targetConfig
                        : null
                    const mode =
                        typeof targetConfig?.mode === 'string'
                            ? targetConfig.mode
                            : null
                    const deployable =
                        mode === null ||
                        mode === 'isolated' ||
                        mode === 'ephemeral'
                    edges.push({
                        serviceId: current,
                        dependsOnServiceId: dependency.dependsOnServiceId,
                        isRequired: dependency.isRequired && deployable,
                        deployable,
                    })
                    if (!seen.has(dependency.dependsOnServiceId)) {
                        seen.add(dependency.dependsOnServiceId)
                        pending.push(dependency.dependsOnServiceId)
                    }
                }
            }
            return edges
        }

        /**
         * The requested services that are NOT in the dependency closure of another requested
         * service. Each is triggered once, in wave order, so a set that names `web` and `api` where
         * `web` depends on `api` triggers only `web` (its cascade already covers `api`).
         */
        private executionRoots(
            requested: readonly string[],
            edges: readonly CascadeDependencyEdge[],
            plan: DeploymentReleaseSetPlan
        ): string[] {
            const dependsOn = new Map<string, string[]>()
            for (const edge of edges) {
                if (edge.deployable === false) continue
                const list = dependsOn.get(edge.serviceId) ?? []
                list.push(edge.dependsOnServiceId)
                dependsOn.set(edge.serviceId, list)
            }
            const requestedSet = new Set(requested)
            const covered = new Set<string>()
            for (const root of requested) {
                const seen = new Set<string>([root])
                const pending = [...(dependsOn.get(root) ?? [])]
                while (pending.length > 0) {
                    const dependency = pending.pop()
                    if (dependency === undefined || seen.has(dependency))
                        continue
                    seen.add(dependency)
                    if (requestedSet.has(dependency)) covered.add(dependency)
                    pending.push(...(dependsOn.get(dependency) ?? []))
                }
            }

            const waveIndex = new Map<string, number>()
            for (const [index, wave] of plan.waves.entries()) {
                for (const node of wave) waveIndex.set(node.serviceId, index)
            }
            return requested
                .filter((serviceId) => !covered.has(serviceId))
                .sort(
                    (left, right) =>
                        (waveIndex.get(left) ?? 0) -
                            (waveIndex.get(right) ?? 0) ||
                        left.localeCompare(right)
                )
        }

        private async resolveServiceNames(
            plan: DeploymentReleaseSetPlan
        ): Promise<Map<string, string | null>> {
            const ids = [
                ...new Set(
                    plan.waves.flatMap((wave) =>
                        wave.map((node) => node.serviceId)
                    )
                ),
            ]
            const names = new Map<string, string | null>()
            await Promise.all(
                ids.map(async (serviceId) => {
                    names.set(
                        serviceId,
                        await this.repository.findServiceName(serviceId)
                    )
                })
            )
            return names
        }

        /** Resolve every stored member against its deployment row, wave by wave, sequentially. */
        private async resolvePlanMembers(plan: ReleaseSetPlan): Promise<{
            readonly waves: DeploymentReleaseSetWave[]
            readonly members: DeploymentReleaseSetMember[]
        }> {
            const waves: DeploymentReleaseSetWave[] = []
            for (const wave of plan.waves) {
                const members: DeploymentReleaseSetMember[] = []
                for (const planned of wave.members) {
                    members.push(await this.resolveMember(planned))
                }
                waves.push({ index: wave.index, members })
            }
            return { waves, members: waves.flatMap((wave) => wave.members) }
        }

        /** Resolve one stored member against its deployment row, for a read of the set. */
        private async resolveMember(
            planned: PlannedReleaseSetMember
        ): Promise<DeploymentReleaseSetMember> {
            if (planned.deploymentId === null) {
                return this.toContractMember(planned, {
                    status: 'failed',
                    error: 'deployment was not queued',
                })
            }
            try {
                const deployment = await this.host.runUnwrapped(
                    this.deployments.getDeploymentById(planned.deploymentId)
                )
                return this.toContractMember(planned, {
                    status: deployment.status,
                    error: deployment.errorMessage ?? null,
                })
            } catch (error) {
                // The run outlived its deployment row (retention, manual cleanup): report it instead
                // of failing the whole set, because every other member is still readable.
                if (error instanceof RuntimeNotFound) {
                    return this.toContractMember(planned, {
                        status: 'failed',
                        error: 'deployment record not found',
                    })
                }
                throw error
            }
        }

        private toContractMember(
            planned: PlannedReleaseSetMember,
            result: {
                readonly status: DeploymentStatus
                readonly error: string | null
            }
        ): DeploymentReleaseSetMember {
            return {
                serviceId: planned.serviceId,
                serviceName: planned.serviceName,
                deploymentId: planned.deploymentId,
                status: result.status,
                requested: planned.requested,
                error: result.error,
            }
        }

        private idempotencyCacheKey(
            requesterId: string,
            idempotencyKey: string
        ): string {
            return `${requesterId}:${idempotencyKey}`
        }

        private readIdempotent(
            requesterId: string,
            idempotencyKey: string
        ): CachedReleaseSet | null {
            const key = this.idempotencyCacheKey(requesterId, idempotencyKey)
            const cached = this.idempotency.get(key)
            if (cached === undefined) return null
            if (cached.expiresAt <= Date.now()) {
                this.idempotency.delete(key)
                return null
            }
            return cached
        }

        private writeIdempotent(
            requesterId: string,
            idempotencyKey: string,
            cached: CachedReleaseSet
        ): void {
            this.idempotency.set(
                this.idempotencyCacheKey(requesterId, idempotencyKey),
                cached
            )
        }
    }
}
