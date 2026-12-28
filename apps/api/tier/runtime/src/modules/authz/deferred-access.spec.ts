import '@orpc/effect/extensions/effect'

import { readdirSync } from 'node:fs'
import path from 'node:path'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import {
    AccessPolicy,
    assertAccessDeclared,
    auditController,
} from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { auditModules, type AuditedModule } from '@deployer/shared/server'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { BuildsController } from '../builds/controllers/builds.controller'
import { DatabaseImportController } from '../database/controllers/database-import.controller'
import { DatabaseController } from '../database/controllers/database.controller'
import { HaController } from '../database/controllers/ha.controller'
import { PitrController } from '../database/controllers/pitr.controller'
import { PlatformDbBackupController } from '../database/controllers/platform-db-backup.controller'
import { ManagedDatabaseService } from '../database/services/managed-database/managed-database.service'
import { PlatformDbBackupService } from '../database/services/platform-db-backup/platform-db-backup.service'
import { DeploymentReleaseSetController } from '../deployment/controllers/deployment-release-set.controller'
import { DeploymentController } from '../deployment/controllers/deployment.controller'
import { VolumeBackupController } from '../deployment/controllers/volume-backup.controller'
import { DatabaseBranchController } from '../deployment/database/controllers/database-branch.controller'
import { DeploymentService } from '../deployment/services/deployment/deployment.service'
import { OrphanReconciliationService } from '../deployment/services/orphan-reconciliation/orphan-reconciliation.service'
import { StorageBucketController } from '../deployment/storage/buckets/storage-bucket.controller'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const DEPLOYMENT_ID = '33333333-3333-4333-8333-333333333333'

const policy = {
    store: {
        capabilities: () => Effect.succeed({ permissions: [], sources: [] }),
    },
    mode: 'enforce',
} as const

function withAuth<Services>(
    services: Context.Context<Services>,
    user: { readonly id: string; readonly role: string }
) {
    return {
        auth: {
            isLoggedIn: true,
            session: { id: 's1' },
            user,
        },
        request: { headers: { 'x-correlation-id': 'c-1' } },
        ...effectContext(
            services.pipe(
                Context.add(AccessPolicy, policy as never),
                Context.add(
                    CurrentActor,
                    Actor.user(user.id, user.role as never, 's1')
                )
            )
        ),
    }
}

const ownedControllers: readonly [object, string][] = [
    [new BuildsController(), 'builds'],
    [new DatabaseController(), 'database'],
    [new DatabaseImportController(), 'databaseImport'],
    [new HaController(), 'ha'],
    [new PitrController(), 'pitr'],
    [new PlatformDbBackupController(), 'platformDbBackup'],
    [new DeploymentController(), 'deployment'],
    [new DeploymentReleaseSetController(), 'deploymentReleaseSet'],
    [new VolumeBackupController(), 'volumeBackup'],
    [new DatabaseBranchController(), 'databaseBranch'],
    [new StorageBucketController(), 'storageBucket'],
]

const runtimeSrc = path.resolve(import.meta.dirname, '../..')
const controllerFiles = (
    readdirSync(runtimeSrc, { recursive: true }) as string[]
).filter((file) => file.endsWith('.controller.ts'))
const mountedInstances = (
    await Promise.all(
        controllerFiles.map((file) => import(path.resolve(runtimeSrc, file)))
    )
)
    .flatMap((module) => Object.values(module))
    .filter(
        (value): value is new () => object =>
            typeof value === 'function' && value.name.endsWith('Controller')
    )
    .map((Ctor) => ({ instance: new Ctor(), metatype: Ctor }))
const mounted: AuditedModule = {
    controllers: { values: () => mountedInstances },
}
const { audit, unauditable } = auditModules([mounted])

describe('runtime deferred access cleanup', () => {
    it('has no deferred declarations and every delegated reason is nonempty', () => {
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.deferred).toEqual([])
        expect(audit.declared.length).toBeGreaterThanOrEqual(250)
        expect(audit.delegated.length).toBeGreaterThan(0)
        expect(
            audit.delegated.every((entry) => entry.reason.trim() !== '')
        ).toBe(true)
        expect(unauditable).toEqual([])
        expect(assertAccessDeclared(audit)).toEqual({
            violations: [],
            stale: [],
        })
    })

    it('audits every cleaned controller cleanly through auditController', () => {
        for (const [controller, prefix] of ownedControllers) {
            const result = auditController(controller, prefix)
            expect(result.undeclared, prefix).toEqual([])
            expect(result.ambiguous, prefix).toEqual([])
            expect(result.deferred, prefix).toEqual([])
            expect(result.declared.length, prefix).toBeGreaterThan(0)
            expect(
                result.delegated.every(
                    (entry) => entry.reason.trim() !== ''
                ),
                prefix
            ).toBe(true)
            expect(assertAccessDeclared(result), prefix).toEqual({
                violations: [],
                stale: [],
            })
        }
    })

    it('checks the project filter directly on database list and allows a member', async () => {
        const assertProjectAccess = vi.fn(() =>
            Effect.succeed({ id: PROJECT_ID, ownerId: 'owner-1' })
        )
        const list = vi.fn(() =>
            Effect.succeed({
                data: [],
                meta: { total: 0, limit: 20, offset: 0, hasMore: false },
            })
        )
        const findById = vi.fn(() =>
            Effect.die(new Error('database id lookup must not run'))
        )
        const context = withAuth(
            Context.empty().pipe(
                Context.add(ProjectAccessService, {
                    assertProjectAccess,
                } as never),
                Context.add(ManagedDatabaseService, {
                    list,
                    findById,
                } as never)
            ),
            { id: 'member-1', role: 'user' }
        )

        const result = await callProcedure<{
            data: unknown[]
            meta: {
                total: number
                limit: number
                offset: number
                hasMore: boolean
            }
        }>(
            new DatabaseController().list(),
            {
                query: {
                    filter: {
                        projectId: { operator: 'eq', value: PROJECT_ID },
                    },
                },
            },
            context
        )

        expect(result).toEqual({
            data: [],
            meta: { total: 0, limit: 20, offset: 0, hasMore: false },
        })
        expect(assertProjectAccess).toHaveBeenCalledWith(
            PROJECT_ID,
            'member-1',
            ['owner', 'maintainer', 'deployer', 'member']
        )
        expect(findById).not.toHaveBeenCalled()
        expect(list).toHaveBeenCalledTimes(1)
    })

    it('refuses database list filtered to a project for a non-member', async () => {
        const assertProjectAccess = vi.fn(() =>
            Effect.fail(new Error('PROJECT_ACCESS_DENIED'))
        )
        const list = vi.fn(() =>
            Effect.succeed({
                data: [],
                meta: { total: 0, limit: 20, offset: 0, hasMore: false },
            })
        )
        const findById = vi.fn(() => Effect.die(new Error('not used')))
        const context = withAuth(
            Context.empty().pipe(
                Context.add(ProjectAccessService, {
                    assertProjectAccess,
                } as never),
                Context.add(ManagedDatabaseService, {
                    list,
                    findById,
                } as never)
            ),
            { id: 'outsider', role: 'user' }
        )

        await expect(
            callProcedure(
                new DatabaseController().list(),
                {
                    query: {
                        filter: {
                            projectId: { operator: 'eq', value: PROJECT_ID },
                        },
                    },
                },
                context
            )
        ).rejects.toThrow('PROJECT_ACCESS_DENIED')

        expect(assertProjectAccess).toHaveBeenCalledWith(
            PROJECT_ID,
            'outsider',
            ['owner', 'maintainer', 'deployer', 'member']
        )
        expect(list).not.toHaveBeenCalled()
    })

    it('refuses an unscoped database list for a non-operator and allows an operator', async () => {
        const assertProjectAccess = vi.fn(() =>
            Effect.die(new Error('not used'))
        )
        const list = vi.fn(() =>
            Effect.succeed({
                data: [],
                meta: { total: 0, limit: 20, offset: 0, hasMore: false },
            })
        )
        const findById = vi.fn(() => Effect.die(new Error('not used')))
        const services = Context.empty().pipe(
            Context.add(ProjectAccessService, {
                assertProjectAccess,
            } as never),
            Context.add(ManagedDatabaseService, { list, findById } as never)
        )

        await expect(
            callProcedure(
                new DatabaseController().list(),
                { query: {} },
                withAuth(services, { id: 'outsider', role: 'user' })
            )
        ).rejects.toThrow('Name a database, or ask an operator')

        expect(list).not.toHaveBeenCalled()

        await expect(
            callProcedure(
                new DatabaseController().list(),
                { query: {} },
                withAuth(services, { id: 'operator-1', role: 'operator' })
            )
        ).resolves.toEqual({
            data: [],
            meta: { total: 0, limit: 20, offset: 0, hasMore: false },
        })
        expect(assertProjectAccess).not.toHaveBeenCalled()
        expect(list).toHaveBeenCalledTimes(1)
    })

    it('still refuses a deployment read and write when the service gate refuses', async () => {
        const deployments = {
            assertReadAccess: vi.fn(() =>
                Effect.fail(new Error('READ_FORBIDDEN'))
            ),
            triggerDeployment: vi.fn(() =>
                Effect.fail(new Error('WRITE_FORBIDDEN'))
            ),
        }
        const context = withAuth(
            Context.empty().pipe(
                Context.add(DeploymentService, deployments as never)
            ),
            { id: 'stranger', role: 'user' }
        )

        await expect(
            callProcedure(
                new DeploymentController().findById(),
                { params: { id: DEPLOYMENT_ID } },
                context
            )
        ).rejects.toThrow('READ_FORBIDDEN')
        expect(deployments.assertReadAccess).toHaveBeenCalledWith(
            { deploymentId: DEPLOYMENT_ID },
            'stranger',
            null
        )

        await expect(
            callProcedure(
                new DeploymentController().trigger(),
                { serviceId: SERVICE_ID },
                context
            )
        ).rejects.toThrow('WRITE_FORBIDDEN')
        expect(deployments.triggerDeployment).toHaveBeenCalledTimes(1)
    })

    it('delegates platform-role-only deployment routes to the role gate', async () => {
        const reconcile = vi.fn(() =>
            Effect.succeed({
                dryRun: true,
                orphanedContainers: [],
                orphanedServices: [],
                removed: [],
            })
        )
        const services = Context.empty().pipe(
            Context.add(OrphanReconciliationService, { reconcile } as never)
        )

        await expect(
            callProcedure(
                new DeploymentController().reconcileOrphans(),
                { dryRun: true },
                withAuth(services, { id: 'viewer-1', role: 'viewer' })
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(reconcile).not.toHaveBeenCalled()

        await expect(
            callProcedure(
                new DeploymentController().reconcileOrphans(),
                { dryRun: true },
                withAuth(services, { id: 'operator-1', role: 'operator' })
            )
        ).resolves.toEqual({
            dryRun: true,
            orphanedContainers: [],
            orphanedServices: [],
            removed: [],
        })
        expect(reconcile).toHaveBeenCalledWith({ dryRun: true })
    })

    it('delegates platform database backups to the platform role gate', async () => {
        const listBackups = vi.fn()
        const context = withAuth(
            Context.empty().pipe(
                Context.add(PlatformDbBackupService, {
                    listBackups,
                } as never)
            ),
            { id: 'viewer-1', role: 'viewer' }
        )

        await expect(
            callProcedure(new PlatformDbBackupController().list(), {}, context)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(listBackups).not.toHaveBeenCalled()
    })
})
