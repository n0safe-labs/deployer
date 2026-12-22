import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import {
    TRAFFIC_SHADOW_REFUSED_CODE,
    trafficShadowDescriptorContract,
    trafficShadowObserveContract,
    trafficShadowPolicyGetContract,
    trafficShadowPolicyUpsertContract,
    trafficShadowStateGetContract,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'
import { accessDeferred, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { callerId, platformRoleOf } from '../../controllers/requester'

import {
    TrafficShadowRefused,
    TrafficShadowStorageFailed,
    type TrafficShadowDomainError,
} from './traffic-shadow.errors'
import { TrafficShadowService } from './traffic-shadow.service'

const READ_SCOPE_REASON =
    'the traffic shadow service resolves the stored service project and verifies caller membership before reading shadow policy, state or descriptors'

const WRITE_SCOPE_REASON =
    'the traffic shadow service resolves the stored service project and verifies owner/maintainer/deployer access before mutating policy or observation state'

function toOrpcError(
    error: TrafficShadowDomainError
): ORPCError<string, unknown> {
    if (error instanceof TrafficShadowRefused) {
        return new ORPCError(TRAFFIC_SHADOW_REFUSED_CODE, {
            message: error.reason,
            data: {
                code: error.code,
                message: error.reason,
                reason: error.reason,
                dependency: error.dependency,
                manualPath: error.manualPath,
            },
        })
    }
    if (error instanceof TrafficShadowStorageFailed) {
        return new ORPCError('BAD_GATEWAY', {
            message: error.reason,
            data: {
                statusCode: 502,
                code: 'BAD_GATEWAY',
                message: error.reason,
                orpcCode: 'BAD_GATEWAY',
            },
        })
    }
    const unreachable = error as never
    throw new Error(String(unreachable))
}

function mapTrafficShadowFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error) =>
            error instanceof TrafficShadowRefused ||
            error instanceof TrafficShadowStorageFailed
                ? toOrpcError(error)
                : error
        )
    )
}

@Controller()
export class TrafficShadowController {
    @Implement(trafficShadowPolicyGetContract)
    getPolicy() {
        return procedure(trafficShadowPolicyGetContract)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const shadow = yield* TrafficShadowService
                return yield* mapTrafficShadowFailure(
                    shadow.getPolicy({
                        serviceId: input.params.serviceId,
                        environment: input.query.environment,
                        requesterId: callerId(context),
                        requesterPlatformRole: platformRoleOf(context),
                    })
                )
            })
    }

    @Implement(trafficShadowPolicyUpsertContract)
    upsertPolicy() {
        return procedure(trafficShadowPolicyUpsertContract)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const shadow = yield* TrafficShadowService
                return yield* mapTrafficShadowFailure(
                    shadow.upsertPolicy({
                        serviceId: input.params.serviceId,
                        environment: input.body.environment,
                        enabled: input.body.enabled,
                        candidate: input.body.candidate,
                        samplePercent: input.body.samplePercent,
                        headerMatches: input.body.headerMatches ?? null,
                        methods: input.body.methods ?? null,
                        pathPrefix: input.body.pathPrefix ?? null,
                        requesterId: callerId(context),
                        requesterPlatformRole: platformRoleOf(context),
                    })
                )
            })
    }

    @Implement(trafficShadowStateGetContract)
    getState() {
        return procedure(trafficShadowStateGetContract)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const shadow = yield* TrafficShadowService
                return yield* mapTrafficShadowFailure(
                    shadow.getState({
                        serviceId: input.params.serviceId,
                        environment: input.query.environment,
                        requesterId: callerId(context),
                        requesterPlatformRole: platformRoleOf(context),
                    })
                )
            })
    }

    @Implement(trafficShadowDescriptorContract)
    getDescriptor() {
        return procedure(trafficShadowDescriptorContract)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const shadow = yield* TrafficShadowService
                return yield* mapTrafficShadowFailure(
                    shadow.getDescriptor({
                        serviceId: input.params.serviceId,
                        environment: input.query.environment,
                        primaryServiceName: input.query.primaryServiceName,
                        requesterId: callerId(context),
                        requesterPlatformRole: platformRoleOf(context),
                    })
                )
            })
    }

    @Implement(trafficShadowObserveContract)
    observe() {
        return procedure(trafficShadowObserveContract)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const shadow = yield* TrafficShadowService
                return yield* mapTrafficShadowFailure(
                    shadow.recordObservation({
                        serviceId: input.params.serviceId,
                        environment: input.body.environment,
                        windowSeconds: input.body.windowSeconds,
                        requesterId: callerId(context),
                        requesterPlatformRole: platformRoleOf(context),
                    })
                )
            })
    }
}
