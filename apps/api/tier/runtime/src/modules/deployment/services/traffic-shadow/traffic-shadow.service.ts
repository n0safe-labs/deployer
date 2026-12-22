import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { PlatformRole, ProjectRole } from '@deployer/auth'
import type {
    ReleaseGateCandidateTarget,
    TrafficShadowDescriptor,
    TrafficShadowDescriptorResult,
    TrafficShadowObserveBody,
    TrafficShadowPolicy,
    TrafficShadowPolicyResult,
    TrafficShadowPolicyUpsertInput,
    TrafficShadowState,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectAccessService,
    ProjectNotFound,
} from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

import {
    TrafficShadowRefused,
    TrafficShadowStorageFailed,
    trafficShadowRefused,
} from './traffic-shadow.errors'
import { TrafficShadowObservationSource } from './traffic-shadow.observation-source'
import { TrafficShadowRepository } from './traffic-shadow.repository'
import {
    buildTrafficShadowDescriptor,
    defaultPrimaryServiceName,
    validateShadowObservation,
    validateShadowPolicy,
} from './traffic-shadow.rules'
import { TrafficShadowTargetResolver } from './traffic-shadow.target-resolver'

const READ_ROLES: readonly ProjectRole[] = [
    'owner',
    'maintainer',
    'deployer',
    'member',
]
const WRITE_ROLES: readonly ProjectRole[] = ['owner', 'maintainer', 'deployer']
const PLATFORM_OPERATOR_ROLES: readonly PlatformRole[] = [
    'superAdmin',
    'admin',
    'operator',
]

export type TrafficShadowRequesterInput = {
    readonly requesterId?: string | undefined
    readonly requesterPlatformRole?: PlatformRole | null | undefined
}

export type UpsertTrafficShadowPolicyInput = TrafficShadowPolicyUpsertInput &
    TrafficShadowRequesterInput & {
        readonly serviceId: string
    }

export type TrafficShadowEnvironmentInput = TrafficShadowRequesterInput & {
    readonly serviceId: string
    readonly environment: string
}

export type TrafficShadowDescriptorInput = TrafficShadowEnvironmentInput & {
    readonly primaryServiceName?: string | undefined
}

export type RecordTrafficShadowObservationInput = TrafficShadowObserveBody &
    TrafficShadowRequesterInput & {
        readonly serviceId: string
    }

export type TrafficShadowServiceShape = {
    readonly upsertPolicy: (
        input: UpsertTrafficShadowPolicyInput
    ) => Effect.Effect<
        TrafficShadowPolicyResult,
        | TrafficShadowRefused
        | TrafficShadowStorageFailed
        | RuntimeNotFound
        | RuntimeForbidden
        | RuntimeInvalid,
        | TrafficShadowRepository
        | TrafficShadowTargetResolver
        | ProjectAccessService
        | ProjectAccessRepository
    >
    readonly getPolicy: (
        input: TrafficShadowEnvironmentInput
    ) => Effect.Effect<
        TrafficShadowPolicy | null,
        | TrafficShadowStorageFailed
        | RuntimeNotFound
        | RuntimeForbidden
        | RuntimeInvalid,
        TrafficShadowRepository | ProjectAccessService | ProjectAccessRepository
    >
    readonly getState: (
        input: TrafficShadowEnvironmentInput
    ) => Effect.Effect<
        TrafficShadowState | null,
        | TrafficShadowStorageFailed
        | RuntimeNotFound
        | RuntimeForbidden
        | RuntimeInvalid,
        TrafficShadowRepository | ProjectAccessService | ProjectAccessRepository
    >
    readonly getDescriptor: (
        input: TrafficShadowDescriptorInput
    ) => Effect.Effect<
        TrafficShadowDescriptorResult,
        | TrafficShadowRefused
        | TrafficShadowStorageFailed
        | RuntimeNotFound
        | RuntimeForbidden
        | RuntimeInvalid,
        | TrafficShadowRepository
        | TrafficShadowTargetResolver
        | ProjectAccessService
        | ProjectAccessRepository
    >
    readonly recordObservation: (
        input: RecordTrafficShadowObservationInput
    ) => Effect.Effect<
        TrafficShadowState,
        | TrafficShadowRefused
        | TrafficShadowStorageFailed
        | RuntimeNotFound
        | RuntimeForbidden
        | RuntimeInvalid,
        | TrafficShadowRepository
        | TrafficShadowObservationSource
        | ProjectAccessService
        | ProjectAccessRepository
    >
}

function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message
    return String(error)
}

/**
 * Traffic shadowing: persisted per-service/environment policy, a real Traefik
 * mirroring descriptor built only after the candidate target is verified, and
 * honest observation state (null/unknown when no source exists).
 */
export class TrafficShadowService extends Context.Service<
    TrafficShadowService,
    TrafficShadowServiceShape
>()('runtime/TrafficShadowService') {
    static readonly live = class TrafficShadowServiceImpl implements TrafficShadowServiceShape {
        private assertProjectAccess(
            projectId: string,
            requesterId: string,
            roles: readonly ProjectRole[],
            requesterPlatformRole: PlatformRole | null
        ): Effect.Effect<
            void,
            RuntimeForbidden | RuntimeNotFound | RuntimeInvalid,
            ProjectAccessService | ProjectAccessRepository
        > {
            return Effect.gen(function* () {
                if (
                    requesterPlatformRole !== null &&
                    PLATFORM_OPERATOR_ROLES.includes(requesterPlatformRole)
                ) {
                    return
                }
                const access = yield* ProjectAccessService
                yield* access
                    .assertProjectAccess(projectId, requesterId, roles)
                    .pipe(
                        Effect.asVoid,
                        Effect.mapError((error: unknown) => {
                            if (error instanceof ProjectAccessDenied) {
                                return new RuntimeForbidden({
                                    reason: error.message,
                                })
                            }
                            if (error instanceof ProjectNotFound) {
                                return new RuntimeNotFound({
                                    reason: `Project '${projectId}' not found`,
                                })
                            }
                            return new RuntimeInvalid({
                                reason: `Project access check failed: ${messageOf(error)}`,
                            })
                        })
                    )
            })
        }

        private withDefaultPort(
            candidate: ReleaseGateCandidateTarget,
            servicePort: number | null
        ): ReleaseGateCandidateTarget {
            if (candidate.port !== undefined || servicePort === null) {
                return candidate
            }
            return { ...candidate, port: servicePort }
        }

        upsertPolicy(
            input: UpsertTrafficShadowPolicyInput
        ): ReturnType<TrafficShadowServiceShape['upsertPolicy']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* TrafficShadowRepository
                const scope = yield* repository.findServiceScope(
                    input.serviceId
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service '${input.serviceId}' not found`,
                        })
                    )
                }
                if (input.requesterId !== undefined) {
                    yield* this.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        WRITE_ROLES,
                        input.requesterPlatformRole ?? null
                    )
                }
                const candidate = this.withDefaultPort(
                    input.candidate,
                    scope.servicePort
                )
                const environment = input.environment.trim()
                const validation = validateShadowPolicy({
                    environment,
                    candidate,
                    samplePercent: input.samplePercent,
                    headerMatches: input.headerMatches ?? null,
                    methods: input.methods ?? null,
                    pathPrefix: input.pathPrefix ?? null,
                })
                if (!validation.ok) {
                    return yield* Effect.fail(
                        trafficShadowRefused(
                            validation.code,
                            validation.reason,
                            {
                                dependency: validation.dependency ?? null,
                                manualPath: validation.manualPath ?? null,
                            }
                        )
                    )
                }

                const policyId = randomUUID()
                if (input.enabled) {
                    const resolver = yield* TrafficShadowTargetResolver
                    const resolved = yield* resolver.resolve({ candidate })
                    if (!resolved.available) {
                        return yield* Effect.fail(
                            trafficShadowRefused(
                                resolved.code,
                                resolved.reason,
                                {
                                    dependency: resolved.dependency,
                                    manualPath: resolved.manualPath,
                                }
                            )
                        )
                    }
                    const policy = yield* repository.upsertPolicy({
                        id: policyId,
                        organizationId: scope.organizationId,
                        projectId: scope.projectId,
                        serviceId: scope.serviceId,
                        environment,
                        enabled: true,
                        candidate,
                        samplePercent: validation.samplePercent,
                        headerMatches:
                            validation.headerMatches === null
                                ? null
                                : { ...validation.headerMatches },
                        methods:
                            validation.methods === null
                                ? null
                                : [...validation.methods],
                        pathPrefix: validation.pathPrefix,
                        updatedBy: input.requesterId ?? null,
                    })
                    const descriptor = buildTrafficShadowDescriptor({
                        policyId: policy.id,
                        serviceId: scope.serviceId,
                        environment,
                        primaryServiceName: defaultPrimaryServiceName(
                            scope.serviceId,
                            environment
                        ),
                        backendUrl: resolved.backendUrl,
                        samplePercent: policy.samplePercent,
                        headerMatches: policy.headerMatches,
                        methods: policy.methods,
                        pathPrefix: policy.pathPrefix,
                    })
                    const state = yield* repository.upsertState({
                        id: randomUUID(),
                        organizationId: scope.organizationId,
                        projectId: scope.projectId,
                        serviceId: scope.serviceId,
                        environment,
                        policyId: policy.id,
                        enabled: true,
                        status: 'configured',
                        descriptor,
                        refusalCode: null,
                        refusalReason: null,
                        dependency: null,
                        manualPath: null,
                        mirroredRequests: null,
                        totalRequests: null,
                        windowStartedAt: null,
                        windowEndedAt: null,
                        observedAt: null,
                    })
                    return { policy, state }
                }

                const policy = yield* repository.upsertPolicy({
                    id: policyId,
                    organizationId: scope.organizationId,
                    projectId: scope.projectId,
                    serviceId: scope.serviceId,
                    environment,
                    enabled: false,
                    candidate,
                    samplePercent: validation.samplePercent,
                    headerMatches:
                        validation.headerMatches === null
                            ? null
                            : { ...validation.headerMatches },
                    methods:
                        validation.methods === null
                            ? null
                            : [...validation.methods],
                    pathPrefix: validation.pathPrefix,
                    updatedBy: input.requesterId ?? null,
                })
                const state = yield* repository.upsertState({
                    id: randomUUID(),
                    organizationId: scope.organizationId,
                    projectId: scope.projectId,
                    serviceId: scope.serviceId,
                    environment,
                    policyId: policy.id,
                    enabled: false,
                    status: 'disabled',
                    descriptor: null,
                    refusalCode: null,
                    refusalReason: null,
                    dependency: null,
                    manualPath: null,
                    mirroredRequests: null,
                    totalRequests: null,
                    windowStartedAt: null,
                    windowEndedAt: null,
                    observedAt: null,
                })
                return { policy, state }
            })
        }

        getPolicy(
            input: TrafficShadowEnvironmentInput
        ): ReturnType<TrafficShadowServiceShape['getPolicy']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* TrafficShadowRepository
                const scope = yield* repository.findServiceScope(
                    input.serviceId
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service '${input.serviceId}' not found`,
                        })
                    )
                }
                if (input.requesterId !== undefined) {
                    yield* this.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        READ_ROLES,
                        input.requesterPlatformRole ?? null
                    )
                }
                return yield* repository.findPolicy(
                    scope.organizationId,
                    scope.serviceId,
                    input.environment.trim()
                )
            })
        }

        getState(
            input: TrafficShadowEnvironmentInput
        ): ReturnType<TrafficShadowServiceShape['getState']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* TrafficShadowRepository
                const scope = yield* repository.findServiceScope(
                    input.serviceId
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service '${input.serviceId}' not found`,
                        })
                    )
                }
                if (input.requesterId !== undefined) {
                    yield* this.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        READ_ROLES,
                        input.requesterPlatformRole ?? null
                    )
                }
                return yield* repository.findState(
                    scope.organizationId,
                    scope.serviceId,
                    input.environment.trim()
                )
            })
        }

        getDescriptor(
            input: TrafficShadowDescriptorInput
        ): ReturnType<TrafficShadowServiceShape['getDescriptor']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* TrafficShadowRepository
                const scope = yield* repository.findServiceScope(
                    input.serviceId
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service '${input.serviceId}' not found`,
                        })
                    )
                }
                if (input.requesterId !== undefined) {
                    yield* this.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        READ_ROLES,
                        input.requesterPlatformRole ?? null
                    )
                }
                const environment = input.environment.trim()
                const policy = yield* repository.findPolicy(
                    scope.organizationId,
                    scope.serviceId,
                    environment
                )
                if (policy === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `No traffic shadow policy exists for service '${scope.serviceId}' environment '${environment}'`,
                        })
                    )
                }
                const existing = yield* repository.findState(
                    scope.organizationId,
                    scope.serviceId,
                    environment
                )
                const baseState = {
                    id: randomUUID(),
                    organizationId: scope.organizationId,
                    projectId: scope.projectId,
                    serviceId: scope.serviceId,
                    environment,
                    policyId: policy.id,
                    enabled: policy.enabled,
                    windowStartedAt: existing?.windowStartedAt
                        ? new Date(existing.windowStartedAt)
                        : null,
                    windowEndedAt: existing?.windowEndedAt
                        ? new Date(existing.windowEndedAt)
                        : null,
                } as const

                if (!policy.enabled) {
                    let state: TrafficShadowState
                    if (existing === null) {
                        state = yield* repository.upsertState({
                            ...baseState,
                            status: 'disabled',
                            descriptor: null,
                            refusalCode: null,
                            refusalReason: null,
                            dependency: null,
                            manualPath: null,
                            mirroredRequests: null,
                            totalRequests: null,
                            observedAt: null,
                        })
                    } else {
                        state = existing
                    }
                    return {
                        serviceId: scope.serviceId,
                        environment,
                        enabled: false,
                        policy,
                        state,
                        descriptor: null,
                    }
                }

                const candidate = this.withDefaultPort(
                    policy.candidate,
                    scope.servicePort
                )
                const resolver = yield* TrafficShadowTargetResolver
                const resolved = yield* resolver.resolve({ candidate })
                if (!resolved.available) {
                    yield* repository.upsertState({
                        ...baseState,
                        status: 'refused',
                        descriptor: null,
                        refusalCode: resolved.code,
                        refusalReason: resolved.reason,
                        dependency: resolved.dependency,
                        manualPath: resolved.manualPath,
                        mirroredRequests: null,
                        totalRequests: null,
                        observedAt: null,
                    })
                    return yield* Effect.fail(
                        trafficShadowRefused(resolved.code, resolved.reason, {
                            dependency: resolved.dependency,
                            manualPath: resolved.manualPath,
                        })
                    )
                }
                const primaryServiceName =
                    input.primaryServiceName?.trim() ??
                    defaultPrimaryServiceName(scope.serviceId, environment)
                const descriptor: TrafficShadowDescriptor =
                    buildTrafficShadowDescriptor({
                        policyId: policy.id,
                        serviceId: scope.serviceId,
                        environment,
                        primaryServiceName,
                        backendUrl: resolved.backendUrl,
                        samplePercent: policy.samplePercent,
                        headerMatches: policy.headerMatches,
                        methods: policy.methods,
                        pathPrefix: policy.pathPrefix,
                    })
                const state = yield* repository.upsertState({
                    ...baseState,
                    status: 'configured',
                    descriptor,
                    refusalCode: null,
                    refusalReason: null,
                    dependency: null,
                    manualPath: null,
                    mirroredRequests: existing?.mirroredRequests ?? null,
                    totalRequests: existing?.totalRequests ?? null,
                    observedAt: existing?.observedAt
                        ? new Date(existing.observedAt)
                        : null,
                })
                return {
                    serviceId: scope.serviceId,
                    environment,
                    enabled: true,
                    policy,
                    state,
                    descriptor,
                }
            })
        }

        recordObservation(
            input: RecordTrafficShadowObservationInput
        ): ReturnType<TrafficShadowServiceShape['recordObservation']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* TrafficShadowRepository
                const scope = yield* repository.findServiceScope(
                    input.serviceId
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service '${input.serviceId}' not found`,
                        })
                    )
                }
                if (input.requesterId !== undefined) {
                    yield* this.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        WRITE_ROLES,
                        input.requesterPlatformRole ?? null
                    )
                }
                const environment = input.environment.trim()
                const policy = yield* repository.findPolicy(
                    scope.organizationId,
                    scope.serviceId,
                    environment
                )
                if (policy === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `No traffic shadow policy exists for service '${scope.serviceId}' environment '${environment}'`,
                        })
                    )
                }
                if (!policy.enabled) {
                    return yield* Effect.fail(
                        trafficShadowRefused(
                            'shadow_disabled',
                            `Traffic shadowing is disabled for service '${scope.serviceId}' environment '${environment}'`,
                            {
                                manualPath:
                                    'Enable the traffic shadow policy before recording observations.',
                            }
                        )
                    )
                }
                const state = yield* repository.findState(
                    scope.organizationId,
                    scope.serviceId,
                    environment
                )
                const windowEndedAt = new Date()
                const windowStartedAt = new Date(
                    windowEndedAt.getTime() - input.windowSeconds * 1_000
                )
                const source = yield* TrafficShadowObservationSource
                const observation = yield* source.observe({
                    serviceId: scope.serviceId,
                    environment,
                    windowStartedAt,
                    windowEndedAt,
                })
                const baseState = {
                    id: randomUUID(),
                    organizationId: scope.organizationId,
                    projectId: scope.projectId,
                    serviceId: scope.serviceId,
                    environment,
                    policyId: policy.id,
                    enabled: true,
                    descriptor: state?.descriptor ?? null,
                    windowStartedAt,
                    windowEndedAt,
                } as const
                if (!observation.available) {
                    yield* repository.upsertState({
                        ...baseState,
                        status: 'unknown',
                        refusalCode: 'observation_source_unavailable',
                        refusalReason: observation.reason,
                        dependency: observation.dependency,
                        manualPath: observation.manualPath,
                        mirroredRequests: null,
                        totalRequests: null,
                        observedAt: null,
                    })
                    return yield* Effect.fail(
                        trafficShadowRefused(
                            'observation_source_unavailable',
                            observation.reason,
                            {
                                dependency: observation.dependency,
                                manualPath: observation.manualPath,
                            }
                        )
                    )
                }
                const counts = validateShadowObservation({
                    mirroredRequests: observation.mirroredRequests,
                    totalRequests: observation.totalRequests,
                })
                if (!counts.ok) {
                    yield* repository.upsertState({
                        ...baseState,
                        status: 'unknown',
                        refusalCode: 'observation_invalid',
                        refusalReason: counts.reason,
                        dependency: 'traffic shadow observation source',
                        manualPath:
                            'Fix the observation source to return non-negative integer mirrored/total counts (mirrored <= total).',
                        mirroredRequests: null,
                        totalRequests: null,
                        observedAt: null,
                    })
                    return yield* Effect.fail(
                        trafficShadowRefused(
                            'observation_invalid',
                            counts.reason,
                            {
                                dependency: 'traffic shadow observation source',
                                manualPath:
                                    'Fix the observation source to return non-negative integer mirrored/total counts (mirrored <= total).',
                            }
                        )
                    )
                }
                return yield* repository.upsertState({
                    ...baseState,
                    status: 'observed',
                    refusalCode: null,
                    refusalReason: null,
                    dependency: null,
                    manualPath: null,
                    mirroredRequests: counts.mirroredRequests,
                    totalRequests: counts.totalRequests,
                    observedAt: windowEndedAt,
                })
            })
        }
    }
}
