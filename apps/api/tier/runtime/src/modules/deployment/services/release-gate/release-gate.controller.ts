import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import {
    RELEASE_GATE_REFUSED_CODE,
    SMOKE_GATE_FAILED_CODE,
    SMOKE_GATE_NOT_RUN_CODE,
    releaseGateLatestContract,
    releaseGateListContract,
    releaseGatePreviewContract,
    releaseGateRunContract,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'
import { accessDeferred, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { callerId, platformRoleOf } from '../../controllers/requester'

import {
    ReleaseGateRefused,
    ReleaseGateStorageFailed,
    SmokeGateFailed,
    SmokeGateNotRun,
    type ReleaseGateDomainError,
} from './release-gate.errors'
import { ReleaseGateService } from './release-gate.service'

const READ_SCOPE_REASON =
    'the release gate service resolves the stored deployment project and verifies the caller membership before reading gate results'

const WRITE_SCOPE_REASON =
    'the release gate service resolves the stored deployment project and verifies owner/maintainer/deployer access before running or previewing the gate'

function toOrpcError(
    error: ReleaseGateDomainError
): ORPCError<string, unknown> {
    if (error instanceof ReleaseGateRefused) {
        return new ORPCError(RELEASE_GATE_REFUSED_CODE, {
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
    if (error instanceof SmokeGateFailed) {
        return new ORPCError(SMOKE_GATE_FAILED_CODE, {
            message: error.reason,
            data: {
                code: error.code,
                message: error.reason,
                reason: error.reason,
                deploymentId: error.deploymentId,
                runId: error.runId,
                failedChecks: [...error.failedChecks],
            },
        })
    }
    if (error instanceof SmokeGateNotRun) {
        return new ORPCError(SMOKE_GATE_NOT_RUN_CODE, {
            message: error.reason,
            data: {
                code: error.code,
                message: error.reason,
                reason: error.reason,
                deploymentId: error.deploymentId,
                runId: error.runId,
                status: error.status,
                refusalCode: error.refusalCode,
            },
        })
    }
    if (error instanceof ReleaseGateStorageFailed) {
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

function mapReleaseGateFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error) =>
            error instanceof ReleaseGateRefused ||
            error instanceof SmokeGateFailed ||
            error instanceof SmokeGateNotRun ||
            error instanceof ReleaseGateStorageFailed
                ? toOrpcError(error)
                : error
        )
    )
}

@Controller()
export class ReleaseGateController {
    @Implement(releaseGateRunContract)
    runGate() {
        return procedure(releaseGateRunContract)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const gate = yield* ReleaseGateService
                return yield* mapReleaseGateFailure(
                    gate.run({
                        deploymentId: input.params.deploymentId,
                        serviceId: input.body.serviceId,
                        environment: input.body.environment,
                        candidate: input.body.candidate,
                        checks: input.body.checks,
                        requesterId: callerId(context),
                        requesterPlatformRole: platformRoleOf(context),
                    })
                )
            })
    }

    @Implement(releaseGatePreviewContract)
    previewGate() {
        return procedure(releaseGatePreviewContract)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const gate = yield* ReleaseGateService
                return yield* mapReleaseGateFailure(
                    gate.preview({
                        deploymentId: input.params.deploymentId,
                        serviceId: input.body.serviceId,
                        environment: input.body.environment,
                        candidate: input.body.candidate,
                        checks: input.body.checks,
                        requesterId: callerId(context),
                        requesterPlatformRole: platformRoleOf(context),
                    })
                )
            })
    }

    @Implement(releaseGateLatestContract)
    getLatest() {
        return procedure(releaseGateLatestContract)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const gate = yield* ReleaseGateService
                return yield* mapReleaseGateFailure(
                    gate.getLatest({
                        deploymentId: input.params.deploymentId,
                        requesterId: callerId(context),
                        requesterPlatformRole: platformRoleOf(context),
                    })
                )
            })
    }

    @Implement(releaseGateListContract)
    listRuns() {
        return procedure(releaseGateListContract)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const gate = yield* ReleaseGateService
                const items = yield* mapReleaseGateFailure(
                    gate.list({
                        deploymentId: input.params.deploymentId,
                        limit: input.query.limit,
                        requesterId: callerId(context),
                        requesterPlatformRole: platformRoleOf(context),
                    })
                )
                return { items: [...items] }
            })
    }
}
