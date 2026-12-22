import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    SLO_ROLLBACK_REFUSED_CODE,
    sloRollbackEvaluateContract,
    sloRollbackPolicyCreateContract,
    sloRollbackPolicyDeleteContract,
    sloRollbackPolicyGetContract,
    sloRollbackPolicyListContract,
    sloRollbackPolicyUpdateContract,
    sloRollbackStatusContract,
} from '@deployer/runtime-contracts/modules/observability/slo-rollback'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    SLO_ROLLBACK_READ_ROLES,
    SLO_ROLLBACK_WRITE_ROLES,
    authorizeSloRollbackRequest,
    assertSloRollbackTenant,
} from './slo-rollback.authz'
import { SloRollbackRefused } from './slo-rollback.errors'
import { SloRollbackService } from './slo-rollback.service'

const SCOPE_REASON =
    'the SLO rollback handler checks the request organization against the tenant, resolves the policy service project and asserts the caller project role before reading or mutating policies or triggering a rollback'

function callerId(context: {
    readonly auth: { readonly user: { readonly id: string } | null }
}): string {
    if (context.auth.user === null) {
        throw new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
    }
    return context.auth.user.id
}

function mapFailures<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error) =>
            error instanceof SloRollbackRefused
                ? new ORPCError(SLO_ROLLBACK_REFUSED_CODE, {
                      message: error.reason,
                      data: {
                          code: error.code,
                          message: error.reason,
                          reason: error.reason,
                          dependency: error.dependency,
                          manualPath: error.manualPath,
                      },
                  })
                : error
        )
    )
}

@Controller()
export class SloRollbackController {
    @Implement(sloRollbackPolicyListContract)
    policyList() {
        return procedure(sloRollbackPolicyListContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const organizationId = input.query.organizationId
                yield* assertSloRollbackTenant(organizationId)
                yield* authorizeSloRollbackRequest({
                    requesterId: callerId(context),
                    organizationId,
                    serviceId: input.query.serviceId,
                    roles: SLO_ROLLBACK_READ_ROLES,
                })
                const service = yield* SloRollbackService
                const policies = yield* mapFailures(
                    service.listPolicies({
                        organizationId,
                        serviceId: input.query.serviceId,
                        environment: input.query.environment,
                    })
                )
                return { policies: [...policies] }
            })
    }

    @Implement(sloRollbackPolicyGetContract)
    policyGet() {
        return procedure(sloRollbackPolicyGetContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const organizationId = input.query.organizationId
                yield* assertSloRollbackTenant(organizationId)
                const service = yield* SloRollbackService
                const policy = yield* mapFailures(
                    service.getPolicy({
                        organizationId,
                        policyId: input.params.id,
                    })
                )
                yield* authorizeSloRollbackRequest({
                    requesterId: callerId(context),
                    organizationId,
                    serviceId: policy.serviceId,
                    roles: SLO_ROLLBACK_READ_ROLES,
                })
                return policy
            })
    }

    @Implement(sloRollbackPolicyCreateContract)
    policyCreate() {
        return procedure(sloRollbackPolicyCreateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const organizationId = input.organizationId
                yield* assertSloRollbackTenant(organizationId)
                yield* authorizeSloRollbackRequest({
                    requesterId: callerId(context),
                    organizationId,
                    serviceId: input.serviceId,
                    roles: SLO_ROLLBACK_WRITE_ROLES,
                })
                const service = yield* SloRollbackService
                return yield* mapFailures(
                    service.createPolicy({
                        ...input,
                        actorId: callerId(context),
                    })
                )
            })
    }

    @Implement(sloRollbackPolicyUpdateContract)
    policyUpdate() {
        return procedure(sloRollbackPolicyUpdateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const organizationId = input.body.organizationId
                yield* assertSloRollbackTenant(organizationId)
                const service = yield* SloRollbackService
                const existing = yield* mapFailures(
                    service.getPolicy({
                        organizationId,
                        policyId: input.params.id,
                    })
                )
                yield* authorizeSloRollbackRequest({
                    requesterId: callerId(context),
                    organizationId,
                    serviceId: existing.serviceId,
                    roles: SLO_ROLLBACK_WRITE_ROLES,
                })
                return yield* mapFailures(
                    service.updatePolicy({
                        ...input.body,
                        policyId: existing.id,
                        actorId: callerId(context),
                    })
                )
            })
    }

    @Implement(sloRollbackPolicyDeleteContract)
    policyDelete() {
        return procedure(sloRollbackPolicyDeleteContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const organizationId = input.query.organizationId
                yield* assertSloRollbackTenant(organizationId)
                const service = yield* SloRollbackService
                const existing = yield* mapFailures(
                    service.getPolicy({
                        organizationId,
                        policyId: input.params.id,
                    })
                )
                yield* authorizeSloRollbackRequest({
                    requesterId: callerId(context),
                    organizationId,
                    serviceId: existing.serviceId,
                    roles: SLO_ROLLBACK_WRITE_ROLES,
                })
                return yield* mapFailures(
                    service.deletePolicy({
                        organizationId,
                        policyId: existing.id,
                    })
                )
            })
    }

    @Implement(sloRollbackEvaluateContract)
    evaluate() {
        return procedure(sloRollbackEvaluateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const organizationId = input.body.organizationId
                yield* assertSloRollbackTenant(organizationId)
                const service = yield* SloRollbackService
                const existing = yield* mapFailures(
                    service.getPolicy({
                        organizationId,
                        policyId: input.params.id,
                    })
                )
                yield* authorizeSloRollbackRequest({
                    requesterId: callerId(context),
                    organizationId,
                    serviceId: existing.serviceId,
                    roles: SLO_ROLLBACK_WRITE_ROLES,
                })
                return yield* mapFailures(
                    service.evaluate({
                        organizationId,
                        policyId: existing.id,
                        actorId: callerId(context),
                        trigger: 'manual',
                    })
                )
            })
    }

    @Implement(sloRollbackStatusContract)
    status() {
        return procedure(sloRollbackStatusContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const organizationId = input.query.organizationId
                yield* assertSloRollbackTenant(organizationId)
                const service = yield* SloRollbackService
                const existing = yield* mapFailures(
                    service.getPolicy({
                        organizationId,
                        policyId: input.params.id,
                    })
                )
                yield* authorizeSloRollbackRequest({
                    requesterId: callerId(context),
                    organizationId,
                    serviceId: existing.serviceId,
                    roles: SLO_ROLLBACK_READ_ROLES,
                })
                return yield* mapFailures(
                    service.status({
                        organizationId,
                        policyId: existing.id,
                    })
                )
            })
    }
}
