/**
 * PROJ-030 — "Redeploy needed" for one service + environment.
 *
 * The saved config and the environment are resolved HERE, with the same two
 * functions the trigger uses (`resolveDeploymentRequest` and
 * `RuntimeConfigurationAccessorService.resolveForDeployment`), then hashed by
 * the ONE canonical function. The deployment in force is the latest successful
 * run for the SAME environment; its sealed manifest carries the effective
 * config and the env key hashes, so the comparison works for runs that predate
 * this endpoint and never reads a secret value.
 */
import { Context, Effect, Result } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import type { PlatformRole } from '@deployer/auth'
import type { RedeployStatus } from '@deployer/runtime-contracts/modules/deployment/redeploy'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'

import { RuntimeNotFound } from '../../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import {
    diffDeployableConfig,
    hashDeployableConfig,
    hashEnvironmentVariables,
    resolveDeploymentRequest,
} from '../deployment-request-resolution/deployment-request-resolution'
import { evaluateDeploymentTriggerPolicy } from '../deployment-trigger/deployment-trigger.policy'
import { DeploymentService, type DeploymentServiceShape } from '../deployment/deployment.service'
import { applySettingsToSavedService } from '../settings-to-service-config/settings-to-service-config'

export type DeploymentRedeployStatusInput = {
    serviceId: string
    /** Project environment id, slug or name — the same reference the trigger takes. */
    environment: string
    requesterId: string
    requesterPlatformRole: PlatformRole | null
}

type RequirementsOf<T> =
    T extends Effect.Effect<unknown, unknown, infer R> ? R : never

export type DeploymentRedeployStatusShape = {
    readonly redeployStatus: (
        input: DeploymentRedeployStatusInput
    ) => Effect.Effect<
        RedeployStatus,
        unknown,
        | DeploymentService
        | DeploymentRepositoryPort
        | RuntimeConfigurationAccessorService
        | RequirementsOf<
              ReturnType<DeploymentServiceShape['assertReadAccess']>
          >
    >
}

function failureMessage(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

/** The sealed snapshot a release manifest carries, or null when it cannot be compared. */
function sealedSnapshot(manifest: unknown): {
    effectiveConfig: Record<string, unknown>
    environmentVariables: Record<string, { hash: string }>
} | null {
    if (!isRecord(manifest)) return null
    const effectiveConfig = manifest.effectiveConfig
    const environmentVariables = manifest.environmentVariables
    if (!isRecord(effectiveConfig) || !isRecord(environmentVariables)) {
        return null
    }

    const hashed: Record<string, { hash: string }> = {}
    for (const [key, entry] of Object.entries(environmentVariables)) {
        const hash = isRecord(entry) ? entry.hash : undefined
        if (typeof hash !== 'string' || hash.length === 0) return null
        hashed[key] = { hash }
    }
    return { effectiveConfig, environmentVariables: hashed }
}

export class DeploymentRedeployStatusService extends Context.Service<
    DeploymentRedeployStatusService,
    DeploymentRedeployStatusShape
>()('runtime/DeploymentRedeployStatusService') {
    static readonly live = class DeploymentRedeployStatusServiceImpl implements DeploymentRedeployStatusShape {
        redeployStatus(
            input: DeploymentRedeployStatusInput
        ): ReturnType<DeploymentRedeployStatusShape['redeployStatus']> {
            return Effect.gen({ self: this }, function* () {
                const deployments = yield* DeploymentService
                yield* deployments.assertReadAccess(
                    { serviceId: input.serviceId },
                    input.requesterId,
                    input.requesterPlatformRole
                )

                const repository = yield* DeploymentRepositoryPort
                const seed = yield* repository.getRuntimeConfigurationSeed(
                    input.serviceId
                )
                if (!seed) {
                    return yield* new RuntimeNotFound({
                        reason: `Service '${input.serviceId}' not found`,
                    })
                }

                const environment = yield* repository.resolveEnvironment(
                    input.serviceId,
                    input.environment
                )
                if (!environment) {
                    return yield* new RuntimeNotFound({
                        reason: `Environment '${input.environment}' not found in this service's project`,
                    })
                }

                const latest = yield* repository.findLatestSuccessfulDeployment(
                    input.serviceId,
                    {
                        id: environment.id,
                        name: environment.name,
                    }
                )
                const base = {
                    serviceId: input.serviceId,
                    environment: environment.name,
                    environmentId: environment.id,
                    deployedDeploymentId: latest?.id ?? null,
                    deployedAt: latest?.createdAt ?? null,
                }

                // A preview is resolved per run (branch, PR, link values), so there is
                // one config to compare against: saying "needed" would be a guess.
                if (environment.kind === 'preview') {
                    return {
                        ...base,
                        needed: null,
                        currentHash: null,
                        deployedHash: null,
                        changes: [],
                        truncated: false,
                        reason: 'Previews are resolved per run and have no single in-force config',
                    }
                }

                const settingsResolution = yield* Effect.result(
                    Effect.try({
                        try: () =>
                            resolveDeploymentRequest({
                                service:
                                    Object.keys(seed.settings ?? {}).length ===
                                    0
                                        ? seed.service
                                        : applySettingsToSavedService(
                                              seed.service,
                                              {
                                                  set: seed.settings ?? {},
                                                  unset: [],
                                              }
                                          ),
                            }),
                        catch: (cause) => cause,
                    })
                )
                if (Result.isFailure(settingsResolution)) {
                    return {
                        ...base,
                        needed: null,
                        currentHash: null,
                        deployedHash: null,
                        changes: [],
                        truncated: false,
                        reason: `The saved configuration cannot be resolved: ${failureMessage(settingsResolution.failure)}`,
                    }
                }
                const settings = settingsResolution.success

                // The trigger merges the environment link's overrides into the plan it
                // seals; resolve them the same way or a link change would never settle.
                const enforcement = yield* repository.getDeploymentEnforcementSeed(
                    input.serviceId,
                    environment.id
                )
                const decision = evaluateDeploymentTriggerPolicy({
                    origin: 'manual',
                    environmentName: environment.name,
                    environment: enforcement.environment,
                    link: enforcement.link,
                    providerConfig: seed.service.providerConfig,
                    branch: null,
                })
                const effectiveConfig: Record<string, unknown> = {
                    ...settings.effectiveConfig,
                    ...(decision.allowed ? decision.overrides : {}),
                }

                const configurationResolution = yield* Effect.result(
                    (yield* RuntimeConfigurationAccessorService).resolveForDeployment(
                        {
                            serviceId: input.serviceId,
                            projectId: seed.projectId,
                            environment: environment.type,
                            sourceType: settings.source.sourceType,
                            projectSettings: seed.projectSettings,
                            serviceRecord: seed.service,
                        }
                    )
                )
                if (Result.isFailure(configurationResolution)) {
                    return {
                        ...base,
                        needed: null,
                        currentHash: null,
                        deployedHash: null,
                        changes: [],
                        truncated: false,
                        reason: `The environment cannot be resolved: ${failureMessage(configurationResolution.failure)}`,
                    }
                }
                const configuration = configurationResolution.success
                const current = {
                    effectiveConfig,
                    environmentVariables: hashEnvironmentVariables(
                        configuration.effective.environment
                    ),
                }
                const currentHash = hashDeployableConfig(current)

                if (!latest) {
                    return {
                        ...base,
                        needed: false,
                        currentHash,
                        deployedHash: null,
                        changes: [],
                        truncated: false,
                        reason: `No successful deployment in '${environment.name}' yet`,
                    }
                }

                const deployed = sealedSnapshot(latest.releaseManifest)
                if (!deployed) {
                    return {
                        ...base,
                        needed: null,
                        currentHash,
                        deployedHash: null,
                        changes: [],
                        truncated: false,
                        reason: 'The deployment in force has no sealed config to compare',
                    }
                }

                const deployedHash = hashDeployableConfig(deployed)
                if (deployedHash === currentHash) {
                    return {
                        ...base,
                        needed: false,
                        currentHash,
                        deployedHash,
                        changes: [],
                        truncated: false,
                        reason: 'The saved configuration matches the deployment in force',
                    }
                }

                const diff = diffDeployableConfig({
                    deployed,
                    current,
                })
                return {
                    ...base,
                    needed: true,
                    currentHash,
                    deployedHash,
                    changes: diff.changes,
                    truncated: diff.truncated,
                    reason:
                        diff.changes.length > 0
                            ? `Saved configuration differs from the deployment in force (${String(diff.changes.length)}${diff.truncated ? '+' : ''} change${diff.changes.length === 1 && !diff.truncated ? '' : 's'})`
                            : 'Saved configuration differs from the deployment in force',
                }
            })
        }
    }
}
