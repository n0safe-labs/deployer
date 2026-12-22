import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import {
    buildMembersContract,
    builderEnrollmentPreviewSchema,
} from '@deployer/fleet-contracts/modules/build-members/index'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Mesh } from '@/core/access/fleet.resources'

import {
    BUILDER_ENROLLMENT_DEPENDENCY,
    BUILDER_ENROLLMENT_MANUAL_PATH,
    BuilderCapabilityInvalid,
    BuilderEnrollmentIsolationViolation,
} from './build-members.errors'
import { assertBuilderEnrollmentIsolation } from './build-members.rules'

function refusal(
    error: unknown
): ORPCError<'BUILDER_ENROLLMENT_REFUSED', unknown> {
    const message =
        error instanceof Error && error.message.length > 0
            ? error.message
            : 'Builder enrollment preview was refused'
    const reason =
        error instanceof BuilderEnrollmentIsolationViolation ||
        error instanceof BuilderCapabilityInvalid
            ? error.reason
            : message
    const dependency =
        error instanceof BuilderEnrollmentIsolationViolation
            ? error.dependency
            : BUILDER_ENROLLMENT_DEPENDENCY
    const manualPath =
        error instanceof BuilderEnrollmentIsolationViolation
            ? error.manualPath
            : BUILDER_ENROLLMENT_MANUAL_PATH
    return new ORPCError('BUILDER_ENROLLMENT_REFUSED', {
        status: 403,
        message,
        data: {
            code: 'builder_enrollment_refused',
            message,
            reason,
            dependency,
            manualPath,
        },
    })
}

/**
 * Builder member enrollment preview (I07 F5): validates isolation rules and
 * states explicitly that no platform secret, Swarm grant, database URL, join
 * token or control credential is handed to a builder.
 */
@Controller()
export class BuildMembersController {
    @Implement(buildMembersContract.previewEnrollment)
    previewEnrollment() {
        return procedure(buildMembersContract.previewEnrollment)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const preview = yield* Effect.try({
                    try: () => {
                        const body = input.body
                        assertBuilderEnrollmentIsolation(body)
                        return builderEnrollmentPreviewSchema.parse({
                            nodeId: body.nodeId,
                            memberKind: body.memberKind,
                            capabilities: [...body.capabilities],
                            region: body.region ?? null,
                            labels: { ...(body.labels ?? {}) },
                            maxJobs: body.maxJobs ?? 1,
                            rootless: true,
                            egressAllowlistRequired: true,
                            platformSecretIncluded: false,
                            swarmGrantIncluded: false,
                            databaseUrlIncluded: false,
                            joinTokenIncluded: false,
                            controlCredentialsIncluded: false,
                            manualPath: BUILDER_ENROLLMENT_MANUAL_PATH,
                        })
                    },
                    catch: (error): unknown => refusal(error),
                })
                return preview
            })
    }
}
