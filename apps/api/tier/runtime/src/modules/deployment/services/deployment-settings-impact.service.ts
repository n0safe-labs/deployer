import { Context, Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import type { ImpactItem } from '@deployer/capabilities'

import { attempt } from '@deployer/shared/core/utils/effects'
import { RuntimeNotFound } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../ports/deployment.ports'

import { DeploymentService } from './deployment/deployment.service'
import { planSettingsImpact } from './settings-impact/settings-impact'

export type DeploymentSettingsImpactShape = {
    readonly plan: (input: {
        readonly serviceId: string
        readonly set: Readonly<Record<string, unknown>>
        readonly unset: readonly string[]
        readonly requesterId: string
        readonly requesterPlatformRole: PlatformRole | null
    }) => Effect.Effect<
        { readonly items: ImpactItem[] },
        unknown,
        DeploymentService | DeploymentRepositoryPort
    >
}

/** Predict a settings change from the spec the deployment would run (`24` §24.8.4). */
export class DeploymentSettingsImpact extends Context.Service<
    DeploymentSettingsImpact,
    DeploymentSettingsImpactShape
>()('runtime/DeploymentSettingsImpact') {
    static readonly live = class DeploymentSettingsImpactImpl implements DeploymentSettingsImpactShape {
        plan(
            input: Parameters<DeploymentSettingsImpactShape['plan']>[0]
        ): ReturnType<DeploymentSettingsImpactShape['plan']> {
            return Effect.gen(function* () {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { serviceId: input.serviceId },
                    input.requesterId,
                    input.requesterPlatformRole
                )

                const repository = yield* DeploymentRepositoryPort
                const seed = yield* attempt(() =>
                    repository.getRuntimeConfigurationSeed(input.serviceId)
                )
                if (seed === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Service '${input.serviceId}' not found`,
                    })
                }

                const impact = planSettingsImpact({
                    service: seed.service,
                    // Stored values first: the preview compares the real current workload with
                    // the proposed one, not the legacy columns with the proposed one.
                    set: { ...(seed.settings ?? {}), ...input.set },
                    unset: input.unset,
                })
                return { items: impact.items }
            })
        }
    }
}
