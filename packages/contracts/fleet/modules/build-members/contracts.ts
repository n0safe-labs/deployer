import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    builderEnrollmentPreviewInputSchema,
    builderEnrollmentPreviewSchema,
    builderEnrollmentRefusalSchema,
} from './schemas'

export const BUILDER_ENROLLMENT_REFUSED_CODE = 'BUILDER_ENROLLMENT_REFUSED'

export function builderEnrollmentRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(BUILDER_ENROLLMENT_REFUSED_CODE)
        .message('Builder enrollment preview was refused')
        .status(403)
        .data(builderEnrollmentRefusalSchema)
}

const builderErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    builderEnrollmentRefusedError(e),
]

const previewOps = standard.zod(
    builderEnrollmentPreviewSchema,
    'previewBuilderEnrollment'
)

/**
 * Builder member kind enrollment preview.
 *
 * A builder is admitted as a worker member kind only: unlike a node enrollment
 * it receives no platform secret ring, no Swarm join grant, no database URL and
 * no control-plane token or socket. The preview states those handoffs as
 * explicit `false` literals so a client cannot mistake a builder for a node.
 */
export const previewBuilderEnrollmentContract = previewOps
    .create()
    .path('/enrollment/preview')
    .summary('Preview a builder-only member enrollment without control secrets')
    .input((b) => b.body(builderEnrollmentPreviewInputSchema))
    .output(builderEnrollmentPreviewSchema)
    .tags('Build members')
    .errors(builderErrors)
    .build()

export const buildMembersContract = oc
    .meta(openapi({ tags: ['Build members'], prefix: '/build-members' }))
    .router({
        previewEnrollment: previewBuilderEnrollmentContract,
    })

export type BuildMembersContract = typeof buildMembersContract
