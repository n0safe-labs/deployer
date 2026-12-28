import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import { user } from '@deployer/schema/global/identity/auth'
import { DEFAULT_ORGANIZATION_ID } from '@deployer/schema/global/identity/index'
import { services } from '@deployer/schema/global/project/deployment'
import { projects } from '@deployer/schema/global/project/deployment'
import { environments } from '@deployer/schema/global/project/environment'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { type SharedApiRuntimeContext } from '@/e2e/runtime'

/** The four environments every project starts with (PROJ-060), as names. */
const DEFAULT_ENVIRONMENT_NAMES = [
    'production',
    'staging',
    'preview',
    'development',
] as const

/**
 * Fixtures for the deployment workflow suite.
 *
 * ── WHY THIS SEEDS ROWS INSTEAD OF CALLING THE OTHER SERVICES ───────────────
 * A deployment run needs a project and a service to exist, and those rows are owned by the
 * PROJECT service — a different process. The earlier version called
 * `ProjectService.createProject()` in-process, which only worked while the monolith held
 * every domain; it is exactly the reach-across-a-boundary coupling the split removes.
 *
 * So the fixtures INSERT the rows directly. That is correct test setup, not a shortcut: a
 * suite that must bring up two more services to obtain a fixture would be testing THEIR
 * availability. What this suite exercises is deployment behaviour GIVEN a project and a
 * service, and a direct insert states that premise precisely.
 */
export class DeploymentFixtures {
    constructor(private readonly database: GlobalDatabaseServiceShape) {}

    /** An owner to hang fixtures off. */
    async owner(): Promise<string> {
        const ownerId = `e2e-owner-${randomUUID()}`
        const now = new Date()
        await Effect.runPromise(
            this.database.db.insert(user).values({
                id: ownerId,
                name: 'E2E Owner',
                email: `${ownerId}@example.test`,
                emailVerified: true,
                createdAt: now,
                updatedAt: now,
                role: 'admin',
            })
        )
        return ownerId
    }

    /** A project owned by `ownerId`. */
    async project(
        ownerId: string,
        overrides: { name?: string; baseDomain?: string } = {}
    ) {
        const [created] = await Effect.runPromise(
            this.database.db
                .insert(projects)
                .values({
                    organizationId: DEFAULT_ORGANIZATION_ID,
                    name: overrides.name ?? `e2e-project-${randomUUID()}`,
                    description: 'E2E deployment fixture',
                    baseDomain: overrides.baseDomain ?? 'e2e.example.test',
                    ownerId,
                })
                .returning()
        )
        if (created === undefined) throw new Error('failed to seed a project')

        // DEPLOY-007: a trigger resolves its environment against the project, so the
        // fixture seeds the same four environments a real project starts with. Without
        // them `deployment.triggerDeployment` refuses the request as an unknown env.
        await Effect.runPromise(
            this.database.db.insert(environments).values(
                DEFAULT_ENVIRONMENT_NAMES.map((name) => ({
                    organizationId: DEFAULT_ORGANIZATION_ID,
                    projectId: created.id,
                    name,
                    slug: name,
                    type: name,
                    kind:
                        name === 'preview'
                            ? ('preview' as const)
                            : ('stable' as const),
                    createdBy: ownerId,
                }))
            )
        )
        return created
    }

    /** A service inside `projectId`. */
    async service(
        projectId: string,
        overrides: {
            name?: string
            port?: number
            healthCheckPath?: string
        } = {}
    ) {
        const [created] = await Effect.runPromise(
            this.database.db
                .insert(services)
                .values({
                    organizationId: DEFAULT_ORGANIZATION_ID,
                    projectId,
                    name: overrides.name ?? `svc-${randomUUID()}`,
                    description: 'E2E service fixture',
                    type: 'application',
                    // `artifact-bundle` + `manual` because the flow under test deploys an uploaded
                    // bundle with the manual runner. A github provider would need a live Git
                    // installation, which belongs to a different suite.
                    providerId: 'artifact-bundle',
                    builderId: 'manual',
                    port: overrides.port ?? 3000,
                    healthCheckPath: overrides.healthCheckPath ?? '/health',
                })
                .returning()
        )
        if (created === undefined) throw new Error('failed to seed a service')
        return created
    }
}

/** The seeded world a deployment spec works against. */
export type DeploymentCompleteStrategyContext = {
    ownerId: string
    workerId: string
    fixtures: DeploymentFixtures
}

export async function createDeploymentCompleteStrategyContext(
    context: SharedApiRuntimeContext
): Promise<DeploymentCompleteStrategyContext> {
    const database = context.serviceMapper.get(
        GlobalDatabaseService
    ) as unknown as GlobalDatabaseServiceShape
    const fixtures = new DeploymentFixtures(database)

    return {
        ownerId: await fixtures.owner(),
        workerId: `e2e-worker-${randomUUID()}`,
        fixtures,
    }
}
