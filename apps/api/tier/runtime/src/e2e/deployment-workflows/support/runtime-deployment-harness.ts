import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'
import { DockerEngine } from '@deployer/docker'
import { EffectRuntime } from '@deployer/nest-effect'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import type { SharedApiRuntimeContext } from '@/e2e/runtime'
import {
    DeploymentArtifactBuilder,
    type DeploymentArtifactBuilderShape,
} from '@/modules/deployment/builders/deployment-artifact-builder/deployment-artifact-builder.service'
import {
    DeploymentQueueLifecycle,
    type DeploymentQueueLifecycleShape,
} from '@/modules/deployment/queue/deployment-queue-lifecycle/deployment-queue-lifecycle.service'
import {
    DeploymentQueueReconciliation,
    type DeploymentQueueReconciliationShape,
} from '@/modules/deployment/queue/deployment-queue-reconciliation/deployment-queue-reconciliation.service'
import { DeploymentRepository } from '@/modules/deployment/repositories/deployment.repository'
import {
    DeploymentService,
    type DeploymentServiceShape,
} from '@/modules/deployment/services/deployment/deployment.service'
import {
    DeploymentExecutionWorkflow,
    type DeploymentExecutionWorkflowShape,
} from '@/modules/deployment/services/deployment-execution-workflow/deployment-execution-workflow.service'
import {
    buildReleaseManifest,
    type ResolvedDeploymentSettings,
} from '@/modules/deployment/services/deployment-request-resolution/deployment-request-resolution'
import { DEFAULT_SECURITY_SCAN_POLICY } from '@/modules/deployment/services/deployment-security-scan/deployment-security-scan.policy'

import { createDeploymentCompleteStrategyContext } from './deployment-complete-strategy-context'

import type { DeploymentFixtures } from './deployment-complete-strategy-context'

/** Turns the lifted (Effect-returning) service methods into Promises the spec reads better with. */
type Awaitable<T> = {
    [K in keyof T]: T[K] extends (
        ...args: infer A
    ) => Effect.Effect<infer R, unknown>
        ? (...args: A) => Promise<R>
        : T[K]
}

export function awaitable<T extends object>(shape: T): Awaitable<T> {
    return Object.fromEntries(
        Object.entries(shape).map(([name, member]) => [
            name,
            typeof member === 'function'
                ? (...args: unknown[]) => {
                      const result = (member as (...a: unknown[]) => unknown)(
                          ...args
                      )
                      return Effect.isEffect(result)
                          ? Effect.runPromise(result as Effect.Effect<unknown>)
                          : result
                  }
                : member,
        ])
    ) as Awaitable<T>
}

export type RuntimeDeploymentHarness = {
    readonly context: SharedApiRuntimeContext
    readonly database: GlobalDatabaseServiceShape
    readonly fixtures: DeploymentFixtures
    readonly ownerId: string
    readonly repository: InstanceType<typeof DeploymentRepository>
    readonly deployment: Awaitable<DeploymentServiceShape>
    readonly workflow: Awaitable<DeploymentExecutionWorkflowShape>
    readonly builder: DeploymentArtifactBuilderShape
    readonly lifecycle: DeploymentQueueLifecycleShape
    readonly reconciliation: DeploymentQueueReconciliationShape
    readonly docker: DockerEngineShape
    readonly effectRuntime: EffectRuntime
}

export async function runtimeDeploymentHarness(
    context: SharedApiRuntimeContext
): Promise<RuntimeDeploymentHarness> {
    const seeded = await createDeploymentCompleteStrategyContext(context)
    return {
        context,
        database: context.serviceMapper.get(
            GlobalDatabaseService
        ) as unknown as GlobalDatabaseServiceShape,
        fixtures: seeded.fixtures,
        ownerId: seeded.ownerId,
        repository: context.serviceMapper.get(DeploymentRepository),
        deployment: awaitable(
            context.serviceMapper.get(
                DeploymentService
            ) as unknown as DeploymentServiceShape
        ),
        workflow: awaitable(
            context.serviceMapper.get(
                DeploymentExecutionWorkflow
            ) as unknown as DeploymentExecutionWorkflowShape
        ),
        builder: context.serviceMapper.get(
            DeploymentArtifactBuilder
        ) as unknown as DeploymentArtifactBuilderShape,
        lifecycle: context.serviceMapper.get(
            DeploymentQueueLifecycle
        ) as unknown as DeploymentQueueLifecycleShape,
        reconciliation: context.serviceMapper.get(
            DeploymentQueueReconciliation
        ) as unknown as DeploymentQueueReconciliationShape,
        docker: context.serviceMapper.get(
            DockerEngine
        ) as unknown as DockerEngineShape,
        effectRuntime: context.serviceMapper.get(EffectRuntime),
    }
}

/** A sealed manifest a rollback can replay, with the plan that produced `image`. */
export function sealedManifest(input: {
    deploymentId: string
    serviceId: string
    image: string
    actorUserId: string
}): Record<string, unknown> {
    const settings: ResolvedDeploymentSettings = {
        source: {
            sourceType: 'custom',
            customData: { containerImage: input.image },
        },
        builder: 'external',
        runner: 'docker',
        runtimeRunnerOptions: { runner: 'docker' },
        // DEPLOY-054: this fixture seals a replayable manifest for a rollback, which never runs a
        // release phase — the harness stays generic by declaring the absent form.
        lifecycleCommands: null,
        buildResources: null,
        securityScan: DEFAULT_SECURITY_SCAN_POLICY,
        patches: [],
        effectiveConfig: {},
    }
    return buildReleaseManifest({
        deploymentId: input.deploymentId,
        serviceId: input.serviceId,
        environment: 'production',
        environmentId: null,
        actorUserId: input.actorUserId,
        settings,
        environmentVariables: {},
    })
}

/** A deployment row that starts `queued`, for the workflow to drive. */
export async function seedDeployment(
    harness: RuntimeDeploymentHarness,
    input: { serviceId: string; releaseManifest?: Record<string, unknown> }
): Promise<{ id: string }> {
    return harness.repository.create({
        id: randomUUID(),
        serviceId: input.serviceId,
        triggeredBy: harness.ownerId,
        environment: 'production',
        sourceType: 'custom',
        sourceConfig: {
            sourceType: 'custom',
            customData: { containerImage: 'traefik:v3.6' },
        },
        ...(input.releaseManifest
            ? { releaseManifest: input.releaseManifest }
            : {}),
    })
}

/** Removes every container this spec left behind, so a failure does not leak running processes. */
export async function removeServiceContainers(
    docker: DockerEngineShape,
    serviceId: string
): Promise<void> {
    const containers = await Effect.runPromise(
        docker.containers.list({ all: true })
    ).catch(() => [])
    for (const container of containers) {
        if (container.Labels['deployer.service_id'] !== serviceId) continue
        await Effect.runPromise(
            docker.containers.remove(container.Id).pipe(Effect.ignore)
        )
    }
}
