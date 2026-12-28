import { Effect } from 'effect'

import { fleetInternalContract } from '@deployer/fleet-contracts'
import type {
    ProjectTransferDeploymentRule,
    ProjectTransferSchedule,
} from '@deployer/project-contracts/modules/project-transfer/index'
import { runtimeInternalContract } from '@deployer/runtime-contracts'
import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    ACTIVE_ORGANIZATION_HEADER,
    currentOrganizationId,
} from '@deployer/shared/core/modules/tenant/tenant-context'
import { ServiceClients } from '@deployer/shared/server'

import type { ContractRouterClient, RouterContract } from '@orpc/contract'
import type { EffectClient } from '@orpc/effect'

/** The audit source this service claims when it writes through a peer contract. */
const OWNED_WRITES_SOURCE = 'svc-project'

/**
 * Transfer schedules come from two shapes: the import document carries `kind`,
 * while the export snapshot carries `scheduleKind`. The contract always expects
 * `kind`.
 */
export type RuntimeScheduleImportSource =
    | ProjectTransferSchedule
    | (Omit<ProjectTransferSchedule, 'kind'> & {
          readonly scheduleKind: ProjectTransferSchedule['kind']
      })

export type RuntimeScheduleImportPayload = {
    serviceId: string
    schedules: Array<{
        name: string
        enabled: boolean
        kind: ProjectTransferSchedule['kind']
        expression: string
        timezone: string
        overlap: ProjectTransferSchedule['overlap']
        command: string | null
        steps: ProjectTransferSchedule['steps']
        retries: number
        timeoutSeconds: number
        ttlSeconds: number
    }>
}

export type FleetDeploymentRuleImportPayload = {
    projectId: string
    rules: Array<{
        name: string
        description: string | null
        priority: number
        isActive: boolean
        event: ProjectTransferDeploymentRule['event']
        branchPattern: string | null
        tagPattern: string | null
        pathConditions: ProjectTransferDeploymentRule['pathConditions']
        customCondition: string | null
        action: ProjectTransferDeploymentRule['action']
        deploymentStrategy: ProjectTransferDeploymentRule['deploymentStrategy']
        customStrategyScript: string | null
        bypassCache: boolean
    }>
}

export function runtimeScheduleImportPayload(
    serviceId: string,
    schedules: readonly RuntimeScheduleImportSource[]
): RuntimeScheduleImportPayload {
    return {
        serviceId,
        schedules: schedules.map((schedule) => ({
            name: schedule.name,
            enabled: schedule.enabled,
            kind:
                'kind' in schedule
                    ? schedule.kind
                    : schedule.scheduleKind,
            expression: schedule.expression,
            timezone: schedule.timezone,
            overlap: schedule.overlap,
            command: schedule.command,
            steps: schedule.steps,
            retries: schedule.retries,
            timeoutSeconds: schedule.timeoutSeconds,
            ttlSeconds: schedule.ttlSeconds,
        })),
    }
}

export function fleetDeploymentRuleImportPayload(
    projectId: string,
    rules: readonly ProjectTransferDeploymentRule[]
): FleetDeploymentRuleImportPayload {
    return {
        projectId,
        rules: rules.map((rule) => ({
            name: rule.name,
            description: rule.description,
            priority: rule.priority,
            isActive: rule.isActive,
            event: rule.event,
            branchPattern: rule.branchPattern,
            tagPattern: rule.tagPattern,
            pathConditions: rule.pathConditions,
            customCondition: rule.customCondition,
            action: rule.action,
            deploymentStrategy: rule.deploymentStrategy,
            customStrategyScript: rule.customStrategyScript,
            bypassCache: rule.bypassCache,
        })),
    }
}

function peerClient<C extends RouterContract>(
    service: 'runtime' | 'fleet',
    contract: C
): Effect.Effect<
    EffectClient<ContractRouterClient<C>>,
    unknown,
    PlatformSecret | ServiceClients
> {
    return Effect.gen(function* () {
        const secrets = yield* PlatformSecret
        const secret = yield* secrets.get()
        if (secret === null || secret === '') {
            return yield* Effect.fail(
                new Error(
                    'Cannot sign a system-actor claim: the platform secret is unavailable'
                )
            )
        }
        const token = signSystemActorClaim(
            { source: OWNED_WRITES_SOURCE, aud: service },
            secret
        )
        const clients = yield* ServiceClients
        return clients.bindEffectWithHeaders(service, contract, () => ({
            [SYSTEM_ACTOR_HEADER]: token,
            [ACTIVE_ORGANIZATION_HEADER]: currentOrganizationId(),
        }))
    })
}

export function importRuntimeSchedules(
    serviceId: string,
    schedules: readonly ProjectTransferSchedule[]
): Effect.Effect<{ imported: number }, unknown, PlatformSecret | ServiceClients> {
    return Effect.gen(function* () {
        const client = yield* peerClient('runtime', runtimeInternalContract)
        return yield* client.importSchedules(
            runtimeScheduleImportPayload(serviceId, schedules)
        )
    })
}

export function importFleetDeploymentRules(
    projectId: string,
    rules: readonly ProjectTransferDeploymentRule[]
): Effect.Effect<{ imported: number }, unknown, PlatformSecret | ServiceClients> {
    return Effect.gen(function* () {
        const client = yield* peerClient('fleet', fleetInternalContract)
        return yield* client.importDeploymentRules(
            fleetDeploymentRuleImportPayload(projectId, rules)
        )
    })
}
