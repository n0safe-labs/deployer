/**
 * D01 Feature 2 — replica scale preview.
 *
 * Given a service and a target replica count, answer what the real scale
 * path WOULD do, without writing anything: no docker scale call, no
 * metadata write. It gathers facts through the same
 * `gatherScaleGuardrailFacts` and judges them with the same
 * `evaluateScaleGuardrails` as `DeploymentScaleService.scale`, so preview
 * and apply cannot disagree about a guardrail.
 *
 * Preview is a read, so it proves read access (`assertReadAccess` on the
 * service) where apply proves write access.
 *
 * This service is deliberately framework-free from the oRPC contract: its
 * result type is the local `DeploymentScalePreviewResult` from the
 * guardrails module, which the contract schema in
 * `packages/contracts/runtime/modules/deployment/scale.ts` mirrors field
 * for field. The service therefore stays testable before the contract file
 * is wired into the deployment router.
 */
import { Context, Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import { DockerEngine } from '@deployer/docker'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'

import { DeploymentRepositoryPort } from '../../ports/deployment.ports'
import { DeploymentService } from '../deployment/deployment.service'

import {
    evaluateScaleGuardrails,
    type DeploymentScalePreviewResult,
} from './deployment-scale.guardrails'
import { gatherScaleGuardrailFacts } from './deployment-scale.service'


export type DeploymentScalePreviewInput = {
    serviceId: string
    /** The replica count the operator is considering; judged exactly as `scale` would judge it. */
    replicas: number
    requesterId: string
    requesterPlatformRole: PlatformRole | null
}

export type DeploymentScalePreviewShape = {
    readonly preview: (
        input: DeploymentScalePreviewInput
    ) => Effect.Effect<
        DeploymentScalePreviewResult,
        unknown,
        | DeploymentService
        | DeploymentRepositoryPort
        | DockerEngine
        | RuntimeConfigurationAccessorService
    >
}

export class DeploymentScalePreviewService extends Context.Service<
    DeploymentScalePreviewService,
    DeploymentScalePreviewShape
>()('runtime/DeploymentScalePreviewService') {
    static readonly live = class DeploymentScalePreviewServiceImpl implements DeploymentScalePreviewShape {
        preview(
            input: DeploymentScalePreviewInput
        ): ReturnType<DeploymentScalePreviewShape['preview']> {
            return Effect.gen(function* () {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { serviceId: input.serviceId },
                    input.requesterId,
                    input.requesterPlatformRole
                )

                const facts = yield* gatherScaleGuardrailFacts({
                    serviceId: input.serviceId,
                    replicas: input.replicas,
                })
                return evaluateScaleGuardrails(facts)
            })
        }
    }
}
