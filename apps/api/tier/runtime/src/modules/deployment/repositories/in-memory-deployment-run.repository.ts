import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import type {
    DeploymentRun,
    DeploymentRunRepositoryShape,
    DeploymentRunResource,
} from './deployment-run.repository'

/**
 * The run ledger in memory, for specs and for a deployment service driven without a database.
 *
 * It reproduces the ONE rule the database enforces and the code depends on: two live runs may not own
 * the same `resourceId`. That is why the in-memory fake is enough to write the preview race test —
 * the fake is not the point, the rule is.
 */
export class InMemoryDeploymentRunRepository implements DeploymentRunRepositoryShape {
    private readonly runs = new Map<string, DeploymentRun>()
    private readonly resources: DeploymentRunResource[] = []

    readonly createRun: DeploymentRunRepositoryShape['createRun'] = (input) =>
        Effect.sync(() => {
            const now = new Date().toISOString()
            const run: DeploymentRun = {
                id: input.id ?? randomUUID(),
                kind: input.kind,
                rootServiceId: input.rootServiceId,
                environment: input.environment,
                status: 'running',
                plan: input.plan,
                actor: input.actor,
                error: null,
                createdAt: now,
                updatedAt: now,
            }
            this.runs.set(run.id, run)
            return run
        })

    readonly claimResource: DeploymentRunRepositoryShape['claimResource'] = (
        input
    ) =>
        Effect.sync(() => {
            if (
                input.owned &&
                input.resourceId !== null &&
                this.resources.some(
                    (resource) =>
                        resource.owned &&
                        resource.releasedAt === null &&
                        resource.resourceId === input.resourceId
                )
            ) {
                return null
            }
            if (
                this.resources.some(
                    (resource) =>
                        resource.runId === input.runId &&
                        resource.dependencyKey === input.dependencyKey
                )
            ) {
                return null
            }
            const resource: DeploymentRunResource = {
                id: randomUUID(),
                runId: input.runId,
                dependencyKey: input.dependencyKey,
                mode: input.mode,
                owned: input.owned,
                resourceId: input.resourceId,
                deploymentId: input.deploymentId,
                releasedAt: null,
                createdAt: new Date().toISOString(),
            }
            this.resources.push(resource)
            return resource
        })

    readonly listResources: DeploymentRunRepositoryShape['listResources'] = (
        runId
    ) => Effect.sync(() => this.resources.filter((r) => r.runId === runId))

    readonly releaseOwnedResources: DeploymentRunRepositoryShape['releaseOwnedResources'] =
        (runId) =>
            Effect.sync(() => {
                const now = new Date().toISOString()
                const released: DeploymentRunResource[] = []
                for (const [index, resource] of this.resources.entries()) {
                    if (
                        resource.runId !== runId ||
                        !resource.owned ||
                        resource.releasedAt !== null
                    ) {
                        continue
                    }
                    const updated: DeploymentRunResource = {
                        ...resource,
                        releasedAt: now,
                    }
                    this.resources[index] = updated
                    released.push(updated)
                }
                return released
            })

    readonly findRun: DeploymentRunRepositoryShape['findRun'] = (runId) =>
        Effect.sync(() => this.runs.get(runId) ?? null)

    readonly updateRun: DeploymentRunRepositoryShape['updateRun'] = (
        runId,
        patch
    ) =>
        Effect.sync(() => {
            const run = this.runs.get(runId)
            if (run === undefined) return null
            const updated: DeploymentRun = {
                ...run,
                ...(patch.status === undefined ? {} : { status: patch.status }),
                ...(patch.error === undefined ? {} : { error: patch.error }),
                ...(patch.plan === undefined ? {} : { plan: patch.plan }),
                updatedAt: new Date().toISOString(),
            }
            this.runs.set(runId, updated)
            return updated
        })

    readonly listReleaseSetRuns: DeploymentRunRepositoryShape['listReleaseSetRuns'] =
        (input) =>
            Effect.sync(() =>
                [...this.runs.values()]
                    .filter(
                        (run) =>
                            run.kind === 'cascade' &&
                            run.plan.releaseSet === true &&
                            (input.environment === undefined ||
                                run.environment === input.environment)
                    )
                    .sort((left, right) =>
                        left.createdAt < right.createdAt
                            ? 1
                            : left.createdAt > right.createdAt
                              ? -1
                              : 0
                    )
                    .slice(input.offset, input.offset + input.limit)
            )
}
